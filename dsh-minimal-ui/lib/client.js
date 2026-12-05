/**
 * dsh-minimal-ui —— DSH Web 简约界面（client 侧入口）
 *
 * 唯一手写源；scripts/build.mjs 复制为 lib/client.js。
 * 不依赖 JSX 编译：统一用 React.createElement，离线预览页与 DSH 运行时都能加载。
 *
 * 架构：
 *  - ctx.slots.inject('main', ...) 注册整页面板
 *  - ctx.slots.inject('sidebar.panellist', ...) 注册侧栏入口
 *  - 通过 ctx.get(name) 探测真实服务，缺失时显示明确空状态
 */
export const inject = ['slots'] 

/* ---------------- 主题与样式（一次性注入） ---------------- */
const STYLE_ID = 'dsh-minimal-ui-style'
const CSS = `
.dmu-root{--dmu-bg:var(--dsw-alias-bg-base,#f7f8fa);--dmu-layer:var(--dsw-alias-bg-layer-1,#fff);--dmu-border:var(--dsw-alias-border-l2,#e5e7eb);--dmu-text:var(--dsw-alias-text-primary,#1f2430);--dmu-muted:var(--dsw-alias-text-tertiary,#8b93a3);--dmu-brand:var(--dsw-alias-brand-primary,#4f46e5);--dmu-radius:8px;box-sizing:border-box;height:100%;display:flex;flex-direction:column;background:var(--dmu-bg);color:var(--dmu-text);font-size:13px;overflow:hidden}
.dmu-root *{box-sizing:border-box}
body[data-ds-dark-theme] .dmu-root{--dmu-bg:#0f1115;--dmu-layer:#181b21;--dmu-border:#2b303a;--dmu-text:#e6e9ef;--dmu-muted:#8b93a3;--dmu-brand:#7c9bff}
.dmu-root.compact{font-size:12px}
.dmu-root.compact .dmu-pad{padding:8px 14px}
.dmu-head{display:flex;align-items:center;gap:12px;padding:12px 18px;border-bottom:1px solid var(--dmu-border);background:var(--dmu-layer);flex:0 0 auto}
.dmu-logo{width:28px;height:28px;border-radius:7px;background:linear-gradient(135deg,#5b8cff,#7a5bff);color:#fff;display:grid;place-items:center;font-weight:800;font-size:10px;letter-spacing:.5px}
.dmu-title{font-weight:700;font-size:14px}
.dmu-spacer{flex:1}
.dmu-tabs{display:flex;gap:2px;padding:8px 18px;border-bottom:1px solid var(--dmu-border);background:var(--dmu-layer);flex:0 0 auto;overflow-x:auto}
.dmu-tab{padding:6px 14px;border-radius:6px;cursor:pointer;color:var(--dmu-muted);white-space:nowrap;border:1px solid transparent;font-size:12px}
.dmu-tab:hover{background:var(--dmu-bg)}
.dmu-tab.active{color:var(--dmu-brand);background:var(--dmu-bg);border-color:var(--dmu-border);font-weight:600}
.dmu-body{flex:1;min-height:0;overflow:auto;padding:18px}
.dmu-pad{max-width:920px;margin:0 auto}
.dmu-card{background:var(--dmu-layer);border:1px solid var(--dmu-border);border-radius:var(--dmu-radius);padding:14px 16px;margin-bottom:12px}
.dmu-card h3{margin:0 0 10px;font-size:13px}
.dmu-row{display:flex;align-items:center;gap:10px;padding:9px 0;border-bottom:1px solid var(--dmu-border)}
.dmu-row:last-child{border-bottom:none}
.dmu-row .t{flex:1;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.dmu-row .m{color:var(--dmu-muted);font-size:11px;font-variant-numeric:tabular-nums}
.dmu-btn{border:1px solid var(--dmu-border);background:var(--dmu-layer);color:var(--dmu-text);border-radius:6px;padding:6px 12px;cursor:pointer;font-size:12px}
.dmu-btn:hover{border-color:var(--dmu-brand)}
.dmu-btn.primary{background:var(--dmu-brand);color:#fff;border-color:var(--dmu-brand)}
.dmu-grid{display:grid;grid-template-columns:repeat(auto-fill,minmax(220px,1fr));gap:12px}
.dmu-stat{padding:14px;border-radius:var(--dmu-radius);border:1px solid var(--dmu-border);background:var(--dmu-layer)}
.dmu-stat .n{font-size:22px;font-weight:700;font-variant-numeric:tabular-nums}
.dmu-stat .l{color:var(--dmu-muted);font-size:11px;margin-top:2px}
.dmu-empty{text-align:center;color:var(--dmu-muted);padding:48px 16px;line-height:1.7}
.dmu-empty .ico{font-size:34px;opacity:.5}
.dmu-toggle{display:flex;align-items:center;gap:8px;cursor:pointer}
.dmu-field{display:flex;align-items:center;justify-content:space-between;padding:10px 0;border-bottom:1px solid var(--dmu-border)}
.dmu-field label{color:var(--dmu-muted)}
.dmu-input,.dmu-select{padding:6px 9px;border:1px solid var(--dmu-border);border-radius:6px;background:var(--dmu-bg);color:var(--dmu-text);font-size:12px}
.dmu-pill{font-size:10px;padding:2px 8px;border-radius:10px;background:var(--dmu-bg);border:1px solid var(--dmu-border);color:var(--dmu-muted)}
.dmu-link{color:var(--dmu-brand);text-decoration:none;cursor:pointer}
.dmu-spinner{display:inline-block;width:12px;height:12px;border:2px solid var(--dmu-border);border-top-color:var(--dmu-brand);border-radius:50%;animation:dmu-spin .7s linear infinite;vertical-align:middle}
@keyframes dmu-spin{to{transform:rotate(360deg)}}
.dmu-side-entry{display:flex;align-items:center;gap:8px}
`
function ensureStyle() {
  if (typeof document === 'undefined') return
  if (document.getElementById(STYLE_ID)) return
  const el = document.createElement('style')
  el.id = STYLE_ID
  el.textContent = CSS
  document.head.appendChild(el)
}

/* ---------------- 外部 React 获取（从运行时或全局） ---------------- */
function getReact() {
  if (typeof window !== 'undefined' && window.DSH_REACT) return window.DSH_REACT
  // DSH client runtime 可能通过模块提供；用 dynamic require 兜底
  try {
    // @ts-ignore
    return require('react')
  } catch (_) {
    return null
  }
}

/* ---------------- 小工具 ---------------- */
function safeList(v) { return Array.isArray(v) ? v : (v && Array.isArray(v.items) ? v.items : []) }
function fmtTime(t) { if (!t) return ''; try { return new Date(t).toLocaleString() } catch (_) { return String(t) } }
function short(s, n = 60) { s = String(s || ''); return s.length > n ? s.slice(0, n) + '…' : s }

/* ---------------- 探测服务 ---------------- */
function probe(ctx, names) {
  const out = {}
  for (const n of names) {
    try { out[n] = ctx.get ? ctx.get(n) : (ctx[n] || null) } catch (_) { out[n] = null }
  }
  return out
}

/* ---------------- 主组件工厂 ---------------- */
function createApp(React) {
  const { useState, useEffect, useCallback, useMemo, createElement: h } = React

  const VIEWS = [
    { id: 'overview', label: '总览', icon: '◫' },
    { id: 'sessions', label: '会话', icon: '◷' },
    { id: 'history', label: '历史', icon: '≡' },
    { id: 'models', label: '模型', icon: '◇' },
    { id: 'plugins', label: '插件', icon: '⊞' },
    { id: 'skills', label: '技能', icon: '✦' },
    { id: 'settings', label: '设置', icon: '⚙' },
  ]

  function App({ ctx }) {
    const [view, setView] = useState('overview')
    const [theme, setTheme] = useState(() => localStorage.getItem('dmu.theme') || 'auto')
    const [density, setDensity] = useState(() => localStorage.getItem('dmu.density') || 'cozy')
    const [remoteUrl, setRemoteUrl] = useState(() => localStorage.getItem('dmu.remoteUrl') || '')
    const svc = useMemo(() => probe(ctx, ['sessions', 'models', 'pluginInventory', 'pluginManager', 'skills', 'remote']), [ctx])

    // 应用主题
    useEffect(() => {
      try {
        if (theme === 'dark') document.body.setAttribute('data-ds-dark-theme', '1')
        else if (theme === 'light') document.body.removeAttribute('data-ds-dark-theme')
        localStorage.setItem('dmu.theme', theme)
      } catch (_) {}
    }, [theme])
    useEffect(() => { try { localStorage.setItem('dmu.density', density) } catch (_) {} }, [density])
    useEffect(() => { try { localStorage.setItem('dmu.remoteUrl', remoteUrl) } catch (_) {} }, [remoteUrl])

    return h('div', { className: 'dmu-root' + (density === 'compact' ? ' compact' : '') },
      h('div', { className: 'dmu-head' },
        h('div', { className: 'dmu-logo' }, 'DSH'),
        h('div', { className: 'dmu-title' }, '简约控制台'),
        h('div', { className: 'dmu-spacer' }),
        theme === 'dark'
          ? h('button', { className: 'dmu-btn', onClick: () => setTheme('light'), title: '切换到浅色' }, '☀')
          : h('button', { className: 'dmu-btn', onClick: () => setTheme('dark'), title: '切换到深色' }, '☾')
      ),
      h('div', { className: 'dmu-tabs' },
        VIEWS.map(v => h('button', {
          key: v.id,
          className: 'dmu-tab' + (view === v.id ? ' active' : ''),
          onClick: () => setView(v.id),
        }, v.icon + '  ' + v.label))
      ),
      h('div', { className: 'dmu-body' },
        h('div', { className: 'dmu-pad' },
          view === 'overview' ? h(OverviewView, { svc, setView, remoteUrl }) :
          view === 'sessions' ? h(SessionsView, { svc }) :
          view === 'history' ? h(HistoryView, { svc }) :
          view === 'models' ? h(ModelsView, { svc }) :
          view === 'plugins' ? h(PluginsView, { svc }) :
          view === 'skills' ? h(SkillsView, { svc }) :
          view === 'settings' ? h(SettingsView, { theme, setTheme, density, setDensity, remoteUrl, setRemoteUrl }) : null
        )
      )
    )
  }

  /* ---------- 总览 ---------- */
  function OverviewView({ svc, setView, remoteUrl }) {
    const [sessions, setSessions] = useState([])
    const [plugins, setPlugins] = useState([])
    useEffect(() => {
      let alive = true
      ;(async () => {
        if (svc.sessions && svc.sessions.list) {
          try { const r = await svc.sessions.list(); if (alive) setSessions(safeList(r)) } catch (_) {}
        }
        if (svc.pluginInventory && svc.pluginInventory.list) {
          try { const r = await svc.pluginInventory.list(); if (alive) setPlugins(safeList(r)) } catch (_) {}
        }
      })()
      return () => { alive = false }
    }, [svc])
    const active = sessions.filter(s => s.status === 'running' || s.running).length
    return h('div', null,
      h('div', { className: 'dmu-grid' },
        h('div', { className: 'dmu-stat' }, h('div', { className: 'n' }, sessions.length), h('div', { className: 'l' }, '会话总数')),
        h('div', { className: 'dmu-stat' }, h('div', { className: 'n' }, active), h('div', { className: 'l' }, '运行中')),
        h('div', { className: 'dmu-stat' }, h('div', { className: 'n' }, plugins.length), h('div', { className: 'l' }, '已装插件')),
        remoteUrl
          ? h('div', { className: 'dmu-stat', style: { cursor: 'pointer' }, onClick: () => window.open(remoteUrl, '_blank') },
              h('div', { className: 'n', style: { fontSize: 15, color: 'var(--dmu-brand)' } }, '打开云桌面 ↗'), h('div', { className: 'l' }, '远控这台电脑'))
          : h('div', { className: 'dmu-stat' }, h('div', { className: 'n', style: { fontSize: 15 } }, '未配置'), h('div', { className: 'l' }, '在设置里填云桌面地址'))
      ),
      h('div', { className: 'dmu-card', style: { marginTop: 14 } },
        h('h3', null, '快速入口'),
        h('div', { style: { display: 'flex', gap: 8, flexWrap: 'wrap' } },
          VIEWS.filter(v => v.id !== 'overview').map(v =>
            h('button', { key: v.id, className: 'dmu-btn', onClick: () => setView(v.id) }, v.icon + ' ' + v.label)
          )
        )
      )
    )
  }

  /* ---------- 会话 ---------- */
  function SessionsView({ svc }) {
    const [list, setList] = useState([])
    const [loading, setLoading] = useState(true)
    const [err, setErr] = useState('')
    const load = useCallback(async () => {
      if (!svc.sessions || !svc.sessions.list) { setErr('sessions 服务不可用'); setLoading(false); return }
      setLoading(true)
      try { const r = await svc.sessions.list(); setList(safeList(r)); setErr('') }
      catch (e) { setErr(String(e && e.message || e)) }
      finally { setLoading(false) }
    }, [svc])
    useEffect(() => { load() }, [load])
    if (loading) return h('div', { className: 'dmu-empty' }, h('span', { className: 'dmu-spinner' }), ' 加载中...')
    if (err) return h(Empty, { ico: '◷', text: err })
    return h('div', { className: 'dmu-card' },
      h('div', { style: { display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 6 } },
        h('h3', { style: { margin: 0 } }, '会话 (' + list.length + ')'),
        h('button', { className: 'dmu-btn', onClick: load }, '⟳ 刷新')
      ),
      list.length === 0 ? h('div', { className: 'dmu-empty' }, '暂无会话') :
      list.map(s => h('div', { className: 'dmu-row', key: s.id || s.title },
        h('span', { className: 'dmu-pill' }, (s.status === 'running' || s.running) ? '运行中' : (s.status || '空闲')),
        h('span', { className: 't', title: s.title }, short(s.title || s.id || '(无标题)', 80)),
        h('span', { className: 'm' }, fmtTime(s.updatedAt || s.updated || s.createdAt)),
        s.cwd || s.directory ? h('span', { className: 'm', title: s.cwd || s.directory }, '◉ ' + short(s.cwd || s.directory, 24)) : null
      ))
    )
  }

  /* ---------- 历史轨迹 ---------- */
  function HistoryView({ svc }) {
    const [list, setList] = useState([])
    const [err, setErr] = useState('')
    useEffect(() => {
      let alive = true
      ;(async () => {
        // 尝试多种可能的 trajectory / session log 数据源
        const r = svc.remote || svc.sessions
        let data = null
        try {
          if (svc.sessions && svc.sessions.trajectory) data = await svc.sessions.trajectory()
          else if (svc.remote && svc.remote.trajectory && svc.remote.trajectory.list) data = await svc.remote.trajectory.list()
        } catch (_) {}
        if (alive) {
          if (data) setList(safeList(data))
          else setErr('当前 DSH 构建未暴露 client 侧轨迹接口，历史请在会话详情中查看。')
        }
      })()
      return () => { alive = false }
    }, [svc])
    if (err) return h(Empty, { ico: '≡', text: err })
    return h('div', { className: 'dmu-card' },
      h('h3', null, '操作历史 / 轨迹'),
      list.length === 0 ? h('div', { className: 'dmu-empty' }, '暂无轨迹记录') :
      list.map((e, i) => h('div', { className: 'dmu-row', key: i },
        h('span', { className: 'dmu-pill' }, e.type || e.kind || 'event'),
        h('span', { className: 't' }, short(e.summary || e.text || e.content || JSON.stringify(e), 100)),
        h('span', { className: 'm' }, fmtTime(e.ts || e.time))
      ))
    )
  }

  /* ---------- 模型 ---------- */
  function ModelsView({ svc }) {
    const [list, setList] = useState([])
    const [err, setErr] = useState('')
    useEffect(() => {
      let alive = true
      ;(async () => {
        let data = null
        try {
          if (svc.models && svc.models.list) data = await svc.models.list()
          else if (svc.remote && svc.remote.models && svc.remote.models.list) data = await svc.remote.models.list()
        } catch (_) {}
        if (alive) {
          if (data) setList(safeList(data))
          else setErr('当前 DSH 构建未暴露 client 侧模型接口，模型配置请在设置中完成。')
        }
      })()
      return () => { alive = false }
    }, [svc])
    if (err) return h(Empty, { ico: '◇', text: err })
    return h('div', { className: 'dmu-card' },
      h('h3', null, '可用模型 (' + list.length + ')'),
      list.length === 0 ? h('div', { className: 'dmu-empty' }, '暂无模型数据') :
      list.map((m, i) => h('div', { className: 'dmu-row', key: m.id || i },
        h('span', { className: 't' }, m.name || m.id || m.model || '(未命名)'),
        h('span', { className: 'm' }, m.provider || m.baseURL || m.baseUrl || ''),
        h('span', { className: 'dmu-pill' }, m.enabled === false ? '停用' : '启用')
      ))
    )
  }

  /* ---------- 插件 ---------- */
  function PluginsView({ svc }) {
    const [list, setList] = useState([])
    const [err, setErr] = useState('')
    useEffect(() => {
      let alive = true
      ;(async () => {
        if (!svc.pluginInventory || !svc.pluginInventory.list) { if (alive) setErr('pluginInventory 服务不可用'); return }
        try {
          const r = await svc.pluginInventory.list()
          if (alive) setList(safeList(r))
        } catch (e) { if (alive) setErr(String(e && e.message || e)) }
      })()
      return () => { alive = false }
    }, [svc])
    if (err) return h(Empty, { ico: '⊞', text: err })
    return h('div', { className: 'dmu-card' },
      h('h3', null, '已安装插件 (' + list.length + ')'),
      list.length === 0 ? h('div', { className: 'dmu-empty' }, '暂无插件') :
      list.map((p, i) => h('div', { className: 'dmu-row', key: p.id || p.name || i },
        h('span', { className: 't' }, p.name || p.id || '(未命名)'),
        h('span', { className: 'm' }, p.version || ''),
        h('span', { className: 'dmu-pill' }, p.enabled === false ? '停用' : '启用')
      ))
    )
  }

  /* ---------- 技能 ---------- */
  function SkillsView({ svc }) {
    const [list, setList] = useState([])
    const [err, setErr] = useState('')
    useEffect(() => {
      let alive = true
      ;(async () => {
        if (!svc.skills || !svc.skills.list) { if (alive) setErr('skills 服务不可用'); return }
        try {
          const r = await svc.skills.list({})
          if (alive) setList(safeList(r))
        } catch (e) { if (alive) setErr(String(e && e.message || e)) }
      })()
      return () => { alive = false }
    }, [svc])
    if (err) return h(Empty, { ico: '✦', text: err })
    return h('div', { className: 'dmu-card' },
      h('h3', null, '技能 (' + list.length + ')'),
      list.length === 0 ? h('div', { className: 'dmu-empty' }, '暂无技能') :
      list.map((s, i) => h('div', { className: 'dmu-row', key: s.id || s.name || i },
        h('span', { className: 't' }, s.name || s.id || '(未命名)'),
        h('span', { className: 'm' }, short(s.description || '', 60))
      ))
    )
  }

  /* ---------- 设置 ---------- */
  function SettingsView({ theme, setTheme, density, setDensity, remoteUrl, setRemoteUrl }) {
    return h('div', { className: 'dmu-card' },
      h('h3', null, '界面设置'),
      h('div', { className: 'dmu-field' },
        h('label', null, '主题'),
        h('select', { className: 'dmu-select', value: theme, onChange: e => setTheme(e.target.value) },
          h('option', { value: 'auto' }, '跟随系统'),
          h('option', { value: 'light' }, '浅色'),
          h('option', { value: 'dark' }, '深色')
        )
      ),
      h('div', { className: 'dmu-field' },
        h('label', null, '界面密度'),
        h('select', { className: 'dmu-select', value: density, onChange: e => setDensity(e.target.value) },
          h('option', { value: 'cozy' }, '宽松'),
          h('option', { value: 'compact' }, '紧凑')
        )
      ),
      h('h3', { style: { marginTop: 18 } }, '云桌面远控'),
      h('div', { className: 'dmu-field' },
        h('label', null, '控制页地址'),
        h('input', { className: 'dmu-input', style: { width: 260 }, value: remoteUrl, placeholder: 'https://你的-worker.workers.dev', onChange: e => setRemoteUrl(e.target.value) })
      ),
      h('p', { className: 'm', style: { color: 'var(--dmu-muted)', lineHeight: 1.6 } },
        '填入 Cloudflare 部署的远控页地址后，总览会出现「打开云桌面」入口。设置仅保存在本机浏览器。')
    )
  }

  function Empty({ ico, text }) {
    return h('div', { className: 'dmu-empty' }, h('div', { className: 'ico' }, ico || '◌'), h('div', null, text || '不可用'))
  }

  return App
}

/* ---------------- 插件入口 ---------------- */
function registerUI(ctx, React) {
  const App = createApp(React)
  const disposers = []

  const doRegister = (slots) => {
    if (!slots || !slots.inject || !slots.register) return
    disposers.push(
      slots.inject('main', () =>
        slots.register(
          { name: 'main', id: 'minimal-ui', order: 10, label: () => '简约控制台' },
          () => React.createElement(App, { ctx })
        )
      )
    )
    disposers.push(
      slots.inject('sidebar.panellist', () =>
        slots.register(
          { name: 'sidebar.panellist', id: 'minimal-ui-entry', order: 50, label: () => '简约控制台' },
          () => React.createElement('div', { className: 'dmu-side-entry' }, '◫  简约控制台')
        )
      )
    )
  }

  // 优先用 ctx.inject（DSH 依赖注入契约，依赖就绪后回调）；否则直接用 ctx.slots
  if (typeof ctx.inject === 'function') {
    const d = ctx.inject(['slots'], (scope) => doRegister(scope.slots || scope))
    if (d) disposers.push(d)
  } else {
    doRegister(ctx.slots)
  }

  return () => {
    for (const d of disposers) { try { d && d() } catch (_) {} }
  }
}

export function apply(ctx) {
  ensureStyle()
  const React = getReact()
  if (!React) {
    // 没有 React 时静默退出，不影响宿主界面
    try { console.warn('[dsh-minimal-ui] 未找到 React，界面未挂载') } catch (_) {}
    return () => {}
  }
  return registerUI(ctx, React)
}
