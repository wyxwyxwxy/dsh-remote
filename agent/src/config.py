"""配置与凭证管理：本地持久化、生成、多端点选线、代理探测。"""
import os
import sys
import json
import hashlib
import secrets
import winreg
from pathlib import Path

APP_DIR = Path(os.environ.get("APPDATA", str(Path.home()))) / "DSHRemote"
CONFIG_FILE = APP_DIR / "config.json"

# 内置中继端点（已部署到 Cloudflare Workers）
# 主端点为实际部署地址；备用端点留作多区域扩展，Agent 会并发测速择优连接。
DEFAULT_ENDPOINTS = [
    "https://dsh-remote-relay.relayx-ce79bbac.workers.dev",
]

# 部署时自动生成的环境变量覆盖（便于多区域/自建部署）
import os as _os
_env_ep = _os.environ.get("DSH_RELAY_ENDPOINTS")
if _env_ep:
    DEFAULT_ENDPOINTS = [e.strip() for e in _env_ep.split(",") if e.strip()]

# 认证盐与哈希（与服务端/控制端一致：SHA256(username:password)）
def password_hash(username: str, password: str) -> str:
    return hashlib.sha256(f"{username}:{password}".encode("utf-8")).hexdigest()


def random_hex(nbytes: int) -> str:
    return secrets.token_hex(nbytes)


def load_config() -> dict:
    APP_DIR.mkdir(parents=True, exist_ok=True)
    if CONFIG_FILE.exists():
        try:
            return json.loads(CONFIG_FILE.read_text("utf-8"))
        except Exception:
            pass
    return {}


def save_config(cfg: dict) -> None:
    APP_DIR.mkdir(parents=True, exist_ok=True)
    CONFIG_FILE.write_text(json.dumps(cfg, ensure_ascii=False, indent=2), "utf-8")


def ensure_identity(cfg: dict) -> dict:
    """确保有用户名/密码/agentKey；没有则生成。"""
    if not cfg.get("username") or not cfg.get("password") or not cfg.get("agentKey"):
        cfg["username"] = "dsh-" + random_hex(4)
        cfg["password"] = random_hex(8)
        cfg["agentKey"] = random_hex(32)
        save_config(cfg)
    return cfg


def get_endpoints(cfg: dict) -> list:
    custom = cfg.get("endpoints") or []
    return list(dict.fromkeys(custom + DEFAULT_ENDPOINTS))


def detect_system_proxy() -> str | None:
    """读取 Windows 系统代理（注册表）+ 环境变量，返回 http://host:port 或 None。"""
    # 1) 环境变量
    for key in ("HTTPS_PROXY", "https_proxy", "HTTP_PROXY", "http_proxy"):
        val = os.environ.get(key)
        if val:
            return val
    # 2) Windows 注册表（当前用户 Internet Settings）
    if sys.platform == "win32":
        try:
            with winreg.OpenKey(
                winreg.HKEY_CURRENT_USER,
                r"Software\Microsoft\Windows\CurrentVersion\Internet Settings",
            ) as k:
                enable, _ = winreg.QueryValueEx(k, "ProxyEnable")
                server, _ = winreg.QueryValueEx(k, "ProxyServer")
                if enable and server:
                    if ";" in server:  # 分协议格式 "http=host:1;https=host:2"
                        for part in server.split(";"):
                            if part.startswith("https="):
                                return "http://" + part.split("=", 1)[1]
                        for part in server.split(";"):
                            if part.startswith("http="):
                                return "http://" + part.split("=", 1)[1]
                    return server if server.startswith("http") else "http://" + server
        except Exception:
            pass
    return None
