# @dsh-remote/host-plugin

DSH Remote 的**宿主侧插件**（cordis 插件）。从零编写，遵循 DSH "一切皆插件" 的规范。

## 它做什么

- 在 DSH profile 内保存远控中继地址与房间状态。
- 通过 HTTP 调用 Cloudflare Worker，查询房间/被控端在线状态。
- 向 DSH 会话注册两个模型工具：
  - `dsh_remote_status`：查询某房间被控端是否在线。
  - `dsh_remote_rooms`：列出本轮已查询过的房间状态。
- 监听 `session/created` 事件；插件卸载时通过 `ctx.effect` 自动清理定时器与状态。

## 目录结构

```
dsh-plugin/
├── package.json          # 含 dsh.bundle.patch 清单字段
├── cordis.patch.yml      # 配置层：插入插件与默认配置
├── tsconfig.json
└── src/index.ts          # 插件本体：name + apply(ctx, config)
```

## 关键规范（来自官方文档）

1. **只用具名导出**：`export const name`、`export function apply`，**不要 `export default`**。
2. **清单字段**：`package.json` 里声明 `dsh.bundle.patch` 指向 patch 文件。
3. **patch 用 insert**：`- insert: - id/name`，name 填包名而不是路径。
4. **依赖服务用 inject**：插件在依赖就绪后才会执行 apply。

## 安装

```bash
# 从 GitHub 安装（会拉源码，需 allowBuilds 授权）
dsh plugin --profile web add github:<你的用户名>/dsh-remote#path:dsh-plugin

# 或本地安装
dsh plugin --profile web add ./dsh-plugin

# 验证是否挂载
dsh --profile web --dump-config | grep dsh-remote
```

安装后在 profile 的 `cordis.patch.yaml` 里把 `serverUrl` 改成你的 Cloudflare Worker 地址：

```yaml
- insert:
    - id: dsh-remote
      name: '@dsh-remote/host-plugin'
      config:
        serverUrl: 'https://dsh-remote-relay.<你的子域>.workers.dev'
        autoReconnect: true
```

重启 DSH 后生效。

## 构建

```bash
pnpm install
pnpm build   # tsc 输出到 lib/
```
