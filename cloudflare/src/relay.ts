/**
 * RelayRoom —— 每个房间一个 Durable Object 实例
 * 职责：
 *  1. 持久化房间凭证（用户名/密码哈希/agentKey）
 *  2. 登录校验并签发短期 controller token（HMAC-SHA256）
 *  3. 管理 agent / controller 两条 WebSocket，用 Hibernation API 中转命令
 */
import { DurableObject } from 'cloudflare:workers';
import { envelope, type Envelope, type HelloPayload, type ResultPayload } from '../../shared/protocol';
import type { Env } from './index';

interface RoomCred {
  username: string;
  passwordHash: string;
  agentKey: string;
  createdAt: number;
}

interface ConnState {
  role: 'agent' | 'controller';
  room: string;
  authed: boolean;
}

const DEV_SECRET = 'dsh-remote-dev-secret-change-me';
const TOKEN_TTL_MS = 12 * 60 * 60 * 1000; // 12 小时

function enc(s: string): Uint8Array {
  return new TextEncoder().encode(s);
}
function toHex(bytes: Uint8Array): string {
  return Array.from(bytes).map((b) => b.toString(16).padStart(2, '0')).join('');
}
function fromHex(hex: string): Uint8Array {
  const out = new Uint8Array(hex.length / 2);
  for (let i = 0; i < out.length; i++) out[i] = parseInt(hex.slice(i * 2, i * 2 + 2), 16);
  return out;
}
/** constant-time 字符串比较 */
function safeEqual(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}

export class RelayRoom extends DurableObject<Env> {
  private get secret(): string {
    return this.env.JWT_SECRET || DEV_SECRET;
  }

  private async hmacKey(): Promise<CryptoKey> {
    return crypto.subtle.importKey('raw', enc(this.secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign', 'verify']);
  }

  /** 签发 controller token：base64url(payload).base64url(sig) */
  private async signToken(room: string): Promise<{ token: string; exp: number }> {
    const exp = Date.now() + TOKEN_TTL_MS;
    const payload = JSON.stringify({ room, role: 'controller', exp });
    const b64 = btoa(payload).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
    const sig = new Uint8Array(await crypto.subtle.sign('HMAC', await this.hmacKey(), enc(b64)));
    const s64 = btoa(String.fromCharCode(...sig)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
    return { token: `${b64}.${s64}`, exp };
  }

  private async verifyToken(token: string, room: string): Promise<boolean> {
    try {
      const [b64, s64] = token.split('.');
      if (!b64 || !s64) return false;
      const sigBytes = new Uint8Array(
        atob(s64.replace(/-/g, '+').replace(/_/g, '/'))
          .split('')
          .map((c) => c.charCodeAt(0)),
      );
      const ok = await crypto.subtle.verify('HMAC', await this.hmacKey(), sigBytes, enc(b64));
      if (!ok) return false;
      const payload = JSON.parse(atob(b64.replace(/-/g, '+').replace(/_/g, '/'))) as {
        room: string;
        role: string;
        exp: number;
      };
      return payload.room === room && payload.role === 'controller' && payload.exp > Date.now();
    } catch {
      return false;
    }
  }

  private async getCred(): Promise<RoomCred | undefined> {
    return this.ctx.storage.get<RoomCred>('cred');
  }

  /** 生成随机 key（32 字节 hex） */
  private randomKey(): string {
    return toHex(crypto.getRandomValues(new Uint8Array(32)));
  }

  override async fetch(request: Request): Promise<Response> {
    const url = new URL(request.url);
    const path = url.pathname;
    const room = url.searchParams.get('username') || url.searchParams.get('room') || '';
    const cors = {
      'Access-Control-Allow-Origin': '*',
      'Content-Type': 'application/json; charset=utf-8',
    };
    const reply = (data: unknown, status = 200) =>
      new Response(JSON.stringify(data), { status, headers: cors });

    // ---- WebSocket 升级 ----
    if (path === '/ws') {
      const upgrade = request.headers.get('Upgrade');
      if (!upgrade || upgrade.toLowerCase() !== 'websocket') {
        return new Response('Expected Upgrade: websocket', { status: 426 });
      }
      const role = url.searchParams.get('role');
      if (role !== 'agent' && role !== 'controller') {
        return reply({ ok: false, error: 'role 非法' }, 400);
      }
      const pair = new WebSocketPair();
      const [client, server] = Object.values(pair);
      this.ctx.acceptWebSocket(server);
      const state: ConnState = { role, room, authed: false };
      server.serializeAttachment(state);
      return new Response(null, { status: 101, webSocket: client });
    }

    // ---- 注册房间 ----
    if (path === '/api/room/register' && request.method === 'POST') {
      const body = (await request.json()) as {
        username: string;
        passwordHash: string;
        agentKey?: string;
      };
      const existing = await this.getCred();
      // 已存在：需要正确的 agentKey 才能覆盖（防止抢注）
      if (existing && (!body.agentKey || !safeEqual(body.agentKey, existing.agentKey))) {
        return reply({ ok: false, error: '房间已存在，agentKey 不匹配' }, 403);
      }
      const cred: RoomCred = {
        username: body.username,
        passwordHash: body.passwordHash,
        agentKey: existing?.agentKey ?? body.agentKey ?? this.randomKey(),
        createdAt: existing?.createdAt ?? Date.now(),
      };
      await this.ctx.storage.put('cred', cred);
      // 返回 agentKey 给扩展保存（首次注册时生成）
      return reply({ ok: true, username: cred.username, agentKey: cred.agentKey });
    }

    // ---- 登录 ----
    if (path === '/api/login' && request.method === 'POST') {
      const body = (await request.json()) as { username: string; passwordHash: string };
      const cred = await this.getCred();
      if (!cred) return reply({ ok: false, error: '房间不存在' }, 404);
      if (!safeEqual(body.passwordHash, cred.passwordHash)) {
        return reply({ ok: false, error: '用户名或密码错误' }, 401);
      }
      const { token, exp } = await this.signToken(room);
      return reply({ ok: true, token, expiresAt: exp });
    }

    // ---- 查询房间状态 ----
    if (path === '/api/status' && request.method === 'GET') {
      const sockets = this.ctx.getWebSockets();
      const agentOnline = sockets.some((ws) => {
        const s = ws.deserializeAttachment() as ConnState | null;
        return s?.role === 'agent' && s.authed;
      });
      const cred = await this.getCred();
      const snapshot = await this.ctx.storage.get<Record<string, any>>('snapshot');
      return reply({ ok: true, username: room, agentOnline, hasCredential: !!cred, snapshot: snapshot || null });
    }

    return reply({ ok: false, error: 'unknown path' }, 404);
  }

  /** 向指定角色广播一条消息 */
  private broadcast(role: 'agent' | 'controller', msg: Envelope): void {
    const text = JSON.stringify(msg);
    for (const ws of this.ctx.getWebSockets()) {
      const s = ws.deserializeAttachment() as ConnState | null;
      if (s?.role === role && s.authed) {
        try {
          ws.send(text);
        } catch {
          /* 连接已关闭，忽略 */
        }
      }
    }
  }

  private sendTo(ws: WebSocket, msg: Envelope): void {
    try {
      ws.send(JSON.stringify(msg));
    } catch {
      /* ignore */
    }
  }

  /** 转发二进制帧（屏幕画面）：仅 agent → controller */
  private broadcastBinary(from: WebSocket, data: ArrayBuffer): void {
    const fromState = from.deserializeAttachment() as ConnState | null;
    if (!fromState?.authed || fromState.role !== 'agent') return;
    for (const ws of this.ctx.getWebSockets()) {
      const s = ws.deserializeAttachment() as ConnState | null;
      if (s?.role === 'controller' && s.authed) {
        try {
          ws.send(data);
        } catch {
          /* 连接已关闭 */
        }
      }
    }
  }

  override async webSocketMessage(ws: WebSocket, message: ArrayBuffer | string): Promise<void> {
    // 二进制帧：直接转发（视频流，高频，避免 JSON 解析开销）
    if (message instanceof ArrayBuffer) {
      this.broadcastBinary(ws, message);
      return;
    }

    let env: Envelope;
    try {
      env = JSON.parse(message) as Envelope;
    } catch {
      return;
    }

    const state = ws.deserializeAttachment() as ConnState;
    if (!state) return;

    // 认证阶段
    if (!state.authed) {
      if (env.type !== 'hello') {
        this.sendTo(ws, envelope('error', 'server', { error: '请先握手' }));
        return;
      }
      const payload = env.payload as HelloPayload;
      const cred = await this.getCred();
      if (!cred) {
        this.sendTo(ws, envelope('error', 'server', { error: '房间不存在' }));
        ws.close(1008, 'room not found');
        return;
      }
      let ok = false;
      if (state.role === 'agent') {
        ok = safeEqual(payload.credential, cred.agentKey);
      } else {
        ok = await this.verifyToken(payload.credential, state.room);
      }
      if (!ok) {
        this.sendTo(ws, envelope('error', 'server', { error: '凭证无效' }));
        ws.close(1008, 'unauthorized');
        return;
      }
      state.authed = true;
      ws.serializeAttachment(state);
      this.sendTo(ws, envelope('hello', 'server', { ok: true, role: state.role, room: state.room }));
      // 通知对端：有同伴上线了
      const peer = state.role === 'agent' ? 'controller' : 'agent';
      this.broadcast(peer, envelope('event', 'server', { event: 'peer_online', role: state.role }));
      return;
    }

    // 已认证：按角色中转
    if (env.type === 'ping') {
      this.sendTo(ws, envelope('pong', 'server', {}, env.id));
      return;
    }
    if (state.role === 'controller' && env.type === 'cmd') {
      // 控制端命令 → agent
      this.broadcast('agent', env);
      return;
    }
    if (state.role === 'agent' && (env.type === 'result' || env.type === 'event')) {
      // agent 结果/事件 → controller
      const p = env.payload as Record<string, any> | undefined;
      // 缓存 info/perf 快照，供 /api/status 查询
      if (p && (p.event === 'info' || p.event === 'perf' || p.event === 'screen')) {
        await this.ctx.storage.put('snapshot', { ...p, at: Date.now() });
      }
      this.broadcast('controller', env);
      return;
    }
    if (env.type === 'hello') {
      this.sendTo(ws, envelope('hello', 'server', { ok: true, role: state.role, room: state.room }));
    }
  }

  override webSocketClose(ws: WebSocket, code: number, reason: string, wasClean: boolean): void {
    const state = ws.deserializeAttachment() as ConnState | null;
    if (state?.authed) {
      const peer = state.role === 'agent' ? 'controller' : 'agent';
      this.broadcast(peer, envelope('event', 'server', { event: 'peer_offline', role: state.role }));
    }
    if (code >= 1000 && code < 5000 && ![1004, 1005, 1006, 1015].includes(code)) {
      ws.close(code, reason);
    } else {
      ws.close();
    }
  }
}
