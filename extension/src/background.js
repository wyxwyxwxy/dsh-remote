/* DSH Remote 被控端后台 service worker
 * 职责：
 *  1. 生成/保存凭证，注册房间到 Cloudflare
 *  2. 主动建立出站 WSS 连接（反向连接，穿透 NAT/代理）
 *  3. 收到控制端命令后用 chrome.debugger (CDP) 在本机执行，回传结果/截图
 */
'use strict';

const PROTO = 1;
const DEFAULT_SERVER = '';
const STORE_KEY = 'dshRemote';
const RECONNECT_BASE = 2000;

const S = {
  serverUrl: DEFAULT_SERVER,
  enabled: false,
  cred: null, // { username, password, agentKey }
  ws: null,
  connected: false,
  peerOnline: false,
  reconnectTimer: null,
  pingTimer: null,
  attached: new Set(), // 已 attach 的 tabId
};

/* ---------------- 存储 ---------------- */
async function load() {
  const data = await chrome.storage.local.get(STORE_KEY);
  const saved = data[STORE_KEY] || {};
  S.serverUrl = saved.serverUrl || DEFAULT_SERVER;
  S.enabled = !!saved.enabled;
  S.cred = saved.cred || null;
}
async function save() {
  await chrome.storage.local.set({
    [STORE_KEY]: { serverUrl: S.serverUrl, enabled: S.enabled, cred: S.cred },
  });
}

function publicState() {
  return {
    serverUrl: S.serverUrl,
    enabled: S.enabled,
    connected: S.connected,
    peerOnline: S.peerOnline,
    cred: S.cred ? { username: S.cred.username, password: S.cred.password } : null,
  };
}
function broadcastState() {
  chrome.runtime.sendMessage({ action: 'stateChanged', state: publicState() }).catch(() => {});
}

/* ---------------- 凭证与注册 ---------------- */
function randomHex(bytes) {
  const arr = new Uint8Array(bytes);
  crypto.getRandomValues(arr);
  return Array.from(arr).map((b) => b.toString(16).padStart(2, '0')).join('');
}
function hashPassword(username, password) {
  return crypto.subtle
    .digest('SHA-256', new TextEncoder().encode(username + ':' + password))
    .then((buf) => Array.from(new Uint8Array(buf)).map((b) => b.toString(16).padStart(2, '0')).join(''));
}
async function ensureCred() {
  if (S.cred && S.cred.username && S.cred.agentKey) return S.cred;
  const username = 'dsh-' + randomHex(4);
  const password = randomHex(8);
  const agentKey = randomHex(32);
  const passwordHash = await hashPassword(username, password);
  const res = await fetch(S.serverUrl + '/api/room/register', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ username, passwordHash, agentKey }),
  });
  const data = await res.json();
  if (!data.ok) throw new Error(data.error || '注册失败');
  S.cred = { username, password, agentKey: data.agentKey || agentKey };
  await save();
  return S.cred;
}

/* ---------------- WebSocket 反向连接 ---------------- */
function connect() {
  if (!S.enabled || !S.serverUrl || !S.cred) return;
  if (S.ws && (S.ws.readyState === 0 || S.ws.readyState === 1)) return;
  const proto = S.serverUrl.startsWith('https') ? 'wss:' : 'ws:';
  const host = S.serverUrl.replace(/^https?:\/\//, '');
  const url = `${proto}//${host}/ws?room=${encodeURIComponent(S.cred.username)}&role=agent`;
  let ws;
  try { ws = new WebSocket(url); } catch (_) { scheduleReconnect(); return; }
  S.ws = ws;

  ws.onopen = () => {
    S.connected = true;
    ws.send(JSON.stringify({
      v: PROTO, id: 'hello-' + Date.now(), type: 'hello', role: 'agent',
      payload: { room: S.cred.username, role: 'agent', credential: S.cred.agentKey }, ts: Date.now(),
    }));
    startPing();
    broadcastState();
  };
  ws.onmessage = (ev) => handleMessage(ev.data);
  ws.onclose = () => {
    S.connected = false;
    S.peerOnline = false;
    stopPing();
    detachAll();
    broadcastState();
    scheduleReconnect();
  };
  ws.onerror = () => { /* onclose 里重连 */ };
}
function scheduleReconnect() {
  clearTimeout(S.reconnectTimer);
  if (!S.enabled) return;
  S.reconnectTimer = setTimeout(connect, RECONNECT_BASE);
}
function startPing() {
  stopPing();
  S.pingTimer = setInterval(() => {
    if (S.ws && S.ws.readyState === 1) {
      S.ws.send(JSON.stringify({ v: PROTO, id: 'ping-' + Date.now(), type: 'ping', role: 'agent', payload: {}, ts: Date.now() }));
    }
  }, 20000);
}
function stopPing() { clearInterval(S.pingTimer); }

function sendEnvelope(type, payload, id) {
  if (S.ws && S.ws.readyState === 1) {
    S.ws.send(JSON.stringify({ v: PROTO, id: id || ('m-' + Date.now() + '-' + Math.random().toString(36).slice(2, 6)), type, role: 'agent', payload, ts: Date.now() }));
  }
}

async function handleMessage(raw) {
  let msg;
  try { msg = JSON.parse(raw); } catch { return; }
  if (msg.type === 'hello' && msg.role === 'server') {
    // 握手成功
  } else if (msg.type === 'event' && msg.role === 'server') {
    const ev = msg.payload && msg.payload.event;
    if (ev === 'peer_online' && msg.payload.role === 'controller') {
      S.peerOnline = true; broadcastState();
    } else if (ev === 'peer_offline' && msg.payload.role === 'controller') {
      S.peerOnline = false; broadcastState();
    }
  } else if (msg.type === 'cmd') {
    const id = msg.id;
    try {
      const data = await executeCommand(msg.payload);
      sendEnvelope('result', { replyTo: id, ok: true, data }, id);
    } catch (ex) {
      sendEnvelope('result', { replyTo: id, ok: false, error: ex && ex.message ? ex.message : String(ex) }, id);
    }
  }
}

/* ---------------- CDP 执行 ---------------- */
async function ensureAttached(tabId) {
  if (S.attached.has(tabId)) return;
  await chrome.debugger.attach({ tabId }, '1.3');
  S.attached.add(tabId);
}
async function detachAll() {
  for (const tabId of Array.from(S.attached)) {
    try { await chrome.debugger.detach({ tabId }); } catch (_) {}
  }
  S.attached.clear();
}
function cdp(tabId, method, params) {
  return chrome.debugger.sendCommand({ tabId }, method, params || {});
}
async function resolveTab(paramTabId) {
  if (paramTabId) return paramTabId;
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  if (!tab) throw new Error('没有可用标签页');
  return tab.id;
}

async function executeCommand(cmd) {
  if (!cmd || !cmd.method) throw new Error('无效命令');
  const m = cmd.method;
  const p = cmd.params || {};

  switch (m) {
    case 'tabs.list': {
      const tabs = await chrome.tabs.query({});
      return tabs.filter((t) => !t.url || /^https?:|^file:/.test(t.url)).map((t) => ({
        id: t.id, title: t.title, url: t.url, active: t.active, favIconUrl: t.favIconUrl,
      }));
    }
    case 'tabs.activate': {
      await chrome.tabs.update(p.tabId, { active: true });
      try { await chrome.windows.update((await chrome.tabs.get(p.tabId)).windowId, { focused: true }); } catch (_) {}
      return { ok: true };
    }
    case 'tabs.close': {
      await chrome.tabs.remove(p.tabId);
      S.attached.delete(p.tabId);
      return { ok: true };
    }
    case 'tabs.create': {
      const tab = await chrome.tabs.create({ url: p.url || 'about:blank' });
      return { id: tab.id };
    }
    case 'nav.goto': {
      const tabId = await resolveTab(p.tabId);
      await chrome.tabs.update(tabId, { url: p.url });
      return { ok: true };
    }
    case 'history.list': {
      const limit = p.limit || 30;
      const items = await chrome.history.search({
        text: p.query || '', maxResults: limit, startTime: 0,
      });
      return items.map((it) => ({ title: it.title, url: it.url, lastVisitTime: it.lastVisitTime }));
    }
    case 'page.screenshot': {
      const tabId = await resolveTab(p.tabId);
      await ensureAttached(tabId);
      const r = await cdp(tabId, 'Page.captureScreenshot', { format: 'png', captureBeyondViewport: false });
      // 主动推一张，也作为命令结果返回
      sendEnvelope('event', { event: 'screenshot', data: { image: r.data, tabId } });
      return { image: r.data, tabId };
    }
    case 'page.snapshot': {
      const tabId = await resolveTab(p.tabId);
      await ensureAttached(tabId);
      const r = await cdp(tabId, 'DOM.getDocument', { depth: -1, pierce: true });
      const html = await cdp(tabId, 'DOM.getOuterHTML', { nodeId: r.root.nodeId });
      let text = html.outerHTML || '';
      if (text.length > 200000) text = text.slice(0, 200000) + '\n...[已截断]';
      return text;
    }
    case 'input.click':
    case 'input.dblclick': {
      const tabId = await resolveTab(p.tabId);
      await ensureAttached(tabId);
      const clickCount = m === 'input.dblclick' ? 2 : 1;
      await cdp(tabId, 'Input.dispatchMouseEvent', { type: 'mousePressed', x: p.x, y: p.y, button: 'left', clickCount });
      await cdp(tabId, 'Input.dispatchMouseEvent', { type: 'mouseReleased', x: p.x, y: p.y, button: 'left', clickCount });
      return { ok: true };
    }
    case 'input.type': {
      const tabId = await resolveTab(p.tabId);
      await ensureAttached(tabId);
      await cdp(tabId, 'Input.insertText', { text: p.text });
      return { ok: true };
    }
    case 'input.key': {
      const tabId = await resolveTab(p.tabId);
      await ensureAttached(tabId);
      const key = p.key;
      const isCombo = key.includes('+');
      if (isCombo) {
        // 组合键，如 Alt+ArrowLeft / Ctrl+A
        const parts = key.split('+');
        const modifiers = parts.slice(0, -1);
        const last = parts[parts.length - 1];
        let mod = 0;
        const map = { Alt: 1, Ctrl: 2, Control: 2, Meta: 4, Shift: 8 };
        modifiers.forEach((x) => { mod |= map[x] || 0; });
        const keyDef = KEY_MAP[last] || { key: last, code: last, windowsVirtualKeyCode: last.charCodeAt(0) || 0 };
        await cdp(tabId, 'Input.dispatchKeyEvent', { type: 'rawKeyDown', modifiers, ...keyDef });
        await cdp(tabId, 'Input.dispatchKeyEvent', { type: 'keyUp', modifiers, ...keyDef });
      } else {
        const keyDef = KEY_MAP[key] || { key, code: p.code || key, windowsVirtualKeyCode: p.windowsVirtualKeyCode || (key.length === 1 ? key.toUpperCase().charCodeAt(0) : 0) };
        await cdp(tabId, 'Input.dispatchKeyEvent', { type: 'rawKeyDown', ...keyDef });
        if (key.length === 1) {
          await cdp(tabId, 'Input.dispatchKeyEvent', { type: 'char', text: key, ...keyDef });
        }
        await cdp(tabId, 'Input.dispatchKeyEvent', { type: 'keyUp', ...keyDef });
      }
      return { ok: true };
    }
    case 'input.scroll': {
      const tabId = await resolveTab(p.tabId);
      await ensureAttached(tabId);
      await cdp(tabId, 'Input.dispatchMouseEvent', { type: 'mouseWheel', x: p.x, y: p.y, deltaX: p.deltaX || 0, deltaY: p.deltaY || 0 });
      return { ok: true };
    }
    case 'runtime.eval': {
      const tabId = await resolveTab(p.tabId);
      await ensureAttached(tabId);
      const r = await cdp(tabId, 'Runtime.evaluate', { expression: p.expression, returnByValue: true, awaitPromise: true });
      if (r.exceptionDetails) throw new Error(r.exceptionDetails.text || '执行异常');
      return r.result && r.result.value !== undefined ? r.result.value : String(r.result && r.result.description || '');
    }
    case 'dom.query': {
      const tabId = await resolveTab(p.tabId);
      await ensureAttached(tabId);
      const expr = `JSON.stringify(Array.from(document.querySelectorAll(${JSON.stringify(p.selector)})).map(e=>({tag:e.tagName,id:e.id,cls:e.className,text:(e.innerText||'').slice(0,200)})))`;
      const r = await cdp(tabId, 'Runtime.evaluate', { expression: expr, returnByValue: true });
      return JSON.parse(r.result.value || '[]');
    }
    default:
      throw new Error('未知命令: ' + m);
  }
}

const KEY_MAP = {
  Enter: { key: 'Enter', code: 'Enter', windowsVirtualKeyCode: 13, nativeVirtualKeyCode: 13 },
  Escape: { key: 'Escape', code: 'Escape', windowsVirtualKeyCode: 27, nativeVirtualKeyCode: 27 },
  Tab: { key: 'Tab', code: 'Tab', windowsVirtualKeyCode: 9, nativeVirtualKeyCode: 9 },
  Backspace: { key: 'Backspace', code: 'Backspace', windowsVirtualKeyCode: 8, nativeVirtualKeyCode: 8 },
  F5: { key: 'F5', code: 'F5', windowsVirtualKeyCode: 116, nativeVirtualKeyCode: 116 },
  ArrowLeft: { key: 'ArrowLeft', code: 'ArrowLeft', windowsVirtualKeyCode: 37, nativeVirtualKeyCode: 37 },
  ArrowRight: { key: 'ArrowRight', code: 'ArrowRight', windowsVirtualKeyCode: 39, nativeVirtualKeyCode: 39 },
  ArrowUp: { key: 'ArrowUp', code: 'ArrowUp', windowsVirtualKeyCode: 38, nativeVirtualKeyCode: 38 },
  ArrowDown: { key: 'ArrowDown', code: 'ArrowDown', windowsVirtualKeyCode: 40, nativeVirtualKeyCode: 40 },
};

/* ---------------- 消息处理（来自侧边栏） ---------------- */
chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
  (async () => {
    switch (msg.action) {
      case 'getState':
        sendResponse(publicState());
        break;
      case 'setServerUrl':
        S.serverUrl = (msg.url || '').replace(/\/+$/, '');
        await save();
        broadcastState();
        if (S.enabled) { S.cred && disconnect(); connect(); }
        sendResponse({ ok: true });
        break;
      case 'setEnabled': {
        S.enabled = !!msg.enabled;
        if (S.enabled) {
          if (!S.serverUrl) { sendResponse({ error: '请先设置中继服务地址' }); return; }
          try {
            await ensureCred();
            await save();
            connect();
          } catch (ex) {
            S.enabled = false;
            await save();
            sendResponse({ error: '注册失败: ' + (ex.message || ex) });
            broadcastState();
            return;
          }
        } else {
          disconnect();
        }
        await save();
        broadcastState();
        sendResponse({ ok: true });
        break;
      }
      case 'resetCred':
        S.cred = null;
        disconnect();
        if (S.enabled) {
          try { await ensureCred(); connect(); } catch (_) {}
        }
        await save();
        broadcastState();
        sendResponse({ ok: true });
        break;
      default:
        sendResponse({});
    }
  })();
  return true; // 异步响应
});

function disconnect() {
  clearTimeout(S.reconnectTimer);
  stopPing();
  if (S.ws) { try { S.ws.close(); } catch (_) {} }
  S.ws = null;
  S.connected = false;
  S.peerOnline = false;
  detachAll();
  broadcastState();
}

// 开机恢复状态
load().then(() => { if (S.enabled) connect(); });
