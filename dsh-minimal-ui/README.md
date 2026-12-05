# dsh-minimal-ui

> 简约、功能齐全、网页好用的 DSH Web 替代界面

一个 **DSH client UI 插件**：在 DSH Web 里新增一个「简约控制台」整页面板，把会话、历史轨迹、模型、插件、技能、设置收进一个清爽的单一界面，减少视觉噪音，提升信息密度。

## 为什么需要它

原生 DSH Web 是多面板工作区，功能强但-head 信息分散、界面偏重。这个插件不替换整个应用外壳（DSH 的 `sidebar`/`rightbar`/`root` 是 single 槽位，官方占用，插件不能替换），而是：

- `ctx.slots.inject('main', ...)` 注册一个整页面板
- `ctx.slots.inject('sidebar.panellist', ...)` 提供侧栏入口

点侧栏「简约控制台」即可进入。

## 功能

| 视图 | 数据源 | 说明 |
| --- | --- | --- |
| 总览 | `sessions.list` + `pluginInventory.list()` | 会话数/运行数/插件数统计 + 快速入口 |
| 会话 | `sessions.list` | 标题、状态、更新时间、工作目录 |
| 历史 | trajectory / session log | 操作轨迹（接口不可用时明确提示） |
| 模型 | `models` / `remote.models` | 模型列表、提供商、启用状态 |
| 插件 | `pluginInventory.list()` | 已装插件、版本、启用状态 |
| 技能 | `skills.list()` | 技能名称与描述 |
| 设置 | localStorage | 主题（跟随/浅/深）、密度（宽松/紧凑）、云桌面地址 |

所有视图都通过 `ctx.get(name)` 探测服务，**缺失时显示明确空状态，不填假数据**。

## 简约设计

- 顶部一个分段视图切换器，单列内容区，宽度自适应，移动端友好
- 字号 12–13px、圆角 6–8px、数字 `tabular-nums`
- 优先使用 DSH 暴露的主题变量，缺失时用自定义回退色板
- 深浅主题、宽松/紧凑密度切换，状态存 localStorage
- 设置里填云桌面地址后，总览出现「打开云桌面」入口（与 DSH Remote 协同）

## 安装

```bash
# 从 GitHub 安装（web profile）
npx -y @deepseek-ai/dsh plugin --profile web add github:<你的用户名>/dsh-minimal-ui

# 或从本地目录安装（开发验证）
npx -y @deepseek-ai/dsh plugin --profile web add ./dsh-minimal-ui
```

安装后**重启 DSH Web**，在侧栏找到「简约控制台」入口。

## 开发

```bash
npm install        # 如需本地 React 类型（插件本身无需构建依赖）
npm run build      # 把 src/*.js 复制到 lib/
npm test           # 语法检查
npm run build:check  # 校验 src 与 lib 一致
```

- `src/client.js` 是唯一手写源，`npm run build` 复制为 `lib/client.js`。
- `src/index.js` 是宿主入口（防御式，探测不到路由服务就 no-op）。
- `tests/preview.html` 是离线渲染预览：模拟 DSH 的 `ctx`/`slots` 与假数据，在浏览器里直接查看界面。联网加载 React CDN 后打开即可。
- 客户端变更通常需重启 profile + 刷新页面才生效。

## 已知限制

- DSH 当前浏览器端只暴露有限服务（sessions/skills/pluginInventory 等）。MCP、用量、轨迹等若无对应 client Remote，视图显示明确空状态，而非假数据。
- DSH 暴露给插件的主题变量只有约 14 个，没有字体族与图表色板变量，配色由插件自带。
- 侧栏入口依赖 `sidebar.panellist` 槽位，若 DSH 版本调整槽位名需同步更新。
- `main` 面板是注册而非替换官方主区，官方会话界面仍在，可随时切回。

## 许可

MIT
