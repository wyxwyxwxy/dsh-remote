"""网络连接层：反向连接、多端点测速选线、代理自动适配、断线重连。"""
import json
import time
import threading
import queue
import urllib.request
import urllib.error

import websocket  # websocket-client

from config import password_hash, detect_system_proxy


class Connector:
    """管理与中继的 WebSocket 连接。

    - 主动出站连接（反向连接，穿透 NAT/代理/防火墙）
    - 启动时并发测速选择最快端点
    - 自动探测并使用系统代理（HTTPS_PROXY / Windows 注册表）
    - 断线指数退避重连，重连时重新测速
    """

    def __init__(self, endpoints, username, agent_key, password_hash_value, on_binary, on_event, on_status):
        self.endpoints = endpoints
        self.username = username
        self.agent_key = agent_key
        self.password_hash_value = password_hash_value
        self.on_binary = on_binary        # 收到二进制帧的回调
        self.on_event = on_event          # 收到文本消息的回调
        self.on_status = on_status        # 状态变化回调(connected, endpoint)
        self.ws = None
        self._send_lock = threading.Lock()
        self._running = False
        self._thread = None
        self._ping_thread = None
        self._best_endpoint = None

    # ---- 端点测速 ----
    def _measure(self, base: str) -> tuple[str, float]:
        url = base.rstrip("/") + "/api/health"
        start = time.time()
        try:
            proxy = detect_system_proxy()
            handlers = []
            if proxy:
                handlers.append(urllib.request.ProxyHandler({"http": proxy, "https": proxy}))
            else:
                handlers.append(urllib.request.ProxyHandler({}))
            opener = urllib.request.build_opener(*handlers)
            with opener.open(url, timeout=4) as resp:
                resp.read()
            return base, (time.time() - start) * 1000
        except Exception:
            return base, float("inf")

    def pick_endpoint(self) -> str:
        results = []
        threads = []
        lock = threading.Lock()

        def worker(ep):
            r = self._measure(ep)
            with lock:
                results.append(r)

        for ep in self.endpoints:
            t = threading.Thread(target=worker, args=(ep,), daemon=True)
            threads.append(t)
            t.start()
        for t in threads:
            t.join(timeout=5)
        visible = [r for r in results if r[1] != float("inf")]
        if not visible:
            return self.endpoints[0]
        visible.sort(key=lambda x: x[1])
        self._best_endpoint = visible[0][0]
        return visible[0][0]

    # ---- 连接 ----
    def _ws_url(self, base: str) -> str:
        proto = "wss" if base.startswith("https") else "ws"
        host = base.split("://", 1)[1].rstrip("/")
        return f"{proto}://{host}/ws?room={self.username}&role=agent"

    def start(self):
        if self._running:
            return
        self._running = True
        self._thread = threading.Thread(target=self._loop, daemon=True)
        self._thread.start()

    def stop(self):
        self._running = False
        if self.ws:
            try:
                self.ws.close()
            except Exception:
                pass
        self.on_status(False, None)

    def _register_room(self, base: str) -> bool:
        """把凭证注册到中继（首次注册；已存在则 agentKey 匹配即可）。"""
        url = base.rstrip("/") + "/api/room/register"
        body = json.dumps({
            "username": self.username,
            "passwordHash": self.password_hash_value,
            "agentKey": self.agent_key,
        }).encode("utf-8")
        try:
            proxy = detect_system_proxy()
            handlers = []
            if proxy:
                handlers.append(urllib.request.ProxyHandler({"http": proxy, "https": proxy}))
            else:
                handlers.append(urllib.request.ProxyHandler({}))
            opener = urllib.request.build_opener(*handlers)
            req = urllib.request.Request(url, data=body, headers={"Content-Type": "application/json"}, method="POST")
            with opener.open(req, timeout=6) as resp:
                data = json.loads(resp.read().decode("utf-8"))
            if data.get("ok"):
                # 服务端可能返回它保存的 agentKey（首次注册时生成），保持一致
                if data.get("agentKey"):
                    self.agent_key = data["agentKey"]
                return True
            return False
        except urllib.error.HTTPError as e:
            # 房间已存在但 agentKey 不匹配（403）：说明本地凭证与服务端冲突
            try:
                detail = json.loads(e.read().decode("utf-8"))
                self.on_status(False, None)
                print(f"[警告] 房间注册被拒: {detail.get('error')}")
            except Exception:
                pass
            return False
        except Exception:
            return False

    def _loop(self):
        backoff = 1.0
        while self._running:
            base = self.pick_endpoint()
            # 先把房间注册到中继，否则控制端登录时会报「房间不存在」
            self._register_room(base)
            url = self._ws_url(base)
            proxy = detect_system_proxy()
            try:
                opts = {"timeout": 10}
                if proxy:
                    # websocket-client 支持 http 代理
                    from urllib.parse import urlparse
                    p = urlparse(proxy if "://" in proxy else "http://" + proxy)
                    opts["http_proxy_host"] = p.hostname
                    opts["http_proxy_port"] = p.port or 80
                    if p.username:
                        opts["http_proxy_auth"] = (p.username, p.password or "")
                ws = websocket.create_connection(url, **opts)
                self.ws = ws
                # 握手
                self.send_json({
                    "v": 2, "id": "hello", "type": "hello", "role": "agent",
                    "payload": {"room": self.username, "role": "agent", "credential": self.agent_key},
                    "ts": int(time.time() * 1000),
                })
                self.on_status(True, base)
                backoff = 1.0  # 连接成功，重置退避
                self._recv_loop(ws)
            except Exception:
                self.on_status(False, None)
            finally:
                self.ws = None
            if not self._running:
                break
            time.sleep(backoff)
            backoff = min(backoff * 1.8, 30.0)

    def _recv_loop(self, ws):
        try:
            while self._running:
                data = ws.recv()
                if isinstance(data, bytes):
                    self.on_binary(data)
                elif isinstance(data, str):
                    try:
                        msg = json.loads(data)
                    except Exception:
                        continue
                    if msg.get("type") == "pong":
                        continue
                    self.on_event(msg)
        except Exception:
            pass

    # ---- 发送 ----
    def send_json(self, obj: dict):
        if not self.ws:
            return False
        try:
            with self._send_lock:
                self.ws.send(json.dumps(obj, ensure_ascii=False))
            return True
        except Exception:
            return False

    def send_binary(self, data: bytes):
        if not self.ws:
            return False
        try:
            with self._send_lock:
                self.ws.send(data, opcode=websocket.ABNF.OPCODE_BINARY)
            return True
        except Exception:
            return False

    def reply(self, reply_to: str, ok: bool, data=None, error=None):
        self.send_json({
            "v": 2, "id": f"r-{time.time()}", "type": "result", "role": "agent",
            "payload": {"replyTo": reply_to, "ok": ok, "data": data, "error": error},
            "ts": int(time.time() * 1000),
        })

    def event(self, event: str, data: dict):
        self.send_json({
            "v": 2, "id": f"e-{time.time()}", "type": "event", "role": "agent",
            "payload": {"event": event, "data": data},
            "ts": int(time.time() * 1000),
        })
