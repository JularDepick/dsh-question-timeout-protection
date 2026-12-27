/* 客户端复合键隔离与 bad-session-id 回执烟测 (最小 DOM 桩) */
import assert from "node:assert/strict";
import { installDomStub, makeProjectionFaces, makeCard, makeRow } from "./client-dom-stub.mjs";

const OPTIONS = {
  warningSeconds: 10,
  cardEnhancements: true,
  infiniteWait: false,
  draftFallback: true,
  lateAnswer: "allow",
};

function setup(fetchImpl) {
  const stub = installDomStub();
  stub.doc.documentElement.lang = "zh-CN";
  const requests = [];
  globalThis.fetch = async (url, init) => {
    requests.push({ url, init });
    return fetchImpl === undefined
      ? { ok: true, status: 200, json: async () => ({ ok: true, token: "tok" }) }
      : fetchImpl(url, init);
  };
  const collapsed = [];
  const panelState = {
    collapse: (sessionId, callId, mode) => collapsed.push({ sessionId, callId, mode }),
    release: () => {},
  };
  const snapshots = new Map();
  const ctx = { sessions: makeProjectionFaces(snapshots), configForms: { get: () => undefined }, slots: { inject: () => () => {} } };
  stub.plugin.apply(ctx, OPTIONS);
  return { stub, requests, collapsed, snapshots };
}

async function twoSessionsReusingCall0IsolateHandledDraftsAndCollapse() {
  const env = setup();
  const { doc } = env.stub;
  const containerA = doc.createElement("div");
  containerA.setAttribute("data-conversation-session", "sess-A");
  const containerB = doc.createElement("div");
  containerB.setAttribute("data-conversation-session", "sess-B");
  doc.body.appendChild(containerA);
  doc.body.appendChild(containerB);
  const cardA = makeCard(doc, "sess-A", "call-0", "12 秒后超时");
  const cardB = makeCard(doc, "sess-B", "call-0", "12 秒后超时");
  for (const card of [cardA, cardB]) {
    const group = doc.createElement("div");
    group.setAttribute("role", "radiogroup");
    card.appendChild(group);
  }
  containerA.appendChild(cardA);
  containerB.appendChild(cardB);
  const progress = doc.createElement("div");
  progress.className = "_progress";
  progress.textContent = "1 / 1";
  cardA.appendChild(progress);
  const progressB = doc.createElement("div");
  progressB.className = "_progress";
  progressB.textContent = "1 / 1";
  cardB.appendChild(progressB);
  const fieldA = containerA.querySelector("[data-question-key] textarea");
  const fieldB = containerB.querySelector("[data-question-key] textarea");
  fieldA.value = "来自 A 的回答";
  fieldB.value = "来自 B 的回答";
  containerA.appendChild(makeRow(doc, "call-0"));
  containerB.appendChild(makeRow(doc, "call-0"));
  env.snapshots.set("sess-A", { active: [{ callId: "call-0", state: "open", questions: [{ id: "q1" }] }] });
  env.snapshots.set("sess-B", { active: [{ callId: "call-0", state: "open", questions: [{ id: "q1" }] }] });
  env.stub.runScan();
  await new Promise((r) => setTimeout(r, 10));
  const draftBodies = env.requests.filter((r) => String(r.url).includes("/state") && r.init && r.init.body).map((r) => JSON.parse(r.init.body));
  assert.ok(draftBodies.some((b) => b.sessionId === "sess-A" && b.callId === "call-0"), "A 会话草稿上报缺失");
  assert.ok(draftBodies.some((b) => b.sessionId === "sess-B" && b.callId === "call-0"), "B 会话草稿上报缺失");
  assert.ok(draftBodies.some((b) => b.sessionId === "sess-A" && b.answers[0].custom === "来自 A 的回答"), "A 会话草稿串线");
  assert.ok(draftBodies.some((b) => b.sessionId === "sess-B" && b.answers[0].custom === "来自 B 的回答"), "B 会话草稿串线");
  const inputEvent = new Event("input");
  Object.defineProperty(inputEvent, "target", { value: fieldA });
  Object.defineProperty(inputEvent, "isTrusted", { value: true });
  document.dispatchEvent(inputEvent);
  const customState = JSON.parse(env.stub.storage.getItem("dqtp-custom-choice.v1") ?? "{}");
  const inputEventB = new Event("input");
  Object.defineProperty(inputEventB, "target", { value: fieldB });
  Object.defineProperty(inputEventB, "isTrusted", { value: true });
  document.dispatchEvent(inputEventB);
  const finalCustomState = JSON.parse(env.stub.storage.getItem("dqtp-custom-choice.v1") ?? "{}");
  assert.ok(Object.values(customState).some((entry) => entry.session === "sess-A" && entry.text["0"] === "来自 A 的回答"), "A 会话自定义状态未隔离落盘");
  assert.ok(Object.values(finalCustomState).some((entry) => entry.session === "sess-B" && entry.text["0"] === "来自 B 的回答"), "B 会话自定义状态未隔离落盘");
  /* 仅让 B 会话进入 continued, 两会话同 callId 不应被 handled 早退 */
  env.snapshots.set("sess-A", { active: [{ callId: "call-0", state: "open", questions: [{ id: "q1" }] }] });
  env.snapshots.set("sess-B", { active: [] });
  env.stub.runScan();
  env.snapshots.set("sess-B", { active: [{ callId: "call-0", state: "continued", questions: [{ id: "q1" }] }] });
  env.stub.runScan();
  assert.deepEqual(env.collapsed, [], "空草稿超时不需要 collapse");
  env.stub.dispose();
  env.stub.restore();
  delete globalThis.fetch;
}

async function badSessionIdDraftReplyHandsBackWithoutChannelFailure() {
  const warnings = [];
  const origWarn = console.warn;
  console.warn = (...args) => warnings.push(args.join(" "));
  const env = setup(async (url) => {
    if (String(url).endsWith("-token")) return { ok: true, status: 200, json: async () => ({ token: "tok" }) };
    return { ok: false, status: 400, json: async () => ({ ok: false, reason: "bad-session-id" }) };
  });
  const { doc } = env.stub;
  const container = doc.createElement("div");
  container.setAttribute("data-conversation-session", "sess-A");
  doc.body.appendChild(container);
  container.appendChild(makeCard(doc, "sess-A", "call-0", "12 秒后超时"));
  env.snapshots.set("sess-A", { active: [{ callId: "call-0", state: "open", questions: [{ id: "q1" }] }] });
  env.stub.runScan();
  await new Promise((r) => setTimeout(r, 20));
  console.warn = origWarn;
  assert.ok(warnings.some((w) => w.includes("调用或会话标识不符合通道格式")), "bad-session-id 未按标识问题告警");
  assert.ok(!warnings.some((w) => w.includes("草稿快照上报连续失败")), "bad-session-id 不应计入通道失败");
  env.stub.dispose();
  env.stub.restore();
  delete globalThis.fetch;
}
await twoSessionsReusingCall0IsolateHandledDraftsAndCollapse();
await badSessionIdDraftReplyHandsBackWithoutChannelFailure();
console.log("client smoke tests: 2/2 pass");

/* 最小 DOM 桩中的常驻扫描定时器无法被宿主 effect 卸载, 断言完成后直接结束进程 */
process.exit(0);
