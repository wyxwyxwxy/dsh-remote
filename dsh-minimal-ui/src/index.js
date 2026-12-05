/**
 * 宿主（Node）入口。
 *
 * 设计原则：界面的所有数据都来自 DSH 已有的 client Remote（sessions/skills/
 * pluginInventory 等），宿主侧不重复造轮子。这里只提供两个「增强」能力：
 *   1. 一个健康检查路由，便于确认插件已挂载；
 *   2. 一个云桌面状态代理，让简约界面能查询远控房间而不暴露任何密钥。
 *
 * 兼容性：不同 DSH 版本的路由注册 API 不同（ctx.router / ctx.server / ctx.http）。
 * 因此全部通过 ctx.get 探测，探测不到就静默跳过，绝不让插件因 API 差异而崩溃。
 */
const PLUGIN_ID = 'dsh-minimal-ui'

/** 探测可用的路由注册器，返回 { get(path, fn), post(path, fn) } 或 null */
function findRouter(ctx) {
  for (const name of ['router', 'server', 'http', 'webRouter']) {
    let svc = null
    try { svc = ctx.get ? ctx.get(name) : ctx[name] } catch (_) {}
    if (!svc) continue
    // 常见形态：svc.get(path, handler) / svc.route(...).get(...) / svc.use(...)
    if (typeof svc.get === 'function' && typeof svc.post === 'function') return svc
    if (typeof svc.route === 'function') {
      return {
        get: (p, fn) => svc.route(p).get(fn),
        post: (p, fn) => svc.route(p).post(fn),
      }
    }
  }
  return null
}

/** 探测凭据服务（可选，用来读取云桌面地址而不写进前端配置） */
function findCredentials(ctx) {
  for (const name of ['credentials']) {
    let svc = null
    try { svc = ctx.get ? ctx.get(name) : ctx[name] } catch (_) {}
    if (svc && typeof svc.resolve === 'function') return svc
  }
  return null
}

export function apply(ctx, config) {
  if (typeof ctx.effect !== 'function') return

  ctx.effect(() => {
    const cleanups = []
    const router = findRouter(ctx)

    if (router) {
      try {
        router.get('/dsh-minimal-ui/health', async () => ({
          ok: true, plugin: PLUGIN_ID, ts: Date.now(),
        }))
      } catch (_) { /* 路由注册失败不影响插件加载 */ }

      // 云桌面地址解析：优先从凭据服务读，其次用配置，绝不返回密钥本身。
      try {
        router.get('/dsh-minimal-ui/remote-url', async () => {
          let url = (config && config.remoteUrl) || ''
          const creds = findCredentials(ctx)
          if (creds) {
            try {
              const rec = await creds.resolve('DSH_REMOTE_URL')
              if (rec && (rec.value || rec.secret)) url = rec.value || rec.secret
            } catch (_) {}
          }
          return { ok: true, url }
        })
      } catch (_) {}
    }

    return () => {
      for (const fn of cleanups) { try { fn() } catch (_) {} }
    }
  }, PLUGIN_ID)
}
