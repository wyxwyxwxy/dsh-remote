/**
 * DSH Remote 三端共享协议
 * 本文件被 Cloudflare Worker、控制网页、浏览器扩展共同引用。
 * 使用纯 TypeScript 类型 + 少量运行时常量，不引入任何运行时依赖。
 */

export const PROTOCOL_VERSION = 1;

/** 角色：agent=被控端浏览器扩展，controller=控制端网页，server=中继 */
export type Role = 'agent' | 'controller' | 'server';

/** 消息信封 */
export interface Envelope<T = any> {
  v: number;
  /** 消息唯一 id，请求与响应按此配对 */
  id: string;
  type: 'hello' | 'cmd' | 'result' | 'event' | 'ping' | 'pong' | 'error';
  role: Role;
  payload: T;
  ts: number;
}

/** 登录握手 payload */
export interface HelloPayload {
  room: string;
  role: Exclude<Role, 'server'>;
  /** agent 用 agentKey；controller 用 controllerToken */
  credential: string;
}

/* ---------------- 远控命令 ---------------- */

export interface TabInfo {
  id: number;
  title: string;
  url: string;
  active: boolean;
  favIconUrl?: string;
}

export type CommandPayload =
  | { method: 'tabs.list' }
  | { method: 'tabs.activate'; params: { tabId: number } }
  | { method: 'tabs.close'; params: { tabId: number } }
  | { method: 'tabs.create'; params: { url?: string } }
  | { method: 'nav.goto'; params: { url: string; tabId?: number } }
  | { method: 'page.snapshot'; params: { tabId?: number } }
  | { method: 'page.screenshot'; params: { tabId?: number; quality?: number } }
  | { method: 'input.click'; params: { x: number; y: number; tabId?: number } }
  | { method: 'input.dblclick'; params: { x: number; y: number; tabId?: number } }
  | { method: 'input.type'; params: { text: string; tabId?: number } }
  | { method: 'input.key'; params: { key: string; code?: string; windowsVirtualKeyCode?: number; modifiers?: number; tabId?: number } }
  | { method: 'input.scroll'; params: { x: number; y: number; deltaX: number; deltaY: number; tabId?: number } }
  | { method: 'runtime.eval'; params: { expression: string; tabId?: number } }
  | { method: 'dom.query'; params: { selector: string; tabId?: number } }
  | { method: 'history.list'; params: { limit?: number; query?: string } };

export type CommandMethod = CommandPayload['method'];

/** 命令结果 payload */
export interface ResultPayload {
  /** 对应的 cmd id */
  replyTo: string;
  ok: boolean;
  data?: any;
  error?: string;
}

/** agent 主动事件 payload */
export type EventPayload =
  | { event: 'status'; data: { online: boolean; tabs?: TabInfo[]; at: number } }
  | { event: 'tabs_changed'; data: { tabs: TabInfo[] } }
  | { event: 'screenshot'; data: { image: string; tabId?: number } };

/* ---------------- HTTP API ---------------- */

export interface RoomRegisterReq {
  username: string;
  salt: string;
  passwordHash: string;
  agentKey: string;
}

export interface RoomRegisterRes {
  ok: boolean;
  username?: string;
  error?: string;
}

export interface LoginReq {
  username: string;
  passwordHash: string;
}

export interface LoginRes {
  ok: boolean;
  token?: string;
  expiresAt?: number;
  error?: string;
}

/** 房间状态（控制端拉取） */
export interface RoomStatusRes {
  ok: boolean;
  username: string;
  agentOnline: boolean;
  tabs?: TabInfo[];
  error?: string;
}

/** 工具函数：生成消息 id */
export function newId(): string {
  return typeof crypto !== 'undefined' && 'randomUUID' in crypto
    ? crypto.randomUUID()
    : Math.random().toString(36).slice(2) + Date.now().toString(36);
}

/** 构造信封 */
export function envelope(type: Envelope['type'], role: Role, payload: any, id?: string): Envelope {
  return { v: PROTOCOL_VERSION, id: id ?? newId(), type, role, payload, ts: Date.now() };
}
