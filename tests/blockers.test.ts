import test from 'node:test'
import assert from 'node:assert/strict'
import { createServer } from 'node:http'
import { createAskUserQuestionTool } from '../src/question/tool'
import {
  installRunBudgetTracking,
  registerRunBudget,
  runBudgetRemaining,
  clearRunBudget,
  resetRunBudgets,
} from '../src/ptc/budget'
import {
  registerQuestionSyncRoute,
  registerCallDeadline,
  reportDraft,
  awaitDraft,
  clearDraft,
  clearCallDeadline,
  clearInfiniteWait,
  isInfiniteWait,
  markCallSettled,
} from '../src/sync/server'
import { SYNC_PATH } from '../src/constants'

async function startSync() {
  const routes = new Map<string, (req: any, res: any) => void>()
  let port = 0
  const off = registerQuestionSyncRoute({
    register(route: any) {
      routes.set(route.path, route.handler)
      return () => {}
    },
    getOrigin: () => 'http://127.0.0.1:' + String(port),
  })
  const server = createServer((req, res) => {
    const handler = routes.get(req.url ?? '')
    if (handler === undefined) { res.writeHead(404); res.end(); return }
    handler(req, res)
  })
  await new Promise<void>((resolve, reject) => {
    server.once('error', reject)
    server.listen(0, '127.0.0.1', () => resolve())
  })
  const address = server.address()
  if (address === null || typeof address === 'string') throw new Error('no test port')
  port = address.port
  const base = 'http://127.0.0.1:' + String(port)
  const tokenResponse = await fetch(base + SYNC_PATH + '-token')
  const token = (await tokenResponse.json() as { token: string }).token
  const post = async (body: unknown) => {
    const response = await fetch(base + SYNC_PATH, {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-qtp-token': token },
      body: JSON.stringify(body),
    })
    return { status: response.status, json: await response.json() as any }
  }
  return {
    post,
    close: async () => {
      off()
      await new Promise<void>((resolve) => server.close(() => resolve()))
    },
  }
}

test('状态通道按 sessionId+callId 隔离并清除新调用的 settled 残留', async () => {
  const sync = await startSync()
  try {
    const now = Date.now()
    registerCallDeadline('s-a', 'call-0', now + 60_000)
    registerCallDeadline('s-b', 'call-0', now + 60_000)
    assert.deepEqual((await sync.post({ sessionId: 's-a', callId: 'call-0', infinite: true })).json, { ok: true })
    assert.equal(isInfiniteWait('s-a', 'call-0'), true)
    assert.equal(isInfiniteWait('s-b', 'call-0'), false)
    const missing = await sync.post({ callId: 'call-0', infinite: true })
    assert.equal(missing.status, 400)
    assert.equal(missing.json.reason, 'bad-session-id')
    markCallSettled('s-a', 'call-0')
    assert.equal((await sync.post({ sessionId: 's-a', callId: 'call-0', infinite: true })).json.reason, 'expired')
    registerCallDeadline('s-a', 'call-0', Date.now() + 60_000)
    assert.equal(isInfiniteWait('s-a', 'call-0'), false)
    assert.deepEqual((await sync.post({ sessionId: 's-a', callId: 'call-0', infinite: true })).json, { ok: true })
    assert.equal(isInfiniteWait('s-b', 'call-0'), false)
    registerCallDeadline('s-c', 'call-1', Date.now() + 60_000)
    registerCallDeadline('s-d', 'call-1', Date.now() + 60_000)
    assert.equal(reportDraft('s-c', 'call-1', [{ index: 0, selected: ['A'] }]), true)
    assert.equal(reportDraft('s-d', 'call-1', [{ index: 0, selected: ['B'] }]), true)
    assert.deepEqual(await awaitDraft('s-d', 'call-1', 1100), [{ index: 0, selected: ['B'] }])
    assert.deepEqual(await awaitDraft('s-c', 'call-1', 1100), [{ index: 0, selected: ['A'] }])
    assert.equal(reportDraft('s-e', 'call-1', [{ index: 0, selected: ['C'] }]), false)
  } finally {
    for (const [s, c] of [['s-a', 'call-0'], ['s-b', 'call-0'], ['s-c', 'call-1'], ['s-d', 'call-1']]) {
      clearCallDeadline(s, c); clearDraft(s, c); clearInfiniteWait(s, c)
    }
    await sync.close()
  }
})

test('PTC 预算按 maxMs 截断显式 timeoutMs、缺省值与动态配置并按会话隔离', async () => {
  resetRunBudgets()
  const listeners = new Map<string, (...args: any[]) => any>()
  const ctx = { on(name: string, listener: (...args: any[]) => any) { listeners.set(name, listener); return () => {} } }
  let maxMs = 5000
  const cleanup = installRunBudgetTracking(ctx, () => 120000, () => maxMs)
  const execute = listeners.get('tools/execute')!
  try {
    await execute({ name: 'run_code', callId: 'run-1', rootCallId: 'run-1', arguments: { timeoutMs: 999999 }, agent: { session: { id: 's-1' } } }, async () => 'ok')
    const first = runBudgetRemaining('s-1', 'run-1')!
    assert.ok(first <= 5000 && first > 4000, String(first))
    assert.equal(runBudgetRemaining('s-2', 'run-1'), undefined)
    maxMs = 3000
    await execute({ name: 'run_code', callId: 'run-1', rootCallId: 'run-1', arguments: { timeoutMs: 999999 }, agent: { session: { id: 's-2' } } }, async () => 'ok')
    const smaller = runBudgetRemaining('s-2', 'run-1')!
    assert.ok(smaller <= 3000 && smaller > 2000, String(smaller))
    await execute({ name: 'run_code', callId: 'run-2', rootCallId: 'run-2', arguments: {}, agent: { session: { id: 's-1' } } }, async () => 'ok')
    const fallback = runBudgetRemaining('s-1', 'run-2')!
    assert.ok(fallback <= 3000 && fallback > 2000, String(fallback))
    maxMs = 5000
    const event = listeners.get('session/event')!
    event({ id: 's-3' }, { type: 'tool/call', time: Date.now(), data: { callId: 'run-3', name: 'run_code', arguments: JSON.stringify({ timeoutMs: 999999 }) } })
    const fromEvent = runBudgetRemaining('s-3', 'run-3')!
    assert.ok(fromEvent <= 5000 && fromEvent > 4000, String(fromEvent))
    assert.equal(runBudgetRemaining('s-1', 'run-3'), undefined)
  } finally {
    cleanup()
    resetRunBudgets()
  }
})

test('PTC 内无限等待仍在外层预算前结算并带回草稿', { timeout: 20000 }, async () => {
  const sync = await startSync()
  resetRunBudgets()
  const sessionId = 's-ptc'
  const rootCallId = 'root-run'
  const callId = 'ask-1'
  const outerBudgetMs = 12000
  try {
    registerRunBudget(sessionId, rootCallId, Date.now() + outerBudgetMs)
    let markStarted: (() => void) | undefined
    const started = new Promise<void>((resolve) => { markStarted = resolve })
    const ctx = {
      userQuestions: {
        askTimed(request: any, _callId: string, _timeoutMs: number) {
          markStarted?.()
          return new Promise((_resolve, reject) => {
            request.signal.addEventListener('abort', () => reject(new Error('aborted')), { once: true })
          })
        },
        ask: async () => ({ answers: [] }),
      },
    }
    const config = {
      fallback: 'both', warningSeconds: 5, timeoutSeconds: 120, cardEnhancements: true,
      infiniteWait: true, draftFallback: true, lateAnswer: 'allow',
    }
    const tool = createAskUserQuestionTool(ctx as any, config as any)
    const controller = new AbortController()
    const exec = { callId, rootCallId, agent: { session: { id: sessionId } }, signal: controller.signal }
    const resultPromise = tool.execute({
      questions: [{ id: 'q1', question: 'Q?', options: [{ label: 'A' }] }],
      timeout: 120,
    } as any, exec as any)
    await started
    const draftReply = await sync.post({ sessionId, callId, answers: [{ index: 0, selected: ['A'] }] })
    assert.equal(draftReply.json.ok, true)
    const infiniteReply = await sync.post({ sessionId, callId, infinite: true })
    assert.equal(infiniteReply.json.ok, true)
    const before = Date.now()
    const result: any = await resultPromise
    const elapsed = Date.now() - before
    assert.equal(result.pending, true)
    assert.deepEqual(result.draft, [{ id: 'q1', selected: ['A'] }])
    assert.ok(elapsed < outerBudgetMs, 'elapsed=' + String(elapsed))
    assert.equal(isInfiniteWait(sessionId, callId), false)
  } finally {
    clearRunBudget(sessionId, rootCallId)
    resetRunBudgets()
    await sync.close()
  }
})