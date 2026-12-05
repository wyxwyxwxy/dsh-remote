#!/usr/bin/env python3
"""DSH Remote Windows 桌面 Agent —— 主程序。

架构：本地截屏+编码 → 二进制帧推流；收到命令 → 系统级键鼠/剪贴板/文件操作 → 回传结果。
所有连接均为主动出站（反向连接），天然穿透 NAT / 代理 / 防火墙。
"""
import os
import sys
import json
import time
import base64
import struct
import threading
import platform

# 确保能 import 同目录模块（PyInstaller 打包后也适用）
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))

from config import (
    load_config, save_config, ensure_identity, get_endpoints,
    password_hash, detect_system_proxy,
)
from capture import QualityController, ScreenCapture, MODE_ADAPTIVE
from inputctl import InputController
from connector import Connector

VERSION = "0.1.0"

cfg = load_config()
cfg = ensure_identity(cfg)

qc = QualityController(mode=cfg.get("mode", MODE_ADAPTIVE))
if cfg.get("quality") or cfg.get("fps") or cfg.get("scale"):
    qc.configure(quality=cfg.get("quality"), fps=cfg.get("fps"), scale=cfg.get("scale"))

screen = ScreenCapture(qc)
SW, SH = screen.screen_size()
inp = InputController(SW, SH)

conn = None
_streaming = threading.Event()
_streaming.set()
_frame_lock = threading.Lock()
_last_frame_time = 0.0
_rtt = 0


def build_frame(jpeg: bytes, w: int, h: int, quality: int) -> bytes:
    """[0x01][w u16][h u16][q u8][jpeg]"""
    return b"\x01" + struct.pack(">HHB", w, h, quality) + jpeg


def on_binary(data):
    pass  # agent 不接收二进制


def on_event(msg):
    """处理来自控制端的命令（type=cmd）。"""
    global qc, _last_frame_time
    mtype = msg.get("type")
    payload = msg.get("payload") or {}
    mid = msg.get("id", "")
    if mtype == "hello":
        # 握手成功，上报系统信息
        conn.event("info", {
            "screen": {"w": SW, "h": SH},
            "os": platform.platform(),
            "version": VERSION,
            "proxy": bool(detect_system_proxy()),
        })
        return
    if mtype != "cmd":
        return
    method = payload.get("method")
    p = payload.get("params") or {}
    try:
        result = dispatch(method, p)
        conn.reply(mid, True, result)
    except Exception as ex:
        conn.reply(mid, False, None, str(ex))


def dispatch(method: str, p: dict):
    global qc
    if method == "screen.config":
        qc.configure(
            quality=p.get("quality"), fps=p.get("fps"),
            scale=p.get("scale"), mode=p.get("mode"),
        )
        cfg.update({"quality": qc.quality, "fps": qc.fps, "scale": qc.scale, "mode": qc.mode})
        save_config(cfg)
        return qc.snapshot()

    elif method == "screen.screenshot":
        send_frame(force=True)
        return {"ok": True}

    elif method == "input.move":
        inp.move(p.get("x", 0), p.get("y", 0)); return {"ok": True}
    elif method == "input.click":
        inp.click(p.get("x", 0), p.get("y", 0), p.get("button", "left"), bool(p.get("double"))); return {"ok": True}
    elif method == "input.down":
        inp.down(p.get("x", 0), p.get("y", 0), p.get("button", "left")); return {"ok": True}
    elif method == "input.up":
        inp.up(p.get("x", 0), p.get("y", 0), p.get("button", "left")); return {"ok": True}
    elif method == "input.scroll":
        inp.scroll(p.get("x", 0), p.get("y", 0), p.get("delta", 0)); return {"ok": True}
    elif method == "input.key":
        inp.key(p.get("keys", ""), p.get("action", "tap")); return {"ok": True}
    elif method == "input.type":
        inp.type_text(p.get("text", "")); return {"ok": True}

    elif method == "clipboard.get":
        return {"text": inp.clipboard_get()}
    elif method == "clipboard.set":
        inp.clipboard_set(p.get("text", "")); return {"ok": True}

    elif method == "agent.info":
        return {
            "screen": {"w": SW, "h": SH}, "os": platform.platform(),
            "version": VERSION, "proxy": bool(detect_system_proxy()),
            "performance": qc.snapshot(),
        }

    elif method == "file.list":
        import pathlib
        path = p.get("path") or str(pathlib.Path.home())
        try:
            items = []
            for e in pathlib.Path(path).iterdir():
                items.append({"name": e.name, "is_dir": e.is_dir(), "size": e.stat().st_size if e.is_file() else 0})
            return {"path": path, "items": items[:500]}
        except Exception as ex:
            raise RuntimeError(f"无法列出目录: {ex}")

    elif method == "file.download":
        import pathlib
        path = p.get("path", "")
        try:
            data = pathlib.Path(path).read_bytes()
            if len(data) > 8 * 1024 * 1024:
                raise RuntimeError("文件超过 8MB 限制")
            return {"name": pathlib.Path(path).name, "data": base64.b64encode(data).decode("ascii")}
        except Exception as ex:
            raise RuntimeError(f"读取失败: {ex}")

    else:
        raise RuntimeError(f"未知命令: {method}")


def send_frame(force=False):
    """推一帧到控制端。"""
    global _last_frame_time
    now = time.time()
    interval = 1.0 / qc.fps
    if not force and (now - _last_frame_time) < interval:
        return
    with _frame_lock:
        t0 = time.time()
        try:
            jpeg, w, h, q = screen.capture()
        except Exception:
            return
        cost = (time.time() - t0) * 1000
        qc.record_cost(cost)
        qc.maybe_adjust()
        frame = build_frame(jpeg, w, h, q)
        conn.send_binary(frame)
        _last_frame_time = now
        # 定期上报性能
        if int(now * 10) % 20 == 0:
            conn.event("perf", {**qc.snapshot(), "fps_actual": round(1.0 / max(interval, 0.001)), "cost_ms": round(cost, 1)})


def stream_loop():
    while _streaming.is_set():
        if conn and conn.ws:
            send_frame()
        else:
            time.sleep(0.2)
        time.sleep(0.01)


def print_banner():
    proxy = detect_system_proxy()
    print("=" * 52)
    print("  DSH Remote · Windows 桌面 Agent v" + VERSION)
    print("=" * 52)
    print(f"  用户名:   {cfg['username']}")
    print(f"  密码:     {cfg['password']}")
    print(f"  屏幕:     {SW}x{SH}")
    print(f"  中继端点: {', '.join(get_endpoints(cfg))}")
    print(f"  系统代理: {'已检测到 (' + proxy + ')' if proxy else '未使用'}")
    print("-" * 52)
    print("  用上面的用户名密码在远控网页登录即可。")
    print("  关闭此窗口即停止远控。按 Ctrl+C 退出。")
    print("=" * 52)


def on_status(connected, endpoint):
    state = "已连接" if connected else "已断开，正在重连..."
    print(f"[{time.strftime('%H:%M:%S')}] 中继 {state}" + (f" → {endpoint}" if endpoint else ""))


def main():
    global conn
    print_banner()
    conn = Connector(
        endpoints=get_endpoints(cfg),
        username=cfg["username"],
        agent_key=cfg["agentKey"],
        password_hash_value=password_hash(cfg["username"], cfg["password"]),
        on_binary=on_binary,
        on_event=on_event,
        on_status=on_status,
    )
    conn.start()
    t = threading.Thread(target=stream_loop, daemon=True)
    t.start()
    try:
        while True:
            time.sleep(1)
    except KeyboardInterrupt:
        print("\n正在退出...")
    finally:
        _streaming.clear()
        conn.stop()
        screen.close()


if __name__ == "__main__":
    main()
