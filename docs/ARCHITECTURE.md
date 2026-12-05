# DSH Remote 架构设计（桌面 Agent 版）

## 一句话目标

在电脑上运行一个轻量 Agent，得到**用户名 + 密码**；在任意设备的网页登录后，得到接近「无影云电脑」的**全屏桌面远控**体验——看得到整个桌面、能操作任意软件、键鼠可用、画质自适应。**无论被控电脑开了系统代理、VPN 还是梯子，都能远控。**

## 为什么必须是桌面 Agent（而不是浏览器扩展）

浏览器扩展运行在沙箱里，只能拿到网页视口、只能在页面内注入脚本。它做不到：

- 截取完整桌面（其他软件、文件管理器、任务栏、弹窗）
- 系统级键鼠注入（操作一个独立的 exe 程序）
- 真正的全屏云电脑画面

要达到无影云电脑的体验，被控端必须是**一个有桌面权限的本地程序**。本方案用 Python 实现一个轻量 Agent，用 PyInstaller 打成**单文件 exe**，双击即用。

## 为什么代理 / VPN / 梯子都不影响（核心设计）

传统远控（TeamViewer/向日葵/RDP 直连）常常需要**外部主动连入**你的电脑，或用 P2P 打洞。代理、VPN、公司防火墙、内网 NAT 都会干扰。本方案采用**反向连接 + 多端点选线**：

```
被控电脑 Agent ──主动出站 WSS──▶ Cloudflare 端点A / 端点B / 端点C ◀──主动出站 WSS── 控制端网页
```

关键机制：

1. **反向连接**：两条连接都由内向外发起（Agent 主动连、网页主动连），电脑不需要开放任何入站端口，NAT/防火墙天然穿透。
2. **标准 443/TLS**：流量形态与「访问一个网站」完全一致，走系统网络栈。
3. **多端点冗余**：内置多个 Cloudflare 端点，启动并发测速选最快；运行中定期复测，当前端点变慢或被阻断就自动切换。
4. **代理自动适配**：Agent 自动读取 Windows 系统代理（注册表）和 `HTTPS_PROXY` 环境变量；能走代理就走代理，走不通就尝试直连；开了梯子访问 Cloudflare 反而更快，开了回国 VPN 只要还能上网就连得上。
5. **本地执行**：键鼠注入、截屏全部在本机完成，不经网络代理，不存在 localhost 被代理劫持的问题。

一句话：**只要那台电脑还能上网，就能被远控**。开梯子通常更顺，开 VPN 只要没断网就行。

## 四端组成

| 端 | 形态 | 职责 |
| --- | --- | --- |
| 被控端 | Windows 桌面 Agent（单文件 exe） | 全屏截屏 + 自适应编码 + 系统级键鼠 + 剪贴板 + 主动出站 + 多端点选线 |
| 中继端 | Cloudflare Worker + Durable Object（多区域端点） | 房间/凭证管理、登录校验、视频帧与命令中转、托管控制网页 |
| 控制端 | Cloudflare 上的网页 | 全屏桌面显示、键鼠映射、画质/帧率调节、剪贴板、文件传输入口 |
| 宿主侧 | DSH cordis 插件 | 在 DSH 会话里管理远控房间与状态 |

## 自适应画质算法

Agent 维护一个质量状态机，根据网络与机器负载动态调整：

- 指标：每帧端到端耗时（截屏+编码+发送）、心跳 RTT、发送队列积压。
- 调节维度：JPEG quality（40–85）、目标帧率（5–30fps）、分辨率缩放（0.5–1.0）。
- 策略：连续多帧超过目标耗时 → 降级；持续富余 → 升级；带滞回避免抖动。
- 控制端可手动覆盖：清晰度优先 / 流畅度优先 / 自适应。

## 消息协议

- **文本消息（JSON）**：`hello` / `cmd` / `result` / `event` / `ping` / `pong`
- **二进制帧（agent → controller）**：`[0x01][width u16][height u16][quality u8][jpeg bytes]`，直接作为 WebSocket binary frame 发送，避免 base64 的 33% 开销。

命令集（controller → agent）：
- `screen.config`（画质/帧率/缩放）、`screen.screenshot`
- `input.move / click / down / up / scroll / key / type`
- `clipboard.get / set`
- `file.list / download / upload`
- `agent.info`（系统信息、分辨率、在线状态）

## 目录结构

```
dsh-remote/
├── shared/protocol.ts           三端共享协议与类型
├── cloudflare/                  Worker + DO + 控制网页（多端点部署）
├── agent/                       Windows 桌面 Agent（Python → exe）
├── extension/                   （保留）浏览器扩展轻量模式
├── dsh-plugin/                  DSH cordis 插件
└── docs/ARCHITECTURE.md
```

## 关于「网页安装到电脑」

浏览器禁止网页静默安装本地程序（安全红线）。合规路径：
- 控制端网页提供「下载 Agent」入口（下载单文件 exe）。
- 用户双击运行 exe → 自动生成凭证 → 填入网页即可。
- 想升级为「一键安装」，可后续打包 MSIX / 上架 Microsoft Store。
