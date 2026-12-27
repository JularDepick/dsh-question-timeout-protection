/* 最小 DOM 桩: 在 Node 里验证客户端复合键隔离与 bad-session-id 回执处理 */
import { createRequire } from "node:module";

const require = createRequire(import.meta.url);

class StubClassList {
  constructor(owner) { this.owner = owner; this.set = new Set(); }
  add(...names) { for (const n of names) this.set.add(n); this.owner._syncClass(); }
  remove(...names) { for (const n of names) this.set.delete(n); this.owner._syncClass(); }
  contains(n) { return this.set.has(n); }
  toggle(n, force) {
    const on = force === undefined ? !this.set.has(n) : Boolean(force);
    if (on) this.set.add(n); else this.set.delete(n);
    this.owner._syncClass();
    return on;
  }
  _value() { return [...this.set].join(" "); }
}

class StubElement {
  constructor(tag, doc) {
    this.tagName = tag.toUpperCase();
    this.ownerDocument = doc;
    this.parentElement = null;
    this.children = [];
    this.attributes = new Map();
    this.classList = new StubClassList(this);
    this.textContent = "";
    this.value = "";
    this.disabled = false;
    this.type = "";
    this.title = "";
    this.id = "";
    this.style = {};
    this.isConnected = false;
    this._class = "";
    this._listeners = new Map();
  }
  _syncClass() { this._class = this.classList._value(); this.attributes.set("class", this._class); }
  get className() { return this._class; }
  set className(value) { this._class = String(value); this.attributes.set("class", this._class); this.classList.set = new Set(this._class.split(/\s+/).filter(Boolean)); }
  set id(value) { this._id = String(value); this.attributes.set("id", this._id); }
  get id() { return this._id ?? ""; }
  setAttribute(name, value) { this.attributes.set(name, String(value)); if (name === "class") this.className = String(value); }
  getAttribute(name) { return this.attributes.has(name) ? this.attributes.get(name) : null; }
  hasAttribute(name) { return this.attributes.has(name); }
  removeAttribute(name) { this.attributes.delete(name); if (name === "class") this._class = ""; }
  appendChild(node) { node.remove(); node.parentElement = this; this.children.push(node); node._setConnected(this._connected); return node; }
  insertBefore(node, ref) {
    node.remove(); node.parentElement = this;
    const i = ref === null ? -1 : this.children.indexOf(ref);
    if (i < 0) this.children.push(node); else this.children.splice(i, 0, node);
    node._setConnected(this._connected);
    return node;
  }
  insertAdjacentElement(pos, node) {
    if (pos === "afterend" && this.parentElement !== null) return this.parentElement.insertBefore(node, this.nextElementSibling);
    if (pos === "beforebegin" && this.parentElement !== null) return this.parentElement.insertBefore(node, this);
    return this.appendChild(node);
  }
  remove() {
    if (this.parentElement === null) return;
    const i = this.parentElement.children.indexOf(this);
    if (i >= 0) this.parentElement.children.splice(i, 1);
    this.parentElement = null;
    this._setConnected(false);
  }
  _setConnected(flag) { this.isConnected = flag; for (const c of this.children) c._setConnected(flag); }
  get firstElementChild() { return this.children[0]; }
  get firstChild() { return this.children[0]; }
  get nextElementSibling() {
    if (this.parentElement === null) return null;
    const i = this.parentElement.children.indexOf(this);
    return this.parentElement.children[i + 1] ?? null;
  }
  get lastElementChild() { return this.children[this.children.length - 1]; }
  _matches(sel) {
    return splitSelectorList(sel).some((part) => matchSimple(this, part.trim()));
  }
  _descendants() {
    const out = [];
    const walk = (node) => { for (const c of node.children) { out.push(c); walk(c); } };
    walk(this);
    return out;
  }
  querySelectorAll(sel) {
    const parts = splitSelectorList(sel);
    return this._descendants().filter((el) => el._isConnectedTo(this) && parts.some((p) => matchSelector(el, p)));
  }
  querySelector(sel) { return this.querySelectorAll(sel)[0] ?? null; }
  closest(sel) {
    let cur = this;
    const parts = sel.trim().split(/\s+/);
    const last = parts[parts.length - 1];
    const list = splitSelectorList(last);
    while (cur !== null) { if (list.some((part) => cur._matches(part.trim()))) return cur; cur = cur.parentElement; }
    return null;
  }
  _isConnectedTo(root) {
    let cur = this;
    while (cur !== null) { if (cur === root) return true; cur = cur.parentElement; }
    return false;
  }
  addEventListener(type, fn) {
    const list = this._listeners.get(type) ?? [];
    list.push(fn);
    this._listeners.set(type, list);
  }
  removeEventListener(type, fn) {
    const list = this._listeners.get(type);
    if (list === undefined) return;
    const i = list.indexOf(fn);
    if (i >= 0) list.splice(i, 1);
  }
  dispatchEvent(event) { for (const fn of this._listeners.get(event.type) ?? []) fn(event); return true; }
  click() { for (const fn of this._listeners.get("click") ?? []) fn({ target: this }); }
  focus() {}
  getBoundingClientRect() { return { left: 0, top: 0, bottom: 0, width: 0, height: 0 }; }
}

function matchSelectorSimple(el, sel) {
  return splitSelectorList(sel).some((part) => el._matches(part.trim()));
}

function splitSelectorList(sel) {
  const out = [];
  let current = "";
  let bracket = 0;
  for (const ch of sel) {
    if (ch === "[") bracket += 1;
    else if (ch === "]") bracket -= 1;
    if (ch === "," && bracket === 0) { out.push(current); current = ""; }
    else current += ch;
  }
  out.push(current);
  return out.map((s) => s.trim());
}

function matchSimple(el, s) {
  if (s.startsWith(".")) return el.classList.contains(s.slice(1));
  if (s.startsWith("[")) {
    const m = /\[([^\]=*]+)(?:\*="([^"]*)"|="([^"]*)")?\]/.exec(s);
    if (m === null) return false;
    const expr = m[1];
    const attr = el.getAttribute(expr);
    if (m[2] !== undefined) return (attr ?? "").includes(m[2]);
    if (m[3] !== undefined) return attr === m[3];
    return el.hasAttribute(expr);
  }
  return el.tagName === s.toUpperCase();
}
function matchSelector(el, sel) {
  const parts = sel.trim().split(/\s+/);
  if (parts.length > 1) {
    if (!matchSimple(el, parts[parts.length - 1])) return false;
    let cur = el.parentElement;
    for (let i = parts.length - 2; i >= 0; i -= 1) {
      while (cur !== null && !cur._matches(parts[i])) cur = cur.parentElement;
      if (cur === null) return false;
      cur = cur.parentElement;
    }
    return true;
  }
  return el._matches(parts[0]);
}

class StubStorage {
  constructor() { this.map = new Map(); }
  get length() { return this.map.size; }
  key(i) { return [...this.map.keys()][i] ?? null; }
  getItem(k) { return this.map.has(k) ? this.map.get(k) : null; }
  setItem(k, v) { this.map.set(k, String(v)); }
  removeItem(k) { this.map.delete(k); }
  clear() { this.map.clear(); }
}

class StubDocument extends StubElement {
  constructor() {
    super("#document", null);
    this.head = new StubElement("head", this);
    this.body = new StubElement("body", this);
    this.documentElement = new StubElement("html", this);
    this.appendChild(this.documentElement);
    this.documentElement.appendChild(this.head);
    this.documentElement.appendChild(this.body);
    this._setConnected(true);
  }
  createElement(tag) { return new StubElement(tag, this); }
  getElementById(id) { return this.querySelectorAll("[id=\"" + id + "\"]")[0] ?? null; }
}

class StubMutationObserver {
  constructor(fn) { this.fn = fn; }
  observe() {}
  disconnect() {}
}

let cachedFactory;
function loadFactory() {
  if (cachedFactory !== undefined) return cachedFactory;
  const clientPath = require.resolve("../dist/client.js");
  const code = require("node:fs").readFileSync(clientPath, "utf8");
  const mod = { exports: {} };
  new Function("require", "module", "exports", code)(() => ({}), mod, mod.exports);
  if (typeof globalThis.__qtpFactory__ !== "function") throw new Error("factory capture failed");
  cachedFactory = globalThis.__qtpFactory__;
  return cachedFactory;
}

export function installDomStub() {
  const doc = new StubDocument();
  const storage = new StubStorage();
  const timers = [];
  let nextId = 1;
  const win = {
    innerWidth: 1000,
    innerHeight: 800,
    localStorage: storage,
    setTimeout: (fn, ms) => { const id = nextId++; timers.push({ fn, ms, kind: "timeout", id }); return id; },
    clearTimeout: (id) => { const i = timers.findIndex((t) => t.id === id && t.kind === "timeout"); if (i >= 0) timers.splice(i, 1); },
    setInterval: (fn, ms) => { const id = nextId++; timers.push({ fn, ms, kind: "interval", id }); return id; },
    clearInterval: (id) => { const i = timers.findIndex((t) => t.id === id && t.kind === "interval"); if (i >= 0) timers.splice(i, 1); },
    addEventListener: () => {},
    removeEventListener: () => {},
    __ModuleLoader__: {
      load: (descriptor) => { globalThis.__qtpFactory__ = descriptor.factory; },
    },
  };
  globalThis.document = doc;
  globalThis.window = win;
  globalThis.MutationObserver = StubMutationObserver;
  globalThis.Event = class { constructor(type) { this.type = type; } };
  globalThis.HTMLTextAreaElement = class {};
  globalThis.HTMLInputElement = class {};
  globalThis.HTMLButtonElement = class {};
  globalThis.HTMLTextAreaElement = StubElement;
  globalThis.HTMLInputElement = StubElement;
  globalThis.HTMLButtonElement = StubElement;
  globalThis.HTMLElement = StubElement;
  globalThis.Element = StubElement;
  globalThis.Node = StubElement;
  globalThis.KeyboardEvent = class {};
  globalThis.HTMLTextAreaElement = StubElement;
  globalThis.HTMLInputElement = StubElement;
  globalThis.HTMLButtonElement = StubElement;
  const plugin = loadFactory()((name) => {
    if (name === "react" || name === "react/jsx-runtime") return {};
    throw new Error("unexpected require: " + name);
  });
  return {
    doc,
    storage,
    timers,
    plugin,
    dispose() {
      for (const t of [...timers]) {
        if (t.kind === "interval") win.clearInterval(t.id);
        else win.clearTimeout(t.id);
      }
      timers.length = 0;
    },
    runScan() { for (const t of [...timers]) if (t.kind === "interval" || t.kind === "timeout") t.fn(); },
    restore() {
      for (const k of ["document", "window", "MutationObserver", "Event", "HTMLTextAreaElement", "HTMLInputElement", "HTMLButtonElement", "HTMLElement", "Element", "Node", "KeyboardEvent", "__qtpFactory__"]) delete globalThis[k];
    },
  };
}

export function makeProjectionFaces(snapshots) {
  return {
    binding: (sessionId) => ({
      session: {
        projections: {
          faceOf: (name) => name === "userQuestions" ? {
            getSnapshot: () => snapshots.get(sessionId),
            subscribe: () => () => {},
          } : undefined,
        },
      },
    }),
  };
}

export function makeCard(doc, sessionId, callId, waitText) {
  const card = doc.createElement("div");
  card.setAttribute("data-question-key", "question:" + sessionId + ":" + callId);
  const actions = doc.createElement("div");
  actions.className = "_headerActions";
  card.appendChild(actions);
  const wait = doc.createElement("div");
  wait.className = "_waitStatus";
  wait.textContent = waitText;
  card.appendChild(wait);
  const customRow = doc.createElement("div");
  customRow.className = "_customRow";
  const options = doc.createElement("div");
  options.className = "_options";
  customRow.appendChild(options);
  const field = doc.createElement("textarea");
  options.appendChild(field);
  card.appendChild(customRow);
  return card;
}

export function makeRow(doc, callId) {
  const row = doc.createElement("div");
  row.setAttribute("data-tool", "ask_user_question");
  const host = doc.createElement("div");
  host.setAttribute("data-chat-call-id", callId);
  row.appendChild(host);
  return row;
}