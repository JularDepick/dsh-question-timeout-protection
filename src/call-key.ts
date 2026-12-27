/*
 * 调用状态复合键
 *
 * 宿主不保证 callId 在进程内全局唯一: 不同会话或后续轮次都可能复用同一 callId。
 * 同步状态、草稿与 PTC 预算都必须按 (sessionId, callId) 隔离, 不能只用 callId。
 * 作者: JularDepick
 */

/** 生成状态表使用的复合键 */
export function callStateKey(sessionId: string, callId: string): string {
  return JSON.stringify([sessionId, callId])
}

/** 诊断端点把复合键还原成可读字段; 解析失败返回 undefined */
export function splitCallStateKey(key: string): { sessionId: string; callId: string } | undefined {
  try {
    const value: unknown = JSON.parse(key)
    if (
      Array.isArray(value)
      && value.length === 2
      && typeof value[0] === 'string'
      && typeof value[1] === 'string'
    ) {
      return { sessionId: value[0], callId: value[1] }
    }
  } catch {
    /* 非本模块生成的键不还原 */
  }
  return undefined
}
