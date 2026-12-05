/* DSH Remote 侧边栏 UI 逻辑：仅负责展示与发消息，实际连接/执行都在 background */
(function () {
  'use strict';
  const $ = (id) => document.getElementById(id);

  function toast(msg) {
    const el = $('toast');
    el.textContent = msg;
    el.classList.remove('hidden');
    setTimeout(() => el.classList.add('hidden'), 2000);
  }

  // 初始化：拉取状态与配置
  async function init() {
    const st = await chrome.runtime.sendMessage({ action: 'getState' });
    if (st.serverUrl) $('server-url').value = st.serverUrl;
    $('toggle').checked = !!st.enabled;
    renderStatus(st);
    renderCred(st);
  }

  function renderStatus(st) {
    const ws = $('ws-state');
    ws.textContent = st.connected ? '已连接' : '未连接';
    ws.className = 'badge ' + (st.connected ? 'on' : 'off');
    const peer = $('peer-state');
    peer.textContent = st.peerOnline ? '在线' : '离线';
    peer.className = 'badge ' + (st.peerOnline ? 'on' : 'off');
  }
  function renderCred(st) {
    if (st.cred && st.cred.username) {
      $('cred-card').classList.remove('hidden');
      $('cred-user').textContent = st.cred.username;
      $('cred-pass').textContent = st.cred.password;
    } else {
      $('cred-card').classList.add('hidden');
    }
  }

  // 监听后台状态推送
  chrome.runtime.onMessage.addListener((msg) => {
    if (msg && msg.action === 'stateChanged') {
      renderStatus(msg.state);
      renderCred(msg.state);
      $('toggle').checked = !!msg.state.enabled;
    }
  });

  $('btn-save-server').onclick = async () => {
    let url = $('server-url').value.trim().replace(/\/+$/, '');
    if (url && !/^https?:\/\//.test(url)) url = 'https://' + url;
    await chrome.runtime.sendMessage({ action: 'setServerUrl', url });
    toast('中继地址已保存');
  };

  $('toggle').onchange = async (e) => {
    const on = e.target.checked;
    const res = await chrome.runtime.sendMessage({ action: 'setEnabled', enabled: on });
    if (res && res.error) {
      e.target.checked = !on;
      toast(res.error);
    } else {
      toast(on ? '远控已开启' : '远控已关闭');
    }
  };

  document.querySelectorAll('.copy-btn').forEach((btn) => {
    btn.onclick = async () => {
      const id = btn.getAttribute('data-copy');
      const text = $(id).textContent;
      try { await navigator.clipboard.writeText(text); toast('已复制'); }
      catch (_) { toast('复制失败，请手动选择'); }
    };
  });

  $('btn-open-web').onclick = async () => {
    const st = await chrome.runtime.sendMessage({ action: 'getState' });
    const base = (st.serverUrl || '').replace(/\/+$/, '');
    if (base) chrome.tabs.create({ url: base + '/' });
    else toast('请先设置中继地址');
  };

  $('btn-reset').onclick = async () => {
    if (!confirm('重置后将生成新的用户名密码，旧的将失效。确定重置？')) return;
    await chrome.runtime.sendMessage({ action: 'resetCred' });
    toast('凭证已重置');
  };

  init();
})();
