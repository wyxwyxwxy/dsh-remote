# dsh-minimal-ui 设计文档

## 目标

一个 **client UI 插件**：给 DSH Web 提供一个**简约、功能齐全、网页好用**的替代界面。与原生的多头面板不同，它把所有常用能力收进一个清爽的整页面板，减少视觉噪音，提升信息密度。

## 形态（遵循 DSH 插件契约）

- 宿主半边：`src/index.js` 空 `apply()`，仅让 Cordis loader 认作合法插件；附带少量 HTTP 路由代理。
- 浏览器半边：`src/client.js`（唯一手写源），构建复制到 `lib/client.js`。
- `package.json`：
  - `exports["."]` → host 入口
  - `exports["./client"]` → client 入口
  - `dsh.bundle.patch` → `cordis.patch.yml`
  - `dsh.client` → `{ platform: 'web', immediately: true, inject: [...dsh-client-runtime, ...dsh-client-ui-slots] }`

## 为何用 main 整页而非替换外壳

`sidebar` / `rightbar` / `root` 是 `single` 槽位，由官方 `ui-layout`/`ui-sidebar` 占用，插件不可替换。因此本插件：
- `ctx.slots.inject('main', ...)` 注册整页面板
- `ctx.slots.inject('sidebar.panellist', ...)` 提供侧栏入口

## 功能清单（简约但齐全）

| 视图 | 数据源（ctx.get 探测，缺失显示空状态） |
| --- | --- |
| 会话 | `sessions.list` / `sessions.open` / `sessions.create` |
| 历史轨迹 | 当前会话 trajectory / session log |
| 模型 | `models` / 配置读写（经宿主代理） |
| 插件 | `pluginInventory.list()` / `pluginManager` 开关 |
| 技能 | `skills.list({ sessionId })` |
| 设置 | 主题（浅/深）、密度（宽松/紧凑）、持久化 localStorage |

## 简约设计原则

- 顶部一个分段视图切换器，取代多头面板
- 单列主内容区，宽度自适应，移动端友好
- 字号 12–13px、圆角 6–8px、`tabular-nums` 数字
- 优先使用 DSH 暴露的 14 个主题变量，缺失时自定义回退色板
- 深浅主题 + 宽松/紧凑密度切换，状态存 localStorage
- 所有视图通过 `ctx.get(name)` 探测服务，缺失时显示明确空状态，不填假数据

## 与 DSH Remote 的协同

设置视图提供「云桌面远控」入口，跳转到部署的 Cloudflare 控制页（可在配置里填地址），把远控能力接入简约界面。

## 已知限制

- DSH 当前浏览器端只暴露有限服务（sessions/skills/pluginInventory 等），MCP/用量等若无 client Remote 则显示空状态。
- 主题变量仅 14 个，无字体族与图表色板变量，配色插件自带。
- 客户端变更通常需重启 profile + 刷新页面才生效。
