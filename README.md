# DSH Remote

> 全屏云桌面远控 · 系统级键鼠 · 自适应画质 · 代理/VPN/梯子环境均可用

## 能做什么

在电脑上运行一个轻量 Agent（单文件 exe），在任意设备的网页登录后，获得接近「无影云电脑」的体验：

- **全屏桌面**：看得到整个桌面（任意软件、文件管理器、任务栏），一键全屏
- **系统级操作**：鼠标移动/点击/拖拽/滚轮、键盘组合键、中文输入
- **自适应画质**：根据网络与电脑负载自动调画质/帧率/分辨率，也可手动切换清晰度/流畅优先
- **剪贴板同步、文件浏览与下载**
- **任何网络都能连**：反向连接 + 多端点选线 + 代理自动适配

## 为什么代理 / VPN / 梯子都不影响

传统远控需要外部主动连入你的电脑，NAT/代理/防火墙会挡住。本项目反过来：

```
电脑 Agent ──主动出站 WSS──▶ Cloudflare 端点A/B/C ◀──主动出站 WSS── 网页
```

- 两条连接都由内向外发起，无需开放入站端口， NAT/防火墙天然穿透
- 走标准 443/TLS，流量形态与访问网站一致
- 内置多端点并发测速选最快，被阻断自动切换
- 自动读取 Windows 系统代理与 `HTTPS_PROXY`；开梯子访问 Cloudflare 更快，开 VPN 只要能上网就行
- 截屏与键鼠注入在本机完成，不经网络代理

详见 [架构文档](docs/ARCHITECTURE.md) 与 [桌面协议](shared/desktop_protocol.md)。

## 模块

| 模块 | 目录 | 说明 |
| --- | --- | --- |
| 中继 + 控制网页 | `cloudflare/` | Worker + Durable Object（视频帧中转）+ 全屏控制台 |
| 桌面 Agent | `agent/` | Python → 单文件 exe，截屏/编码/键鼠/反向连接 |
| 简约 DSH 界面 | `dsh-minimal-ui/` | client UI 插件，功能齐全但更简约的 DSH Web 替代界面 |
| DSH 宿主插件 | `dsh-plugin/` | cordis 插件，在 DSH 会话里管理房间状态 |
| 浏览器扩展 | `extension/` | （保留）轻量浏览器远控模式 |
| 共享协议 | `shared/` | 协议定义 |

## 部署与使用

1. **Cloudflare**：`cd cloudflare && npm install && npx wrangler secret put JWT_SECRET && npx wrangler deploy` → 得到 Worker 域名。多端点见 `deploy-multiregion.sh`。
2. **Agent**：把 Worker 域名填入 `agent/src/config.py` 的 `DEFAULT_ENDPOINTS`，在 Windows 上跑 `build.bat` 打包，双击 exe，得到用户名密码。
3. **使用**：在部署的网页输入用户名密码登录，即可全屏远控。
4. **GitHub**：代码已按模块组织，可直接推送。

> Cloudflare API Token / 账户、GitHub 密钥由用户提供后执行部署与推送。

## 安全

- 用户名随机（`dsh-` + 8 位），密码 32 位随机，哈希后存服务端
- controller 登录签发 12 小时 HMAC token
- agentKey 仅在 Agent 本地与房间 DO 保存
- 关闭 Agent 即断开，控制端立刻失联
