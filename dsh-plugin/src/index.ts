/**
 * DSH Remote 宿主插件（cordis 插件）
 *
 * 只用具名导出，不要 export default —— loader 会把默认导出折叠成插件本体，
 * 导致 inject 等元数据被静默丢弃。
 *
 * 作用：
 *  - 在 DSH profile 内保存中继地址、当前房间凭证等状态
 *  - 通过 HTTP 调用 Cloudflare Worker API，列出/校验房间状态
 *  - 把远控能力注册为模型工具，让 Agent 在会话里也能发起远控相关操作
 */
import type { Context } from '@deepseek-ai/cordis';

export const name = 'dsh-remote';

export interface PluginConfig {
  /** Cloudflare Worker 根地址，例如 https://dsh-remote-relay.xxx.workers.dev */
  serverUrl: string;
  /** 是否定时轮询房间在线状态 */
  autoReconnect: boolean;
}

interface RoomState {
  online: boolean;
}

/**
 * 插件主体。
 * 依赖 'tools' 服务（DSH 标准），通过 inject 声明，框架会在服务就绪后再执行 apply。
 */
export function apply(ctx: Context, config: PluginConfig) {
  const logger = (ctx as any).logger ?? console;
  const rooms = new Map<string, RoomState>();

  const base = () => (config.serverUrl || '').replace(/\/+$/, '');

  async function api(path: string, init?: RequestInit): Promise<any> {
    if (!base()) throw new Error('请先在插件配置中填写 serverUrl');
    const res = await fetch(base() + path, {
      ...init,
      headers: { 'Content-Type': 'application/json', ...(init?.headers || {}) },
    });
    return res.json();
  }

  /** 查询房间在线状态 */
  async function status(username: string) {
    const data = await api(`/api/status?username=${encodeURIComponent(username)}`);
    rooms.set(username, { online: !!data.agentOnline });
    return data;
  }

  // ---- 注册模型工具（若 tools 服务可用）----
  const tools = (ctx as any).tools;
  if (tools && typeof tools.register === 'function') {
    // 工具 1：检查远端是否在线
    tools.register({
      name: 'dsh_remote_status',
      description: '查询某个 DSH Remote 房间的被控端是否在线。username 形如 dsh-xxxxxxxx。',
      parameters: {
        username: { type: 'string', required: true },
      },
      output: {
        schema: { type: 'string' },
        render: (_args: any, value: any) => [{ type: 'text', text: String(value) }],
      },
      async execute(args: { username: string }) {
        try {
          const data = await status(args.username);
          return data.agentOnline ? `房间 ${args.username} 的被控端在线` : `房间 ${args.username} 的被控端离线`;
        } catch (e: any) {
          return `查询失败: ${e.message || e}`;
        }
      },
    });

    // 工具 2：列出已知房间
    tools.register({
      name: 'dsh_remote_rooms',
      description: '列出本插件实例本轮运行中已经查询过的 DSH Remote 房间及其在线状态。',
      parameters: {},
      output: {
        schema: { type: 'string' },
        render: (_args: any, value: any) => [{ type: 'text', text: String(value) }],
      },
      async execute() {
        if (rooms.size === 0) return '暂无查询过的房间。';
        return Array.from(rooms.entries())
          .map(([u, s]) => `${u}: ${s.online ? '在线' : '离线'}`)
          .join('\n');
      },
    });

    logger.info?.('[dsh-remote] 已注册远控工具: dsh_remote_status, dsh_remote_rooms');
  } else {
    logger.warn?.('[dsh-remote] 未检测到 tools 服务，仅加载状态管理能力');
  }

  // ---- 会话事件：新会话时打印提示 ----
  ctx.on('session/created', () => {
    logger.info?.('[dsh-remote] DSH 会话已创建，远控插件就绪');
  });

  // ---- 定时轮询（可选）----
  let timer: any = null;
  if (config.autoReconnect) {
    timer = setInterval(() => {
      for (const username of rooms.keys()) {
        status(username).catch(() => {});
      }
    }, 60000);
  }

  // ctx.effect 注册的清理函数会在插件卸载时自动执行
  ctx.effect(() => {
    return () => {
      if (timer) clearInterval(timer);
      rooms.clear();
      logger.info?.('[dsh-remote] 插件已卸载，资源已清理');
    };
  });
}

/** 配置 Schema（Schemastery 风格，供 loader 做校验与默认值） */
export const Config = {
  serverUrl: { type: 'string', default: '' },
  autoReconnect: { type: 'boolean', default: true },
};
