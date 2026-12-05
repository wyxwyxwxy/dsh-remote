/**
 * Cloudflare Worker 入口
 * - 托管控制端静态网页（ASSETS）
 * - HTTP API：房间注册 / 登录 / 健康检查（转发到对应房间的 Durable Object）
 * - WebSocket 升级：转发到对应房间的 Durable Object
 */
import type { RoomRegisterRes, LoginRes } from '../../shared/protocol';

export interface Env {
  RELAY: DurableObjectNamespace;
  ASSETS: Fetcher;
  JWT_SECRET: string;
}

const CORS: Record<string, string> = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Methods': 'GET,POST,OPTIONS',
  'Access-Control-Allow-Headers': 'Content-Type',
};

function json(data: unknown, status = 200): Response {
  return new Response(JSON.stringify(data), {
    status,
    headers: { 'Content-Type': 'application/json; charset=utf-8', ...CORS },
  });
}

/** 从请求中解析 username：优先 query，其次 JSON body */
async function extractUsername(request: Request): Promise<string | null> {
  const url = new URL(request.url);
  const fromQuery = url.searchParams.get('username') || url.searchParams.get('room');
  if (fromQuery) return fromQuery;
  if (request.method === 'POST') {
    try {
      const body = (await request.clone().json()) as Record<string, any>;
      return typeof body.username === 'string' ? body.username : null;
    } catch {
      return null;
    }
  }
  return null;
}

export default {
  async fetch(request: Request, env: Env, ctx: ExecutionContext): Promise<Response> {
    const url = new URL(request.url);
    const path = url.pathname;

    // 预检
    if (request.method === 'OPTIONS') {
      return new Response(null, { status: 204, headers: CORS });
    }

    // 健康检查（不触发 DO，方便监控）
    if (path === '/api/health') {
      return json({ ok: true, service: 'dsh-remote-relay', ts: Date.now() });
    }

    // 需要路由到房间 DO 的请求
    const isRoomApi =
      path === '/api/room/register' ||
      path === '/api/login' ||
      path === '/api/status' ||
      path === '/ws';

    if (isRoomApi) {
      const username = await extractUsername(request);
      if (!username) {
        return json({ ok: false, error: '缺少 username' } as RoomRegisterRes | LoginRes, 400);
      }
      // 用户名做基本校验，避免异常字符
      if (!/^[A-Za-z0-9_-]{3,64}$/.test(username)) {
        return json({ ok: false, error: 'username 格式不合法' }, 400);
      }
      const id = env.RELAY.idFromName(`room:${username}`);
      const stub = env.RELAY.get(id);
      // 把 username 附加到 query，确保 DO 在 body/query 两种来源下都能拿到房间名
      // （register/login 把 username 放在 body，status/ws 放在 query）
      const forwardUrl = new URL(request.url);
      forwardUrl.searchParams.set('username', username);
      const forwardReq = new Request(forwardUrl.toString(), request);
      return stub.fetch(forwardReq);
    }

    // 其余交给静态资源（控制端网页）
    try {
      return await env.ASSETS.fetch(request);
    } catch {
      return new Response('Not Found', { status: 404 });
    }
  },
} satisfies ExportedHandler<Env>;

export { RelayRoom } from './relay';
