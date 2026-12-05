/* DSH Remote 云桌面控制端逻辑 */
(function () {
  'use strict';
  const $ = (id) => document.getElementById(id);
  const state = {
    username: '', token: '', ws: null, connected: false, agentOnline: false,
    pending: new Map(), screenW: 0, screenH: 0,
    quality: 70, fps: 20, scale: 100, mode: 'adaptive',
    dragging: false, lastFpsAt: 0, frameCount: 0,
  };

  const newId = () => (crypto.randomUUID && crypto.randomUUID()) || Math.random().toString(36).slice(2);
  function hashPassword(username, password) {
    return crypto.subtle.digest('SHA-256', new TextEncoder().encode(username + ':' + password))
      .then((buf) => Array.from(new Uint8Array(buf)).map((b) => b.toString(16).padStart(2, '0')).join(''));
  }
  let toastTimer;
  function toast(msg) { const el = $('toast'); el.textContent = msg; el.classList.remove('hidden'); clearTimeout(toastTimer); toastTimer = setTimeout(() => el.classList.add('hidden'), 2200); }

  /* ---------- 登录 ---------- */
  $('login-form').addEventListener('submit', async (e) => {
    e.preventDefault();
    const username = $('username').value.trim();
    const password = $('password').value;
    const err = $('login-error'); err.textContent = '';
    const btn = $('login-btn'); btn.disabled = true; btn.textContent = '连接中...';
    try {
      const passwordHash = await hashPassword(username, password);
      const res = await fetch('/api/login', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ username, passwordHash }) });
      const data = await res.json();
      if (!data.ok) throw new Error(data.error || '登录失败');
      state.username = username; state.token = data.token;
      $('login-view').classList.add('hidden'); $('app-view').classList.remove('hidden');
      $('room-label').textContent = '房间: ' + username;
      connectWs();
    } catch (ex) { err.textContent = ex.message; }
    finally { btn.disabled = false; btn.textContent = '连接云桌面'; }
  });

  $('btn-logout').onclick = () => { if (state.ws) state.ws.close(); state.token = ''; $('app-view').classList.add('hidden'); $('login-view').classList.remove('hidden'); };

  /* ---------- WebSocket ---------- */
  function connectWs() {
    if (state.ws && state.ws.readyState <= 1) return;
    const proto = location.protocol === 'https:' ? 'wss:' : 'ws:';
    const url = `${proto}//${location.host}/ws?room=${encodeURIComponent(state.username)}&role=controller`;
    const ws = new WebSocket(url);
    ws.binaryType = 'arraybuffer';
    state.ws = ws;
    $('connecting-overlay').classList.remove('hidden');

    ws.onopen = () => {
      ws.send(JSON.stringify({ v: 2, id: newId(), type: 'hello', role: 'controller', payload: { room: state.username, role: 'controller', credential: state.token }, ts: Date.now() }));
    };
    ws.onmessage = (ev) => {
      if (ev.data instanceof ArrayBuffer) { renderFrame(ev.data); return; }
      handleMessage(ev.data);
    };
    ws.onclose = () => {
      state.connected = false; setAgent(false);
      $('connecting-overlay').classList.remove('hidden');
      if (state.token) setTimeout(connectWs, 2500);
    };
    ws.onerror = () => {};
  }

  function handleMessage(raw) {
    let msg; try { msg = JSON.parse(raw); } catch { return; }
    if (msg.type === 'hello' && msg.role === 'server') {
      state.connected = true; $('connecting-overlay').classList.add('hidden');
    } else if (msg.type === 'event' && msg.role === 'server') {
      const ev = msg.payload && msg.payload.event;
      if (ev === 'peer_online' && msg.payload.role === 'agent') { setAgent(true); toast('电脑已上线'); }
      if (ev === 'peer_offline' && msg.payload.role === 'agent') { setAgent(false); toast('电脑已离线'); }
    } else if (msg.type === 'result') {
      const p = msg.payload || {}; const entry = state.pending.get(p.replyTo);
      if (entry) { clearTimeout(entry.timer); state.pending.delete(p.replyTo); p.ok ? entry.resolve(p.data) : entry.reject(new Error(p.error || '失败')); }
    } else if (msg.type === 'event' && msg.role === 'agent') {
      const p = msg.payload || {};
      if (p.event === 'info') { if (p.data && p.data.screen) setResolution(p.data.screen.w, p.data.screen.h); }
      if (p.event === 'perf') updatePerf(p.data || {});
      if (p.event === 'clipboard') { $('clipboard-text').value = (p.data && p.data.text) || ''; toast('已读取电脑剪贴板'); }
    }
  }

  function setAgent(on) { state.agentOnline = on; const el = $('agent-status'); el.className = 'status-pill ' + (on ? 'online' : ''); el.innerHTML = '<i></i> ' + (on ? '电脑在线' : '电脑离线'); }
  function setResolution(w, h) { state.screenW = w; state.screenH = h; $('resolution-info').textContent = `分辨率: ${w}×${h}`; }
  function updatePerf(d) {
    state.frameCount++;
    const now = Date.now();
    if (now - state.lastFpsAt >= 1000) {
      const fps = Math.round(state.frameCount * 1000 / (now - state.lastFpsAt));
      $('perf-info').textContent = `${fps} fps · ${d.cost_ms || '--'} ms`;
      state.frameCount = 0; state.lastFpsAt = now;
    }
  }

  function sendCommand(payload, timeoutMs = 15000) {
    return new Promise((resolve, reject) => {
      if (!state.connected || !state.ws || state.ws.readyState !== 1) { reject(new Error('未连接到中继')); return; }
      const id = newId();
      const timer = setTimeout(() => { state.pending.delete(id); reject(new Error('命令超时')); }, timeoutMs);
      state.pending.set(id, { resolve, reject, timer });
      state.ws.send(JSON.stringify({ v: 2, id, type: 'cmd', role: 'controller', payload, ts: Date.now() }));
    });
  }
  async function runCmd(payload) { try { return await sendCommand(payload); } catch (e) { toast(e.message); throw e; } }

  /* ---------- 视频帧渲染 ---------- */
  const canvas = $('screen-canvas');
  const ctx = canvas.getContext('2d');
  let imgBitmap = null;
  async function renderFrame(data) {
    // 格式: [0x01][w u16 BE][h u16 BE][q u8][jpeg...]
    const dv = new DataView(data);
    if (dv.getUint8(0) !== 0x01 || data.byteLength < 6) return;
    const w = dv.getUint16(1, false), h = dv.getUint16(3, false), q = dv.getUint8(5);
    const jpeg = data.slice(6);
    try {
      const blob = new Blob([jpeg], { type: 'image/jpeg' });
      const bmp = await createImageBitmap(blob);
      if (canvas.width !== w || canvas.height !== h) { canvas.width = w; canvas.height = h; }
      ctx.drawImage(bmp, 0, 0);
      bmp.close();
      canvas.classList.remove('hidden');
      $('screen-placeholder').classList.add('hidden');
      setResolution(w, h);
      state.quality = q;
    } catch (_) {}
  }

  /* ---------- 坐标映射 ---------- */
  function toRemote(ev) {
    const rect = canvas.getBoundingClientRect();
    // canvas 用 object-fit: contain，需计算实际绘制区域
    const scale = Math.min(rect.width / canvas.width, rect.height / canvas.height);
    const drawW = canvas.width * scale, drawH = canvas.height * scale;
    const offX = (rect.width - drawW) / 2, offY = (rect.height - drawH) / 2;
    const x = Math.round((ev.clientX - rect.left - offX) / scale);
    const y = Math.round((ev.clientY - rect.top - offY) / scale);
    const cx = Math.max(0, Math.min(canvas.width, x)), cy = Math.max(0, Math.min(canvas.height, y));
    $('cursor-info').textContent = `坐标: ${cx},${cy}`;
    return { x: cx, y: cy };
  }

  // 鼠标事件
  canvas.addEventListener('mousemove', (ev) => {
    if (!state.agentOnline) return;
    const p = toRemote(ev);
    runCmd({ method: 'input.move', params: p }).catch(() => {});
  });
  canvas.addEventListener('mousedown', (ev) => {
    if (!state.agentOnline) return;
    const p = toRemote(ev);
    runCmd({ method: 'input.down', params: { ...p, button: btnName(ev.button) } }).catch(() => {});
  });
  canvas.addEventListener('mouseup', (ev) => {
    if (!state.agentOnline) return;
    const p = toRemote(ev);
    runCmd({ method: 'input.up', params: { ...p, button: btnName(ev.button) } }).catch(() => {});
  });
  canvas.addEventListener('click', (ev) => {
    if (!state.agentOnline) return;
    const p = toRemote(ev);
    runCmd({ method: 'input.click', params: { ...p, button: btnName(ev.button), double: ev.detail >= 2 } }).catch(() => {});
  });
  canvas.addEventListener('dblclick', (ev) => { ev.preventDefault(); });
  canvas.addEventListener('wheel', (ev) => {
    if (!state.agentOnline) return;
    ev.preventDefault();
    const p = toRemote(ev);
    runCmd({ method: 'input.scroll', params: { ...p, delta: ev.deltaY } }).catch(() => {});
  }, { passive: false });
  canvas.addEventListener('contextmenu', (ev) => ev.preventDefault());

  function btnName(b) { return b === 2 ? 'right' : b === 1 ? 'middle' : 'left'; }

  // 键盘事件 → 远程
  document.addEventListener('keydown', (ev) => {
    if (!state.agentOnline) return;
    // F11 全屏交给浏览器
    if (ev.key === 'F11') return;
    if (ev.key === 'Escape' && document.fullscreenElement) return;
    // 登录框聚焦时不转发
    if (!($('app-view') && !$('app-view').classList.contains('hidden'))) return;
    if (ev.target && /INPUT|TEXTAREA|SELECT/.test(ev.target.tagName)) return;
    ev.preventDefault();
    const keys = keyToRemote(ev);
    if (keys) runCmd({ method: 'input.key', params: { keys, action: 'down' } }).catch(() => {});
    if (ev.key.length === 1 && !ev.ctrlKey && !ev.altKey && !ev.metaKey) {
      runCmd({ method: 'input.type', params: { text: ev.key } }).catch(() => {});
    }
  });
  document.addEventListener('keyup', (ev) => {
    if (!state.agentOnline) return;
    if (ev.target && /INPUT|TEXTAREA|SELECT/.test(ev.target.tagName)) return;
    const keys = keyToRemote(ev);
    if (keys) runCmd({ method: 'input.key', params: { keys, action: 'up' } }).catch(() => {});
  });
  function keyToRemote(ev) {
    const parts = [];
    if (ev.ctrlKey) parts.push('ctrl');
    if (ev.altKey) parts.push('alt');
    if (ev.shiftKey) parts.push('shift');
    if (ev.metaKey) parts.push('win');
    let k = ev.key;
    const map = { ' ': 'space', 'ArrowUp': 'up', 'ArrowDown': 'down', 'ArrowLeft': 'left', 'ArrowRight': 'right', 'Enter': 'enter', 'Backspace': 'backspace', 'Tab': 'tab', 'Escape': 'esc', 'Delete': 'delete' };
    k = map[k] || (k.length === 1 ? k.toLowerCase() : k.toLowerCase());
    if (ev.key.length === 1 && !ev.ctrlKey && !ev.altKey && !ev.metaKey) return null; // 由 input.type 处理
    parts.push(k);
    return parts.join(',');
  }

  /* ---------- 工具栏 ---------- */
  $('btn-screenshot').onclick = () => { if (state.agentOnline) runCmd({ method: 'screen.screenshot' }).catch(() => {}); else toast('电脑未在线'); };
  $('btn-fullscreen').onclick = toggleFullscreen;
  function toggleFullscreen() {
    const app = $('app-view');
    if (!document.fullscreenElement) {
      app.requestFullscreen && app.requestFullscreen();
      app.classList.add('fullscreen-mode');
      $('btn-fullscreen').textContent = '⛶ 退出全屏';
    } else {
      document.exitFullscreen && document.exitFullscreen();
      app.classList.remove('fullscreen-mode');
      $('btn-fullscreen').textContent = '⛶ 全屏';
    }
  }

  // 设置抽屉
  $('btn-settings').onclick = () => { $('settings-panel').classList.toggle('hidden'); $('clipboard-panel').classList.add('hidden'); };
  $('btn-close-settings').onclick = () => $('settings-panel').classList.add('hidden');
  $('sel-mode').onchange = (e) => { const mode = e.target.value; const dis = mode !== 'adaptive'; $('rng-quality').disabled = dis; $('rng-fps').disabled = dis; $('rng-scale').disabled = dis; };
  $('rng-quality').oninput = (e) => $('val-quality').textContent = e.target.value;
  $('rng-fps').oninput = (e) => $('val-fps').textContent = e.target.value;
  $('rng-scale').oninput = (e) => $('val-scale').textContent = e.target.value + '%';
  $('btn-apply-settings').onclick = async () => {
    try {
      const r = await runCmd({ method: 'screen.config', params: { mode: $('sel-mode').value, quality: +$('rng-quality').value, fps: +$('rng-fps').value, scale: +$('rng-scale').value / 100 } });
      toast('设置已应用: ' + (r && r.mode ? r.mode : 'ok'));
    } catch (_) {}
  };

  // 剪贴板抽屉
  $('btn-clipboard').onclick = () => { $('clipboard-panel').classList.toggle('hidden'); $('settings-panel').classList.add('hidden'); };
  $('btn-close-clipboard').onclick = () => $('clipboard-panel').classList.add('hidden');
  $('btn-clip-send').onclick = async () => { try { await runCmd({ method: 'clipboard.set', params: { text: $('clipboard-text').value } }); toast('已发送到电脑'); } catch (_) {} };
  $('btn-clip-get').onclick = async () => { try { const r = await runCmd({ method: 'clipboard.get' }); $('clipboard-text').value = (r && r.text) || ''; toast('已读取'); } catch (_) {} };

  // 本地保存凭证
  try { const saved = JSON.parse(localStorage.getItem('dsh-remote-user') || 'null'); if (saved) $('username').value = saved; } catch (_) {}
  $('login-form').addEventListener('submit', () => { try { localStorage.setItem('dsh-remote-user', $('username').value.trim()); } catch (_) {} });
})();
