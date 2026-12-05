# DSH Remote Windows 桌面 Agent

接近「无影云电脑」体验的被控端。全屏桌面画面 + 系统级键鼠 + 自适应画质 + 反向连接（代理/VPN/梯子环境均可远控）。

## 目录

```
agent/
├── src/
│   ├── main.py        主程序：推流循环 + 命令分发
│   ├── config.py      凭证生成/持久化、多端点、系统代理探测
│   ├── capture.py     mss 截屏 + 自适应 JPEG 编码
│   ├── inputctl.py    pyautogui 键鼠 + pyperclip 剪贴板
│   └── connector.py   WSS 反向连接、多端点测速、断线重连
├── requirements.txt
├── build.bat          Windows 一键打包
└── README.md
```

## 开发运行（Windows）

```bat
python -m venv .venv
.venv\Scripts\activate
pip install -r requirements.txt
python src\main.py
```

运行后控制台会显示**用户名**和**密码**，在远控网页登录即可。

## 打包成单文件 exe

```bat
build.bat
```

产物：`dist\DSHRemote-Agent.exe`。双击运行即可，无需安装 Python。

## 凭证与配置

- 凭证自动生成，保存在 `%APPDATA%\DSHRemote\config.json`。
- 想改中继端点/画质默认值，编辑该文件：

```json
{
  "username": "dsh-xxxxxxxx",
  "password": "xxxxxxxxxxxxxxxx",
  "agentKey": "...",
  "endpoints": ["https://dsh-remote-relay.relayx-ce79bbac.workers.dev"],
  "quality": 70,
  "fps": 20,
  "scale": 1.0,
  "mode": "adaptive"
}
```

## 网络与代理

- **反向连接**：Agent 主动出站连接 Cloudflare，无需开放入站端口。
- **多端点选线**：启动并发测速选最快端点；被阻断自动切换。
- **代理自动适配**：自动读取 `HTTPS_PROXY` 和 Windows 系统代理设置；开梯子访问 Cloudflare 更快，开 VPN 只要能上网就连得上。

## 画质模式

- `adaptive`（自适应，默认）：根据网络与负载动态调整画质/帧率/分辨率。
- `quality`（清晰度优先）：82 质量 / 15fps / 原始分辨率。
- `smooth`（流畅优先）：48 质量 / 30fps / 75% 缩放。
