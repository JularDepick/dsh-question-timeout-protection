/*
 * 客户端提问增强适配器
 *
 * 不接管宿主提问卡片的渲染, 只在其 DOM 上补齐插件要求的界面能力:
 * 卡片右上角的插件自绘倒计时与「无限等待」按钮、单选选项选中后的方形底色、
 * 工具调用行的提问标识气泡。提问进行中把草稿快照上报服务端, 工具到期时随
 * pending 结果按题交给模型; 超时后由插件把卡片撤座收起: 默认保留宿主的「回答」入口,
 * 用户超时后仍可补交答复(作为一条用户消息送达), 关掉「超时后仍可回答」才不再显示卡片并藏掉该入口。
 * 超时撤座走宿主卡片对象自己的 dismiss(), 收起状态由 panel-state 记住并在座位选举时压制宿主的重建。
 * 草稿存在内存里, 由气泡弹出的锚定悬浮卡片只读查看, 该气泡只在宿主入口不可用时出现。
 * 作者: JularDepick
 */

import { isRecognisedLocale, pick } from './locale'
import type { PanelState } from './panel-state'
import type { LateAnswerMode } from '../constants'
import {
  allowsLateAnswer,
  ASK_REOPEN_LABELS,
  AUTO_INFINITE_BUTTON_CLASS,
  AUTO_INFINITE_LABEL_EN,
  AUTO_INFINITE_LABEL_ZH,
  AUTO_INFINITE_OFF_TEXT_EN,
  AUTO_INFINITE_OFF_TEXT_ZH,
  AUTO_INFINITE_ON_TEXT_EN,
  AUTO_INFINITE_ON_TEXT_ZH,
  AUTO_INFINITE_STATE_ATTRIBUTE,
  AUTO_INFINITE_STATE_OFF,
  AUTO_INFINITE_STATE_ON,
  AUTO_INFINITE_STORAGE_KEY,
  AUTO_INFINITE_TITLE_EN,
  AUTO_INFINITE_TITLE_ZH,
  COMPOSER_CONTROLS_SELECTOR,
  MODEL_SELECTOR_BUTTON,
  ASK_ROW_SELECTOR,
  BUBBLE_BUTTON_CLASS,
  BUBBLE_DRAFT_LABEL_EN,
  BUBBLE_DRAFT_LABEL_ZH,
  BUBBLE_STATE_ATTRIBUTE,
  BUBBLE_STATE_DRAFT,
  CARD_BUTTON_SELECTOR,
  CARD_ENHANCEMENTS_CLASS,
  CARD_OPTIONS_SELECTOR,
  CUSTOM_CHOICE_CLASS,
  CUSTOM_HINT_CLASS,
  CUSTOM_HINT_EN,
  CUSTOM_HINT_ZH,
  CUSTOM_RADIO_CLASS,
  CUSTOM_RADIO_LABEL_EN,
  CUSTOM_RADIO_LABEL_ZH,
  CUSTOM_ROW_SELECTOR,
  CUSTOM_STATE_STORAGE_KEY,
  MAX_CUSTOM_STATE_CALLS,
  HOST_HELD_PATTERNS,
  HOST_AUTO_REJECT_PATTERNS,
  HOST_WAIT_PATTERNS,
  CALL_STATE_TTL_MS,
  MAX_CLIENT_CALL_STATES,
  SUBSCRIPTION_IDLE_RELEASE_MS,
  MAX_KEPT_DRAFTS,
  MAX_SESSION_SUBSCRIPTIONS,
  PAUSED_TEXT_PATTERNS,
  SCAN_DEBOUNCE_MS,
  SCAN_INTERVAL_MS,
  CARD_FOOTER_ACTIONS_SELECTOR,
  CARD_INPUT_SELECTOR,
  COLLAPSE_CONTROL_LABELS,
  COUNTDOWN_ATTRIBUTE,
  COUNTDOWN_PATTERNS,
  COUNTDOWN_PAUSED_CLASS,
  COUNTDOWN_PAUSED_TEXT_EN,
  COUNTDOWN_PAUSED_TEXT_ZH,
  COUNTDOWN_STYLE_ID,
  COUNTDOWN_TEXT_EN,
  COUNTDOWN_TEXT_ZH,
  COUNTDOWN_WARNING_CLASS,
  DRAFT_CUSTOM_LABEL_EN,
  DRAFT_CUSTOM_LABEL_ZH,
  DRAFT_PANEL_EMPTY_EN,
  DRAFT_PANEL_EMPTY_ZH,
  DRAFT_PANEL_ID,
  DRAFT_PANEL_MARGIN,
  DRAFT_PANEL_NOTE_EN,
  DRAFT_PANEL_NOTE_ZH,
  DRAFT_PANEL_OFFSET,
  DRAFT_PANEL_TITLE_EN,
  DRAFT_PANEL_TITLE_ZH,
  DRAFT_PANEL_UNANSWERED_EN,
  DRAFT_PANEL_UNANSWERED_ZH,
  DRAFT_SELECTED_LABEL_EN,
  DRAFT_SYNC_FAILED_TEXT_EN,
  DRAFT_TOO_LARGE_TEXT_EN,
  DRAFT_TOO_LARGE_TEXT_ZH,
  DRAFT_SYNC_FAILED_TEXT_ZH,
  DRAFT_SYNC_FAILURE_THRESHOLD,
  DRAFT_SELECTED_LABEL_ZH,
  DRAFT_TOO_LARGE_RETRY_MS,
  HEADER_ACTIONS_SELECTOR,
  HIDDEN_CONTROL_CLASS,
  HIDDEN_WAIT_ATTRIBUTE,
  HOST_DRAFT_STORAGE_PREFIX,
  INFINITE_BUTTON_CLASS,
  INFINITE_WAIT_LABEL_EN,
  INFINITE_WAIT_LABEL_ZH,
  SYNC_UNAVAILABLE_TEXT_EN,
  SYNC_UNAVAILABLE_TEXT_ZH,
  PANEL_BUTTON_SELECTOR,
  QUESTION_CARD_KEY_PREFIX,
  QUESTION_CARD_SELECTOR,
  RECOMMENDED_SUFFIX_PATTERN,
  SUBMIT_TEXTS,
  SYNC_PATH,
  SYNC_REQUEST_TIMEOUT_MS,
  TAKE_TIME_TEXTS,
  TOOL_CALL_ID_ATTRIBUTE,
  TOOL_CALL_ID_SELECTOR,
  TOOL_ROW_FAILED_STATES,
  TOOL_ROW_STATE_ATTRIBUTE,
  WAIT_STATUS_SELECTOR,
} from '../constants'
/** 适配器需要的插件配置 */
export interface AdapterOptions {
  /** 进入警示态的剩余秒数 */
  warningSeconds: number
  /** 是否启用卡片增强 */
  cardEnhancements: boolean
  /** 是否启用「无限等待」 */
  infiniteWait: boolean
  /** 是否启用超时草稿兜底 */
  draftFallback: boolean
  /** 超时后是否保留宿主的再次回答入口 */
  lateAnswer: LateAnswerMode
}

/** 配置来源, 每次读取都返回当前生效的选项 */
export interface AdapterOptionsSource {
  getOptions(): AdapterOptions
}

/** 会话提问投影中的一行 */
interface ProjectionRow {
  callId: string
  state: string
  questions: ReadonlyArray<QuestionMeta>
}

/** 投影里的题目元信息 */
interface QuestionMeta {
  id: string
  question?: string
  header?: string
  /* 选项原文与是否多选: 宿主会用带推荐后缀的原文做持久化, 读卡片的显示文案时需要还原 */
  options?: ReadonlyArray<{ label?: string }>
  multiSelect?: boolean
}

/** 会话投影面 */
interface ProjectionFace {
  getSnapshot?: () => unknown
  subscribe?: (listener: () => void) => () => void
}

/** 客户端会话绑定 */
interface SessionBinding {
  session?: {
    projections?: {
      faceOf?: (name: string) => ProjectionFace | undefined
    }
  }
}

/** 适配器使用的客户端最小上下文面 */
export interface AdapterContext {
  sessions?: { binding?: (sessionId: string) => SessionBinding | undefined }
}

/** 提问卡片标识(key 形如 question:<sessionId>:<callId>) */
interface CardIdentity {
  sessionId: string
  callId: string
}

/* 会话与调用组成的状态键: 宿主允许不同会话复用同一 callId, 裸 callId 会串线 */
const callKey = (sessionId: string, callId: string): string => sessionId + '\n' + callId

/* 未绑定会话的工具行兜底: 只用于无法从容器取到 sessionId 的极端情况 */
const UNKNOWN_SESSION = '\u0000unknown'

/** 卡片里当前的作答内容 */
/** 单题的草稿内容 */
interface DraftItem {
  selected: string[]
  custom: string
  skipped: boolean
}

/** 超时后保存在内存里的一次草稿, 按题分开 */
interface StoredDraft {
  sessionId: string
  callId: string
  questions: ReadonlyArray<QuestionMeta>
  items: DraftItem[]
}

/* 插件自绘控件的样式: 倒计时、无限等待按钮、提问气泡、锚定草稿悬浮卡片 */
const CARD_STYLE = `
@keyframes dqtp-countdown-blink {
  0%, 100% { color: #e5484d; opacity: 1; }
  50% { color: #e5484d; opacity: 0.35; }
}
[data-dqtp-countdown] {
  color: var(--dsw-alias-label-secondary);
  white-space: nowrap;
  font-size: 12px;
  line-height: 24px;
  margin-right: 8px;
}
[data-dqtp-countdown].dqtp-countdown-warning {
  color: #e5484d !important;
  font-weight: 600;
  animation: dqtp-countdown-blink 1s ease-in-out infinite;
}
[data-dqtp-countdown].dqtp-countdown-paused {
  color: var(--dsw-alias-label-secondary);
}
.dqtp-host-control-hidden {
  display: none !important;
}
.dqtp-infinite-wait {
  flex-shrink: 0;
  white-space: nowrap;
  height: 24px;
  padding: 0 10px;
  border-radius: 999px;
  border: 1px solid var(--dsw-alias-border-secondary, rgba(0, 0, 0, 0.16));
  background: transparent;
  color: var(--dsw-alias-label-primary);
  font-size: 12px;
  line-height: 22px;
  cursor: pointer;
}
.dqtp-infinite-wait:hover {
  background: var(--dsw-alias-interactive-bg-hover, rgba(0, 0, 0, 0.06));
}
.dqtp-auto-infinite {
  flex-shrink: 0;
  white-space: nowrap;
  height: 24px;
  padding: 0 10px;
  margin-right: 6px;
  border-radius: 999px;
  border: 1px solid var(--dsw-alias-border-secondary, rgba(0, 0, 0, 0.16));
  background: transparent;
  color: var(--dsw-alias-label-primary);
  font-size: 12px;
  line-height: 22px;
  cursor: pointer;
}
.dqtp-auto-infinite[data-dqtp-auto-infinite="on"] {
  border-color: #e5484d;
  color: #e5484d;
  font-weight: 600;
}
.dqtp-question-bubble {
  display: inline-flex;
  align-items: center;
  height: 22px;
  padding: 0 10px;
  margin-left: 6px;
  border-radius: 999px;
  border: 1px solid var(--dsw-alias-border-secondary, rgba(0, 0, 0, 0.16));
  background: transparent;
  color: var(--dsw-alias-label-primary);
  font-size: 12px;
  line-height: 20px;
  white-space: nowrap;
  cursor: pointer;
  vertical-align: middle;
}
.dqtp-question-bubble[data-dqtp-bubble="draft"] {
  border-color: #e5484d;
  color: #e5484d;
  font-weight: 600;
}
.${CARD_ENHANCEMENTS_CLASS} [data-question-key] button[role="radio"][aria-checked="true"] > span:first-child {
  background: var(--dsw-alias-label-primary);
  color: var(--dsw-alias-label-primary-foreground);
}
.dqtp-custom-radio {
  flex: 0 0 20px;
  width: 20px;
  height: 20px;
  /* 与宿主 .number 标号座对齐: 行内 gap 提供水平间距, 这里只补垂直偏移 */
  margin: 2px 0 0;
  padding: 0;
  border-radius: 50%;
  border: 1px solid var(--dsw-alias-border-secondary, rgba(0, 0, 0, 0.24));
  background: transparent;
  cursor: pointer;
}
.dqtp-custom-radio[aria-checked="true"] {
  border-color: var(--dsw-alias-label-primary, #111);
  background: var(--dsw-alias-label-primary, #111);
  box-shadow: inset 0 0 0 3px var(--dsw-alias-bg-primary, #fff);
}
/* 选中自定义回答时压掉宿主预设项的选中底色, 避免界面上出现两个"已选" */
.dqtp-custom-choice[data-question-key] button[role="radio"][aria-checked="true"] > span:first-child {
  background: transparent;
  color: var(--dsw-alias-label-secondary, #666);
}
/* 宿主把选中底色加在整行上, 只清标号底色仍会出现两个"已选" */
.dqtp-custom-choice[data-question-key] [class*="_optionSelected"] {
  background: transparent;
  border-color: var(--dsw-alias-border-secondary, rgba(0, 0, 0, 0.16));
}
.dqtp-custom-hint {
  display: block;
  margin: 6px 0 0;
  padding: 0;
  border: 0;
  background: transparent;
  color: var(--dsw-alias-label-secondary, #666);
  font-size: 12px;
  line-height: 18px;
  text-align: left;
  cursor: pointer;
  word-break: break-word;
}
#dqtp-draft-panel {
  position: fixed;
  z-index: 2147483000;
}
#dqtp-draft-panel .dqtp-draft-card {
  width: min(360px, calc(100vw - 24px));
  max-height: min(320px, calc(100vh - 32px));
  display: flex;
  flex-direction: column;
  gap: 8px;
  padding: 12px 14px;
  border-radius: 10px;
  border: 1px solid var(--dsw-alias-border-secondary, rgba(0, 0, 0, 0.16));
  background: var(--dsw-alias-bg-elevated, #fff);
  color: var(--dsw-alias-label-primary, #111);
  box-shadow: 0 10px 28px rgba(0, 0, 0, 0.2);
  font-size: 13px;
  line-height: 20px;
  text-align: left;
}
#dqtp-draft-panel .dqtp-draft-title {
  font-size: 13px;
  font-weight: 600;
}
#dqtp-draft-panel .dqtp-draft-note {
  font-size: 12px;
  line-height: 18px;
  color: var(--dsw-alias-label-secondary, #666);
}
#dqtp-draft-panel .dqtp-draft-body {
  flex: 1;
  overflow: auto;
  white-space: pre-wrap;
  word-break: break-word;
  font-size: 13px;
  line-height: 20px;
  padding: 8px 10px;
  border-radius: 8px;
  background: var(--dsw-alias-bg-secondary, rgba(0, 0, 0, 0.04));
}
@media (prefers-reduced-motion: reduce) {
  [data-dqtp-countdown].dqtp-countdown-warning { animation: none; }
}
`

/*
 * 一次状态上报的回执: ok 为假时 reason 可能是 expired(已过截止时刻)或 too-large(请求体过大);
 * ignored 为真表示服务端收下了请求但没有可用的调用登记, 这份快照不会有人取走。
 */
interface StateReply {
  ok: boolean
  reason?: string
  ignored?: boolean
}

/* 从卡片 key 解析会话与调用标识 */
function parseCardKey(key: string | null): CardIdentity | undefined {
  if (key === null) return undefined
  if (!key.startsWith(QUESTION_CARD_KEY_PREFIX)) return undefined
  const rest = key.slice(QUESTION_CARD_KEY_PREFIX.length)
  /*
   * 会话 id 里不含冒号, 而 callId 允许含冒号(与服务端的白名单一致),
   * 所以按第一个冒号切分: 从后往前切会把 callId 的前半段当成会话 id。
   */
  const split = rest.indexOf(':')
  /* 冒号在末尾时 callId 为空, 这样的卡片 key 不能用: 后续上报必然被服务端拒绝 */
  if (split <= 0 || split + 1 >= rest.length) return undefined
  return { sessionId: rest.slice(0, split), callId: rest.slice(split + 1) }
}

/*
 * 按标识定位提问卡片: 优先在匹配的会话容器内找。
 * 卡片 key 里已含会话标识, 因此容器里找不到时按 key 退回全文档也不会串到别的会话,
 * 宿主若把卡片挂到会话容器之外(例如 portal)仍能定位到。
 */
function findCard(identity: CardIdentity): HTMLElement | undefined {
  const key = QUESTION_CARD_KEY_PREFIX + identity.sessionId + ':' + identity.callId
  const containers = sessionContainers()
  for (const container of containers) {
    if (container.getAttribute('data-conversation-session') !== identity.sessionId) continue
    for (const element of Array.from(container.querySelectorAll(QUESTION_CARD_SELECTOR))) {
      if (element instanceof HTMLElement && element.getAttribute('data-question-key') === key) return element
    }
  }
  for (const element of Array.from(document.querySelectorAll(QUESTION_CARD_SELECTOR))) {
    if (element instanceof HTMLElement && element.getAttribute('data-question-key') === key) return element
  }
  return undefined
}

/* 读取宿主倒计时文本中的剩余秒数 */
function parseRemainingSeconds(text: string): number | undefined {
  for (const pattern of COUNTDOWN_PATTERNS) {
    const matched = pattern.exec(text)
    if (matched !== null) return Number(matched[1])
  }
  return undefined
}

/*
 * 宿主是否仍把这轮提问当作进行中。
 * 倒计时、暂停态与「会一直等你回答」三种文案都算: 用户一开始编辑卡片, 宿主就把倒计时
 * 换成等待文案, 只看倒计时会在最需要上报的那一刻判成"已结束"。
 *
 * 这条判据不是投影的替代品: 宿主的提问投影在 PTC 子调用超时前根本不含这一行
 * (只有 tool/ptc-dispatch 带回 pending 时才把子调用加进去), 提问进行中整段时间
 * 投影里都没有它, 只靠投影会让 PTC 模式的草稿快照一条也发不出去。
 */
function hostStillWaiting(card: HTMLElement): boolean {
  for (const element of Array.from(card.querySelectorAll(WAIT_STATUS_SELECTOR))) {
    const text = (element.textContent ?? '').trim()
    if (text === '') continue
    if (parseRemainingSeconds(text) !== undefined) return true
    if (PAUSED_TEXT_PATTERNS.some((pattern) => pattern.test(text))) return true
    if (HOST_WAIT_PATTERNS.some((pattern) => text.includes(pattern))) return true
  }
  return false
}

/* 读取常开开关的持久化状态 */
function readAutoInfinite(): boolean {
  try {
    return window.localStorage.getItem(AUTO_INFINITE_STORAGE_KEY) === AUTO_INFINITE_STATE_ON
  } catch {
    /* 存储不可用时按关闭处理, 只影响本次页面 */
    return false
  }
}

/* 写入常开开关的持久化状态 */
function writeAutoInfinite(value: boolean): void {
  try {
    window.localStorage.setItem(AUTO_INFINITE_STORAGE_KEY, value ? AUTO_INFINITE_STATE_ON : AUTO_INFINITE_STATE_OFF)
  } catch {
    /* 存储不可用时只在本次页面生效 */
  }
}

/*
 * 样式节点的引用计数。
 * 宿主热更新可能先装载新实例再释放旧实例, 那时旧实例的卸载会把新实例还在用的样式节点删掉,
 * 界面上的倒计时与气泡就失去全部样式。用计数保证最后一个使用者离开时才移除。
 */
let styleUsers = 0

/* 「卡片增强」根类名的使用者计数: 热更新时新旧实例短暂并存, 旧实例卸载不能把新实例还要用的开关类删掉 */
let enhancementUsers = 0

/* 注入样式, 返回一个可重复调用的释放函数 */
function ensureStyle(): () => void {
  styleUsers += 1
  if (document.getElementById(COUNTDOWN_STYLE_ID) === null) {
    const style = document.createElement('style')
    style.id = COUNTDOWN_STYLE_ID
    style.textContent = CARD_STYLE
    document.head.appendChild(style)
  }
  let released = false
  return () => {
    if (released) return
    released = true
    styleUsers -= 1
    if (styleUsers > 0) return
    document.getElementById(COUNTDOWN_STYLE_ID)?.remove()
  }
}

/* 去掉宿主为推荐项附加的末尾后缀, 还原成无障碍标签里的显示文案 */
function stripRecommendedSuffix(label: string): string {
  return label.replace(RECOMMENDED_SUFFIX_PATTERN, '').trim()
}

/*
 * 宿主会在卡片打开时预选推荐项(单选取第一个, 多选取全部), 这些值不是用户的选择。
 * 按投影里的选项原文认出它们, 才能只剥掉预选值, 保留刷新前用户真正点过的其它项。
 */
function recommendedOptionLabels(question?: QuestionMeta): string[] {
  const labels = (question?.options ?? [])
    .map((option) => (typeof option.label === 'string' ? option.label : ''))
    .filter((label) => label !== '')
  const marked = labels.filter((label) => stripRecommendedSuffix(label) !== label)
  if (question?.multiSelect === true) return marked
  /* 宿主单选只预选「第一个选项」且它带推荐标记时的那一项, 第二项带标记不算预选 */
  return labels.length > 0 && stripRecommendedSuffix(labels[0]) !== labels[0] ? [labels[0]] : []
}

/*
 * 去掉宿主预选的推荐项, 但只在"这组值确实就是预选本身"时才剥。
 *
 * 宿主打开卡片时会把推荐项预选上并落盘, 因此"看到推荐项"有两种来源: 宿主预选,
 * 或用户自己点了推荐项(刷新后宿主的持久化草稿里就只剩这份值, 内存里的交互登记已经丢了)。
 * 逐项剥离会把后者的真实选择也抹掉, 单选题只剩这一项时整轮草稿还会被判成空。
 * 因此按题整组判断: 与预选集合完全相同才算未触碰, 否则原样保留。
 */
function dropPreselected(selected: readonly string[], question?: QuestionMeta): string[] {
  const recommended = recommendedOptionLabels(question)
  if (recommended.length === 0) return [...selected]
  if (selected.length !== recommended.length) return [...selected]
  const expected = new Set(recommended)
  return selected.every((label) => expected.has(label)) ? [] : [...selected]
}

/*
 * 读取卡片里已选的选项文案。
 * 用无障碍标签而不是节点文本: 选项按钮里同时含标号, 标题与说明, 文本会拼成一大段,
 * 而宿主持久化的 selected 用的是选项原文(可能带推荐后缀), 两者必须一致才不会把同一项算成两条。
 * 有题目原文时按去后缀后的显示文案反查原文, 取不到才退回无障碍标签本身。
 */
function readSelected(card: HTMLElement, question?: QuestionMeta): string[] {
  const selected: string[] = []
  const originals = (question?.options ?? [])
    .map((option) => (typeof option.label === 'string' ? option.label : ''))
    .filter((label) => label !== '')
  for (const button of Array.from(card.querySelectorAll('button[aria-checked="true"]'))) {
    /* 插件自绘的「自定义回答」单选按钮也带 aria-checked, 不能算作已选选项 */
    if (button.classList.contains(CUSTOM_RADIO_CLASS)) continue
    const display = (button.getAttribute('aria-label') ?? '').trim()
    if (display === '') continue
    const label = originals.find((original) => stripRecommendedSuffix(original) === display) ?? display
    if (!selected.includes(label)) selected.push(label)
  }
  return selected
}

/* 读取卡片输入框里的自由文本, 优先取作答区里的输入框 */
function readCustom(card: HTMLElement): string {
  const scoped = card.querySelector(CARD_OPTIONS_SELECTOR + ' textarea')
  const field = scoped ?? card.querySelector(CARD_INPUT_SELECTOR)
  if (field instanceof HTMLTextAreaElement || field instanceof HTMLInputElement) return field.value
  return ''
}

/* 单题空草稿 */
function emptyItem(): DraftItem {
  return { selected: [], custom: '', skipped: false }
}

/* 单题是否有可展示的内容 */
function hasItemContent(item: DraftItem): boolean {
  return item.selected.length > 0 || item.custom.trim() !== ''
}

/* 把单题内容拼成一段可读文本, 供只读悬浮卡片展示 */
function composeItem(item: DraftItem): string {
  const parts: string[] = []
  /* 标签是带占位符的模板, 选项之间以斜杠分隔, 与翻译规范里约定的连接符一致 */
  if (item.selected.length > 0)
    parts.push(
      pick(DRAFT_SELECTED_LABEL_ZH, DRAFT_SELECTED_LABEL_EN).replace('{items}', () => item.selected.join(' / ')),
    )
  const custom = item.custom.trim()
  /*
   * 用函数式替换: 替换串来自选项文案与用户自由文本, 直接传字符串时那里面以
   * 美元符号开头的序列会被 replace 当成替换模式, 只读面板显示的内容会与草稿不一致;
   * 传函数则原样取返回值。
   */
  if (custom !== '') parts.push(pick(DRAFT_CUSTOM_LABEL_ZH, DRAFT_CUSTOM_LABEL_EN).replace('{text}', () => custom))
  return parts.join('\n\n')
}

/* 读取宿主分页文案里的题目序号与题数(形如 2 / 3) */
function readProgress(card: HTMLElement): { index: number; count: number } | undefined {
  const element = card.querySelector('[class*="_progress"]')
  const matched = /(\d+)\s*\/\s*(\d+)/.exec(element?.textContent ?? '')
  if (matched === null) return undefined
  const index = Number(matched[1]) - 1
  const count = Number(matched[2])
  if (!Number.isInteger(index) || index < 0 || !Number.isInteger(count) || count <= 0) return undefined
  return { index, count }
}

/*
 * 会话容器选择器: 宿主的对话内容区根节点带 data-conversation-session,
 * 提问卡片, 工具行与工具栏开关都在它里面。每轮扫描只按它做一次全文档查询,
 * 其余查询都收敛到容器内, 避免多会话界面下把常开开关挂到别的对话框工具栏上。
 */
const SESSION_CONTAINER_SELECTOR = '[data-conversation-session]'

/* 取当前页面上的会话容器: 每轮扫描只做这一次全文档查询, 其余查询都收敛到容器内 */
function sessionContainers(): HTMLElement[] {
  const out: HTMLElement[] = []
  for (const element of Array.from(document.querySelectorAll(SESSION_CONTAINER_SELECTOR))) {
    if (element instanceof HTMLElement) out.push(element)
  }
  return out
}

/*
 * 宿主持久化草稿的读取缓存: 按会话记下草稿键的原始文本与解析出的分题数组。
 * 以一轮扫描为单位复用, 同一轮内同一会话只解析一次; 跨轮一律重读,
 * 命中缓存时仍逐个核对 localStorage 原始文本, 同页编辑与别的标签页改动都会让旧值失效,
 * 因此草稿不会读成过期值。
 */
interface HostDraftCache {
  /* 该会话草稿键到最近一次解析时的原始文本 */
  raws: Map<string, string>
  /* questionKey 到分题草稿数组 */
  entries: Map<string, unknown[]>
}
const hostDraftCache = new Map<string, HostDraftCache>()

/* 每轮扫描开始时清空缓存: 跨轮一律重读, 用户编辑后的新值不会被缓存挡住 */
function nextHostDraftRound(): void {
  hostDraftCache.clear()
}

/* storage 事件让缓存立即失效: 别的标签页可能新增, 删除或改写了草稿键 */
function invalidateHostDraftCache(): void {
  hostDraftCache.clear()
}

/* 两份原始文本表是否完全一致: 键新增, 删除或文本改动都算失效 */
function sameHostDraftRaws(a: Map<string, string>, b: Map<string, string>): boolean {
  if (a.size !== b.size) return false
  for (const [key, raw] of a) {
    if (b.get(key) !== raw) return false
  }
  return true
}

/*
 * 读取宿主持久化的分题草稿。
 * 宿主把未提交的草稿按会话写进 localStorage(键 dsh.user-questions.drafts.v1.session-<id>),
 * 内容是 { progressByRequest: { "question:<session>:<callId>": { index, drafts: [...] } } },
 * drafts 每项对应一题的 { selected, custom, skipped }。
 */
function readHostDrafts(identity: CardIdentity, count: number): DraftItem[] | undefined {
  try {
    const storage = window.localStorage
    const cacheKey = QUESTION_CARD_KEY_PREFIX + identity.sessionId + ':' + identity.callId
    /*
     * 每轮仍取一次键名与原始文本: 宿主在用户第一次编辑时才新建草稿键,
     * 缓存下来的键列表会漏掉它。真正昂贵的整份 JSON.parse 才按会话缓存。
     */
    const raws = new Map<string, string>()
    for (let i = 0; i < storage.length; i += 1) {
      const key = storage.key(i)
      if (key === null) continue
      if (!key.startsWith(HOST_DRAFT_STORAGE_PREFIX) || !key.includes(identity.sessionId)) continue
      const raw = storage.getItem(key)
      if (raw !== null) raws.set(key, raw)
    }
    const cached = hostDraftCache.get(identity.sessionId)
    let entries: Map<string, unknown[]>
    if (cached !== undefined && sameHostDraftRaws(cached.raws, raws)) {
      entries = cached.entries
    } else {
      entries = new Map<string, unknown[]>()
      for (const raw of raws.values()) {
        try {
          const parsed = JSON.parse(raw) as { progressByRequest?: Record<string, { drafts?: unknown }> }
          for (const [requestKey, progress] of Object.entries(parsed.progressByRequest ?? {})) {
            if (Array.isArray(progress?.drafts) && progress.drafts.length > 0 && !entries.has(requestKey)) {
              entries.set(requestKey, progress.drafts)
            }
          }
        } catch {
          /* 单份草稿损坏时跳过, 不影响其它键 */
        }
      }
      hostDraftCache.set(identity.sessionId, { raws, entries })
    }
    const drafts = entries.get(cacheKey)
    if (drafts === undefined || drafts.length === 0) return undefined
    /*
     * 题数对不上时按较短的来, 不整份丢掉:
     * 宿主换题或投影里题数与卡片分页不一致时, 丢掉会让用户已经写好的内容凭空消失,
     * 而取前几题至少保住了能对上的部分。
     */
    return drafts.slice(0, count).map((entry) => {
      const value = (typeof entry === 'object' && entry !== null ? entry : {}) as {
        selected?: unknown
        custom?: unknown
        skipped?: unknown
      }
      return {
        selected: Array.isArray(value.selected)
          ? value.selected.filter((label): label is string => typeof label === 'string')
          : [],
        custom: typeof value.custom === 'string' ? value.custom : '',
        skipped: value.skipped === true,
      }
    })
  } catch {
    /* 存储不可用时按缺失处理 */
  }
  return undefined
}

/* 宿主没有持久化记录时, 至少把卡片当前显示这一题的作答放到对应位置 */
function readLiveDrafts(card: HTMLElement | undefined, count: number, selected: string[]): DraftItem[] {
  const items = Array.from({ length: count }, () => emptyItem())
  if (card === undefined) return items
  const progress = readProgress(card)
  if (progress === undefined || progress.index >= count) return items
  items[progress.index] = { selected: [...selected], custom: readCustom(card), skipped: false }
  return items
}

/*
 * 合并三批分题草稿来源:
 * - host: 宿主持久化在 localStorage 里的记录。宿主在用户每次改动时同步写一次,
 *   内容是用户意图的权威记录, 也带着未经处理前的选项原文。
 * - live: 卡片当前显示那一题的实时值。只有这一题有值, 而且宿主重渲染后可能短暂为空。
 * - snapshot: 插件自己记录的草稿, 宿主的记录取不到时用它兜底。
 *
 * 取舍规则(每一题独立判断, 顺序即优先级):
 * 1. 宿主的记录里有这一题: 用宿主的记录。宿主在用户每次改动时同步写一次,
 *    它是用户意图的权威记录: 用户清空输入时写下的就是空值, 不会被顶回来。
 * 2. 宿主的记录里没有这一题, 且这一题正是当前显示题且实时值有内容: 用实时值。
 *    这是宿主的记录还没落盘(或存储不可用)时唯一能拿到的用户输入。
 * 3. 都没有: 用插件自己记录的快照, 没有就是空。
 *
 * 之所以不让实时值压过宿主记录: 实时值只是渲染结果, 宿主重渲染期间可能读到半成品
 * (选项节点已替换但 aria-checked 未落定, 输入框被临时清空后又回填),
 * 而宿主的记录是每次改动同步写下的完整值。
 */
function mergeDrafts(
  host: DraftItem[] | undefined,
  live: DraftItem[] | undefined,
  snapshot: DraftItem[] | undefined,
  count: number,
  liveIndex?: number,
): DraftItem[] {
  const merged: DraftItem[] = []
  for (let i = 0; i < count; i += 1) {
    const hostItem = host?.[i]
    const liveItem = live?.[i]
    const liveUsable = i === liveIndex && liveItem !== undefined && hasItemContent(liveItem)
    if (hostItem !== undefined && !(liveUsable && !hasItemContent(hostItem))) {
      /*
       * 宿主的空条目不能压过当前题的实时值: 宿主对未触碰的题也会先写空条目,
       * 若它对输入做了防抖, 超时那一刻用户最后敲的内容只存在于卡片里。
       * 实时值同样为空时仍按宿主记录走, 用户主动清空不会被旧快照顶回来。
       */
      merged.push({ selected: [...hostItem.selected], custom: hostItem.custom, skipped: hostItem.skipped })
      continue
    }
    if (liveUsable && liveItem !== undefined) {
      merged.push({ selected: [...liveItem.selected], custom: liveItem.custom, skipped: liveItem.skipped })
      continue
    }
    const snapshotItem = snapshot?.[i]
    if (snapshotItem !== undefined) {
      merged.push({ selected: [...snapshotItem.selected], custom: snapshotItem.custom, skipped: snapshotItem.skipped })
      continue
    }
    merged.push(emptyItem())
  }
  return merged
}

/* 取提问投影面: 先按属性读, 未注入时退回 ctx.get, 两者都拿不到就返回 undefined */
function resolveProjectionFace(ctx: AdapterContext, sessionId: string): ProjectionFace | undefined {
  const pick = (sessions: unknown): ProjectionFace | undefined => {
    const binding = (sessions as { binding?: (id: string) => unknown } | undefined)?.binding?.(sessionId)
    const face = (binding as { session?: { projections?: { faceOf?: (key: string) => unknown } } } | undefined)?.session
      ?.projections?.faceOf?.('userQuestions')
    return typeof face === 'object' && face !== null ? (face as ProjectionFace) : undefined
  }
  try {
    const direct = pick((ctx as { sessions?: unknown }).sessions)
    if (direct !== undefined) return direct
  } catch {
    /* 未注入 sessions 时按缺失处理 */
  }
  try {
    const getter = (ctx as { get?: (name: string) => unknown }).get
    const sessions = typeof getter === 'function' ? getter.call(ctx, 'sessions') : undefined
    return pick(sessions)
  } catch {
    return undefined
  }
}

/*
 * 把「无限等待」的点击状态同步给服务端, 使工具到期后继续阻塞。
 * 失败必须让调用方知道: 通道不可达时无限等待无法生效, 不能静默按超时提交草稿。
 */
/*
 * 只认明确的成功应答: 宿主的单页应用兜底路由对未知路径也可能回 200 并给出页面,
 * 只看 response.ok 会把"没人接收"当成"已登记", 于是到期照样按超时提交草稿。
 */
function fetchWithTimeout(url: string, init: RequestInit): Promise<Response> {
  /* 请求挂起时不能让令牌 Promise 或连续失败计数一起卡死, 超时按普通失败处理 */
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), SYNC_REQUEST_TIMEOUT_MS)
  return fetch(url, { ...init, signal: controller.signal }).finally(() => clearTimeout(timer))
}

function postState(url: string, body: unknown, token: string): Promise<StateReply> {
  return fetchWithTimeout(url, {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'x-qtp-token': token },
    body: JSON.stringify(body),
  })
    .then(async (response): Promise<StateReply> => {
      /*
       * 401 说明令牌已经失效: 插件热更新会换一把新令牌, 而页面里的旧令牌还留着。
       * 这里让调用方重新取一次令牌再重试, 免得一次热更新就让整条草稿通道报废。
       */
      if (response.status === 401) {
        invalidateToken()
        return { ok: false, reason: 'token-stale' }
      }
      if (!response.ok) {
        /*
         * 4xx 也可能带原因: 请求体过大时服务端回 413 + reason, 界面要显示「草稿过长」
         * 而不是笼统的失败, 也不能把内容问题算成通道故障。
         */
        try {
          const payload = (await response.json()) as { reason?: unknown }
          if (typeof payload.reason === 'string') return { ok: false, reason: payload.reason }
        } catch {
          /* 没有 JSON 体时按普通失败处理 */
        }
        return { ok: false }
      }
      try {
        const payload = (await response.json()) as { ok?: unknown; reason?: unknown; ignored?: unknown }
        if (payload.ok !== true) {
          return { ok: false, reason: typeof payload.reason === 'string' ? payload.reason : undefined }
        }
        return { ok: true, ...(payload.ignored === true ? { ignored: true } : {}) }
      } catch {
        return { ok: false }
      }
    })
    .catch(() => ({ ok: false }))
}

/*
 * 通道令牌: 页面先取一次再上报, 服务端据此拒绝同机其他网页的伪造上报。
 * 令牌取不到时上报一律失败, 插件会按通道不可达处理, 不会在无鉴权的情况下提交草稿。
 */
let tokenPromise: Promise<string | undefined> | undefined

/*
 * 丢掉已缓存的令牌: 插件热更新会换一把新令牌, 页面必须重新取一次才能继续上报。
 */
function invalidateToken(): void {
  tokenPromise = undefined
}

async function fetchToken(url: string): Promise<string | undefined> {
  try {
    const response = await fetchWithTimeout(url, { headers: { accept: 'application/json' } })
    if (!response.ok) return undefined
    const payload = (await response.json()) as { token?: unknown }
    return typeof payload.token === 'string' && payload.token !== '' ? payload.token : undefined
  } catch {
    return undefined
  }
}

async function resolveToken(): Promise<string | undefined> {
  const cached = tokenPromise
  if (cached !== undefined) return cached
  const pending = fetchToken(SYNC_PATH + '-token')
  tokenPromise = pending
  const token = await pending
  /*
   * 取不到令牌时不能把失败结果一直缓存着: 通道只是暂时不可用(端点还没起来,
   * 或插件刚热更新), 缓存下来会让整条通道在本页永远不可用。
   */
  if (token === undefined && tokenPromise === pending) tokenPromise = undefined
  return token
}

/*
 * 通道挂在宿主自己的 HTTP 服务上, 与界面同源, 因此不需要 CORS,
 * 也不会和另一个实例抢端口。
 */
async function reportInfiniteWait(
  identity: CardIdentity,
  deadline: number | undefined,
  infinite = true,
): Promise<StateReply> {
  /*
   * infinite 为 false 时是撤销登记: 客户端放弃冻结后必须告诉服务端,
   * 否则服务端继续把这轮当成有人在等, 工具到期不返回, 界面却已经交还宿主。
   */
  const body = {
    sessionId: identity.sessionId,
    callId: identity.callId,
    infinite,
    ...(deadline === undefined ? {} : { deadline }),
  }
  return postStateWithToken(body)
}

/*
 * 上报当前草稿快照。
 * 草稿随工具的返回值进入模型上下文, 因此必须在提问还没超时的时候就交给服务端 ——
 * 宿主是在工具返回 pending 之后才把这一行标记为 continued, 等那时再上报已经来不及。
 *
 * 客户端不知道题目的 id(那是工具侧的标识), 只知道草稿落在第几道题,
 * 因此这里按顺序上报, 由工具侧把顺序对应回自己的题目 id。
 */
async function reportDraftSnapshot(identity: CardIdentity, answers: unknown): Promise<StateReply> {
  return postStateWithToken({ sessionId: identity.sessionId, callId: identity.callId, answers })
}

/*
 * 带令牌上报一次状态。
 * 通道挂在宿主自己的 HTTP 服务上, 因此只用同源地址:
 * 令牌失效时重新取一次再试, 免得插件热更新换令牌后整条通道一直不可用。
 */
async function postStateWithToken(body: unknown): Promise<StateReply> {
  for (let attempt = 0; attempt < 2; attempt += 1) {
    const token = await resolveToken()
    if (token === undefined) return { ok: false }
    const reply = await postState(SYNC_PATH, body, token)
    if (reply.ok) return reply
    if (reply.reason === 'token-stale') continue
    return reply
  }
  return { ok: false }
}

/* 草稿上报的最小间隔, 避免每次输入都发一次请求 */
const DRAFT_REPORT_INTERVAL_MS = 800

/**
 * 安装提问超时适配器。
 * @param ctx 客户端上下文
 * @param source 配置来源, 每次读取都取当前生效值
 * @returns 卸载函数
 */
export function installQuestionTimeoutAdapter(
  ctx: AdapterContext,
  source: AdapterOptionsSource,
  panelState: PanelState,
): () => void {
  if (typeof document === 'undefined' || typeof MutationObserver === 'undefined') return () => {}
  const releaseStyle = ensureStyle()
  enhancementUsers += 1

  /* 以下 per-call 表一律以 callKey(sessionId, callId) 为键, 禁止跨会话共用裸 callId */
  /* 已处理过超时流程的调用 */
  const handled = new Set<string>()
  /* 已超时的调用, 卡片一律撤座收起 */
  const timedOut = new Set<string>()
  /*
   * 结算那一刻生效的作答模式, 按复合键记:
   * 运行中改配置只影响之后的提问, 已按 allow 结算的问答不会因为切到 block 就被当场锁死,
   * 用户正在补答的内容也不会随卡片一起消失。
   */
  const settledModes = new Map<string, boolean>()
  /* 已交还宿主的调用(兜底关闭或通道不可用): 卡片保持可继续作答, 插件不改卡片与工具行 */
  const passive = new Set<string>()
  /* 「无限等待」上报失败的调用: 通道不可达时同样交还宿主, 绝不能按超时提交草稿 */
  const syncUnavailable = new Set<string>()
  /* 点击「无限等待」后冻结的剩余毫秒 */
  const paused = new Map<string, number>()
  /* 每个调用的截止时间, 按复合键记, 卡片重渲染后延续 */
  const deadlines = new Map<string, number>()
  /* 草稿通道连续上报失败的调用: 草稿送不到模型, 就不能收走卡片 */
  const draftSyncFailed = new Set<string>()
  /* 各调用草稿上报的连续失败次数 */
  const draftSyncFailures = new Map<string, number>()
  /* 超时草稿(内存), 键为复合键 */
  const drafts = new Map<string, StoredDraft>()
  /* 每个调用最近一次的分题草稿, 卡片重渲染后仍可用 */
  const lastDrafts = new Map<string, DraftItem[]>()
  /*
   * 单选的自定义回答: 输入过的内容与"是否选中它"分开记。
   * 宿主把"输入框有内容"当成选中自定义, 与预设选项互斥; 插件改成只看单选按钮,
   * 因此内容可以在切到预设项后继续保留, 只是不再算数。
   */
  const typedCustom = new Map<string, Map<number, string>>()
  const customChoice = new Map<string, Map<number, boolean>>()
  /* 会话提问投影订阅 */
  const subscriptions = new Map<string, () => void>()
  /* 投影已到达但卡片尚未挂载的调用, 等卡片出现再评估 */
  const deferred = new Map<string, ProjectionRow>()
  /* 投影里每个调用的题目数: 上报草稿时用它兜底题数, 避免只报第一题 */
  const projectedCounts = new Map<string, number>()
  /* 投影里的题目原文: 宿主回传的 selected 用原文, 卡片无障碍标签用去掉推荐后缀的显示文案 */
  const projectedQuestions = new Map<string, ReadonlyArray<QuestionMeta>>()
  /*
   * 用户实际点过选项的题目页码(键为复合键)。
   * 宿主会在卡片打开时预选推荐项, 没点过选项就把 aria-checked 当成用户草稿,
   * 会把用户没有触碰的推荐项交给模型; 只有确实点过选项的题目才读取选中态。
   */
  const optionInteractions = new Map<string, Set<number>>()
  /*
   * 投影里仍然活动的调用: 只有这些调用值得上报草稿。
   * 已结算的历史卡片也会被扫描到, 为它们持续上报只会产生无人取走的请求。
   */
  const callActive = new Set<string>()
  /*
   * 已经被 forgetCall 回收的调用。
   * 不能用 callActive 反推: PTC 子调用在整个等待期间都不在投影里,
   * 用它在场与否判断会把每一条失败回执都当成已结算丢掉,
   * 草稿失败提示与「草稿过长」就永远不会出现。
   */
  const forgotten = new Set<string>()
  /*
   * 曾经在投影里活动过的调用。
   * 投影清理只能回收"曾经出现过、现在离开"的调用: PTC 子调用在超时前根本不在投影里,
   * 把"不在 active"直接当成"已结算"会把它刚登记的截止时间、冻结态与选项交互一起抹掉。
   */
  const seenLive = new Set<string>()
  /* 每个调用最近一次被投影或界面看到的时间, 用于清理长会话里的残留登记 */
  const callTouchedAt = new Map<string, number>()
  /* 草稿快照超过通道上限的调用: 界面需要显示「草稿过长」而不是笼统的通道故障 */
  const draftTooLarge = new Set<string>()
  /* 调用标识不合规的调用: 只告警一次, 且不计入通道故障 */
  const badCallIdWarned = new Set<string>()
  /*
   * 被中断的提问(工具行停在失败态): 外层预算到期或宿主中止都会走到这里,
   * 卡片已经不在, 草稿只留作回看, 不再提供作答入口。
   */
  const interrupted = new Set<string>()
  /* 超限判定时刻: 只按固定间隔重试, 不每轮重发同一份长文 */
  const draftTooLargeAt = new Map<string, number>()

  /*
   * 读取当前卡片这一题的用户选中项: 没点过选项时只去掉宿主预选的推荐项,
   * 刷新后宿主从本地草稿恢复的真实选择仍保留。
   */
  const readLiveSelected = (card: HTMLElement, identity: CardIdentity): string[] => {
    const key = callKey(identity.sessionId, identity.callId)
    const index = readProgress(card)?.index ?? 0
    const question = projectedQuestions.get(key)?.[index]
    const selected = readSelected(card, question)
    if (optionInteractions.get(key)?.has(index) === true) return selected
    return dropPreselected(selected, question)
  }

  /*
   * 宿主持久化的草稿同样要过一遍交互门: 用户在卡片里打字或点「慢慢回答」时,
   * 宿主会把当前选中态(含它预选的推荐项)一起落盘, 没点过选项的题目只保留自由文本。
   */
  const gateDraftSelections = (items: DraftItem[] | undefined, identity: CardIdentity): DraftItem[] | undefined => {
    if (items === undefined) return undefined
    const key = callKey(identity.sessionId, identity.callId)
    const touched = optionInteractions.get(key)
    return items.map((item, index) =>
      touched?.has(index) === true
        ? item
        : {
            selected: dropPreselected(item.selected, projectedQuestions.get(key)?.[index]),
            custom: item.custom,
            skipped: item.skipped,
          },
    )
  }

  /* 记下用户在这一题输入过的自定义内容(与是否选中它无关) */
  const rememberTypedCustom = (key: string, index: number, text: string): void => {
    let entries = typedCustom.get(key)
    if (text === '') {
      if (entries === undefined) return
      entries.delete(index)
      if (entries.size === 0) typedCustom.delete(key)
      saveCustomState()
      return
    }
    if (entries === undefined) {
      entries = new Map<number, string>()
      typedCustom.set(key, entries)
    }
    entries.set(index, text)
    saveCustomState()
  }

  /* 取某一题保留的自定义内容 */
  const typedCustomAt = (key: string, index: number): string | undefined =>
    typedCustom.get(key)?.get(index)

  /* 设置这一题是否选中自定义回答 */
  const setCustomChoice = (key: string, index: number, custom: boolean): void => {
    let entries = customChoice.get(key)
    if (entries === undefined) {
      entries = new Map<number, boolean>()
      customChoice.set(key, entries)
    }
    entries.set(index, custom)
    saveCustomState()
  }

  /* 调用结束时丢弃该调用的自定义选择状态 */
  const clearCustomState = (key: string): void => {
    typedCustom.delete(key)
    customChoice.delete(key)
    saveCustomState()
  }

  /*
   * 自定义回答的"输入内容 + 是否选中"落到 localStorage:
   * 只存内存的话刷新后输入过的内容与"选中自定义但还没写"的意图都会丢,
   * 界面会退回宿主预选的推荐项。按复合键存, 最多保留 64 个调用; 旧版裸 callId 条目忽略。
   */
  const loadCustomState = (): void => {
    try {
      const raw = window.localStorage.getItem(CUSTOM_STATE_STORAGE_KEY)
      if (raw === null) return
      const parsed = JSON.parse(raw) as Record<string, { text?: Record<string, string>; choice?: Record<string, boolean>; session?: string; call?: string }>
      if (parsed === null || typeof parsed !== 'object') return
      for (const [storedKey, entry] of Object.entries(parsed)) {
        if (entry === null || typeof entry !== 'object') continue
        /* 新格式显式记下会话与调用, 旧版裸 callId 条目没有会话信息, 一律忽略 */
        if (typeof entry.session !== 'string' || typeof entry.call !== 'string') continue
        const key = callKey(entry.session, entry.call)
        if (storedKey !== key) continue
        if (entry.text !== undefined && entry.text !== null) {
          const map = new Map<number, string>()
          for (const [key, value] of Object.entries(entry.text)) {
            const index = Number(key)
            if (Number.isInteger(index) && index >= 0 && typeof value === 'string' && value !== '') map.set(index, value)
          }
          if (map.size > 0) typedCustom.set(key, map)
        }
        if (entry.choice !== undefined && entry.choice !== null) {
          const map = new Map<number, boolean>()
          for (const [key, value] of Object.entries(entry.choice)) {
            const index = Number(key)
            if (Number.isInteger(index) && index >= 0 && typeof value === 'boolean') map.set(index, value)
          }
          if (map.size > 0) customChoice.set(key, map)
        }
      }
    } catch {
      /* 存储不可用或内容损坏时按空状态工作 */
    }
  }

  const saveCustomState = (): void => {
    try {
      const out: Record<string, { session: string; call: string; text: Record<string, string>; choice: Record<string, boolean> }> = {}
      const ids = new Set<string>([...typedCustom.keys(), ...customChoice.keys()])
      let kept = 0
      for (const key of ids) {
        if (kept >= MAX_CUSTOM_STATE_CALLS) break
        const split = key.indexOf('\n')
        if (split < 0) continue
        kept += 1
        const text: Record<string, string> = {}
        for (const [index, value] of typedCustom.get(key) ?? []) text[String(index)] = value
        const choice: Record<string, boolean> = {}
        for (const [index, value] of customChoice.get(key) ?? []) choice[String(index)] = value
        out[key] = { session: key.slice(0, split), call: key.slice(split + 1), text, choice }
      }
      window.localStorage.setItem(CUSTOM_STATE_STORAGE_KEY, JSON.stringify(out))
    } catch {
      /* 配额或隐私模式下写不进去就只保留内存状态 */
    }
  }

  loadCustomState()

  /*
   * 判断这一题当前选中的是不是「自定义回答」。
   * 首选插件记下的显式状态; 没有显式状态时(刷新后或首次见到)只能按宿主状态推断:
   * 一个预设选项都没选中、但输入框里有内容, 才算自定义。推断态与用户点过按钮的
   * 显式态在界面上表现一致, 区别只在点击语义(见自定义按钮分支)。
   */
  const resolveCustomChoice = (key: string, index: number, card?: HTMLElement): 'custom' | 'option' => {
    const explicit = customChoice.get(key)?.get(index)
    if (explicit !== undefined) return explicit ? 'custom' : 'option'
    if (card === undefined) return 'option'
    const question = projectedQuestions.get(key)?.[index]
    const selected = readSelected(card, question)
    const custom = readCustom(card)
    return selected.length === 0 && custom.trim() !== '' ? 'custom' : 'option'
  }

  /*
   * 把「是否选中自定义」写进草稿: 单选的两条路互斥 ——
   * 选中自定义时 selected 必须为空且带上内容; 选中预设项时 custom 必须为空。
   * 这样宿主持久化草稿里残留的自定义内容不会在选中预设项时继续算数。
   */
  const applyCustomChoice = (items: DraftItem[], key: string): DraftItem[] => {
    const choices = customChoice.get(key)
    const typed = typedCustom.get(key)
    if (choices === undefined && typed === undefined) return items
    return items.map((item, index) => {
      const question = projectedQuestions.get(key)?.[index]
      /* 多选题里自定义与选项可以并存, 保持宿主口径 */
      if (question?.multiSelect === true) return item
      const explicit = choices?.get(index)
      /*
       * 没有显式选择状态、也拿不到题目元信息时(投影缺失或 PTC 子调用尚未入投影),
       * 无法确认是不是单选, 一律不动 —— 否则多选题会被按单选互斥清空已选项。
       */
      if (explicit === undefined && question === undefined) return item
      /* 明确跳过时不能把保留的自定义内容塞回去, 否则"跳过"会被算成一次作答 */
      if (item.skipped) return { ...item, custom: '' }
      const typedText = typed?.get(index)
      const custom = explicit ?? (item.selected.length === 0 && (typedText ?? item.custom).trim() !== '')
      if (custom) return { ...item, selected: [], custom: typedText ?? item.custom }
      return { ...item, custom: '' }
    })
  }

  /*
   * 把文本写进宿主输入框并触发 React 的 onChange。
   * 直接赋值会被 React 的受控值覆盖回去, 必须走原型上的原生 setter 再派发 input 事件。
   */
  const writeField = (field: HTMLTextAreaElement | HTMLInputElement, value: string): void => {
    const prototype = field instanceof HTMLTextAreaElement ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype
    const setter = Object.getOwnPropertyDescriptor(prototype, 'value')?.set
    if (setter === undefined) field.value = value
    else setter.call(field, value)
    field.dispatchEvent(new Event('input', { bubbles: true }))
  }

  /*
   * 写两次: 先写一个与当前值不同的占位, 再写目标值。
   * React 的受控输入对"值没变"的 input 事件会去重, 同值写入不会触发 onChange,
   * 而宿主只有真的收到一次 onChange 才会把单选的 selected 清空。
   */
  const writeFieldWithChange = (field: HTMLTextAreaElement | HTMLInputElement, value: string): void => {
    const sentinel = field.value === ' ' ? '' : ' '
    writeField(field, sentinel)
    writeField(field, value)
  }

  /* 宿主是否还选中着某个预设选项(排除插件自绘按钮) */
  const hostHasCheckedOption = (card: HTMLElement): boolean =>
    Array.from(card.querySelectorAll('button[role="radio"][aria-checked="true"]')).some(
      (button) => !button.classList.contains(CUSTOM_RADIO_CLASS),
    )

  /* 取当前卡片这一题的自定义输入框 */
  const customFieldOf = (card: HTMLElement): HTMLTextAreaElement | HTMLInputElement | undefined => {
    const row = card.querySelector(CUSTOM_ROW_SELECTOR)
    if (!(row instanceof HTMLElement)) return undefined
    const field = row.querySelector(CARD_INPUT_SELECTOR)
    return field instanceof HTMLTextAreaElement || field instanceof HTMLInputElement ? field : undefined
  }

  /*
   * 在单选题的自定义输入框左侧挂一枚与预设选项同地位的单选按钮, 并在内容被保留时给出提示。
   * 宿主的左侧标号只是装饰(aria-hidden), 换成可点的按钮后界面上只有一个标记。
   */
  /* 宿主把卡片里所有输入控件都禁用时视为只读(历史/已结算卡片) */
  const isReadOnlyCard = (card: HTMLElement): boolean => {
    const fields = Array.from(card.querySelectorAll<HTMLTextAreaElement | HTMLInputElement>(CARD_INPUT_SELECTOR))
    return fields.length > 0 && fields.every((field) => field.disabled)
  }

  /* 撤掉插件在这张卡片上插的自定义选择控件(关闭增强、卸载、切换题型的公共路径) */
  const removeCustomChoiceUI = (card: HTMLElement): void => {
    const row = card.querySelector(CUSTOM_ROW_SELECTOR)
    for (const element of Array.from(
      card.querySelectorAll('button.' + CUSTOM_RADIO_CLASS + ', button.' + CUSTOM_HINT_CLASS),
    )) {
      element.remove()
    }
    /* 撤按钮与还原宿主标号必须是原子的: 只撤按钮会留下一个没有标号的自定义行 */
    if (row instanceof HTMLElement) {
      for (const marker of Array.from(row.querySelectorAll('span[aria-hidden="true"]'))) {
        if (marker instanceof HTMLElement) marker.classList.remove(HIDDEN_CONTROL_CLASS)
      }
    }
    card.classList.remove(CUSTOM_CHOICE_CLASS)
  }

  const ensureCustomChoiceUI = (card: HTMLElement, identity: CardIdentity): void => {
    /*
     * 只有「增强开着 + 单选 + 未超时未交还」的卡片才挂自定义选择控件。
     * 其余情况(多选页、只读/已结算卡片、运行中关掉增强)必须把先前插进去的节点撤掉:
     * 宿主两套变体共用同一批 DOM 节点, 留下的按钮会出现在多选页或历史卡片上。
     */
    const usable = options().cardEnhancements !== false
      && card.querySelector('[role="radiogroup"]') !== null
      && card.querySelector(CUSTOM_ROW_SELECTOR) instanceof HTMLElement
      /* 已交还宿主的卡片由宿主原版路径接管, 不再挂插件控件 */
      && !passive.has(callKey(identity.sessionId, identity.callId))
      /*
       * 已超时的卡片一律不挂: allow 模式不锁卡, 用户重开的卡片会照常通过活性判据,
       * 而扫描与事件两条链路都会走到这里, 只在扫描侧加门会让按钮闪进闪出,
       * 点中它还会改写宿主输入框。
       */
      && !timedOut.has(callKey(identity.sessionId, identity.callId))
      /* 只读/已结算卡片: 宿主把输入框全部禁用, 没有可作答的地方 */
      && !isReadOnlyCard(card)
    if (!usable) {
      removeCustomChoiceUI(card)
      return
    }
    const row = card.querySelector(CUSTOM_ROW_SELECTOR)
    const field = customFieldOf(card)
    if (!(row instanceof HTMLElement) || field === undefined) {
      removeCustomChoiceUI(card)
      return
    }
    let radio = row.querySelector<HTMLButtonElement>('button.' + CUSTOM_RADIO_CLASS)
    if (!(radio instanceof HTMLButtonElement)) {
      radio = document.createElement('button')
      radio.type = 'button'
      radio.className = CUSTOM_RADIO_CLASS
      radio.setAttribute('role', 'radio')
      /*
       * 插到自定义行里、输入框外层容器(宿主 AnswerField 的 div.field)之前。
       * 宿主的 div.field 是单格 grid, 把按钮插进去会和文字叠在同一格里。
       */
      const anchor = field.parentElement !== null && field.parentElement !== row ? field.parentElement : field
      /* 锚点必须是 row 的直接子节点, 否则 insertBefore 会抛 NotFoundError 打断整轮扫描 */
      if (anchor.parentElement === row) row.insertBefore(radio, anchor)
      else row.appendChild(radio)
    }
    /* 宿主那个纯装饰标号只在插件按钮挂上之后才隐藏, 避免两头落空 */
    for (const marker of Array.from(row.querySelectorAll('span[aria-hidden="true"]'))) {
      if (marker instanceof HTMLElement) marker.classList.add(HIDDEN_CONTROL_CLASS)
    }
    const index = readProgress(card)?.index ?? 0
    const key = callKey(identity.sessionId, identity.callId)
    const mode = resolveCustomChoice(key, index, card)
    radio.setAttribute('aria-checked', mode === 'custom' ? 'true' : 'false')
    const label = pick(CUSTOM_RADIO_LABEL_ZH, CUSTOM_RADIO_LABEL_EN)
    if (radio.title !== label) radio.title = label
    if (radio.getAttribute('aria-label') !== label) radio.setAttribute('aria-label', label)
    card.classList.toggle(CUSTOM_CHOICE_CLASS, mode === 'custom')
    const typed = typedCustomAt(key, index)
    const showHint = mode === 'option' && typed !== undefined && typed.trim() !== ''
    let hint: HTMLButtonElement | null = null
    const sibling = row.nextElementSibling
    if (sibling instanceof HTMLButtonElement && sibling.classList.contains(CUSTOM_HINT_CLASS)) hint = sibling
    if (!showHint) {
      if (hint !== null) hint.remove()
      return
    }
    if (!(hint instanceof HTMLButtonElement)) {
      hint = document.createElement('button')
      hint.type = 'button'
      hint.className = CUSTOM_HINT_CLASS
      row.insertAdjacentElement('afterend', hint)
    }
    const customText = typed ?? ''
    const customShown = customText.length > 80 ? customText.slice(0, 80) + '…' : customText
    const text = pick(CUSTOM_HINT_ZH, CUSTOM_HINT_EN).replace('{text}', () => customShown)
    if (hint.textContent !== text) hint.textContent = text
    /* 完整原文放 title, 按钮名不因长文变成一整段 */
    if (hint.title !== customText) hint.title = customText
  }

  /* 记下复合键最近一次被投影或界面看到的时间 */
  const rememberCallSession = (identity: CardIdentity): void => {
    callTouchedAt.set(callKey(identity.sessionId, identity.callId), Date.now())
  }

  /* 所有登记过状态的复合键, 供结算后统一回收 */
  const knownCallIds = (): string[] => {
    const ids = new Set<string>()
    for (const id of handled) ids.add(id)
    for (const id of timedOut) ids.add(id)
    for (const id of settledModes.keys()) ids.add(id)
    for (const id of passive) ids.add(id)
    for (const id of syncUnavailable) ids.add(id)
    for (const id of drafts.keys()) ids.add(id)
    for (const id of lastDrafts.keys()) ids.add(id)
    for (const id of deadlines.keys()) ids.add(id)
    for (const id of paused.keys()) ids.add(id)
    for (const id of deferred.keys()) ids.add(id)
    /* 回执映射也可能只剩这些键: 纳入清理范围, 免得留下无界残留 */
    for (const id of draftSyncFailures.keys()) ids.add(id)
    for (const id of draftTooLarge.keys()) ids.add(id)
    for (const id of draftTooLargeAt.keys()) ids.add(id)
    for (const id of interrupted.keys()) ids.add(id)
    for (const id of badCallIdWarned.keys()) ids.add(id)
    /* 选项交互按调用登记, 也可能只剩它自己: 不纳入清理就会在关闭卡片增强时一直留着 */
    for (const id of optionInteractions.keys()) ids.add(id)
    /* 自定义回答的保留内容与选择状态同理: 只剩它们自己时也要能被回收 */
    for (const id of typedCustom.keys()) ids.add(id)
    for (const id of customChoice.keys()) ids.add(id)
    return [...ids]
  }

  /*
   * 回收一个已结算调用的瞬态, 避免长会话里无限累积。
   * 草稿快照要留下: 气泡按钮靠它展示只读悬浮卡片, 结算后就抹掉等于把入口一起删了。
   */
  const forgetCall = (callId: string): void => {
    forgotten.add(callId)
    /* 与其它状态表同一容量口径: 只增不减会随长会话累积 */
    while (forgotten.size > MAX_CLIENT_CALL_STATES) {
      const oldest = forgotten.values().next()
      if (oldest.done) break
      forgotten.delete(oldest.value)
    }
    /*
     * 这里不动 panelState 的收起记录: 投影在会话重绑的瞬间可能给出空的 active,
     * 按它回收会把正在压制的记录一起删掉, 卡片随即被宿主重新发布并弹开。
     * 收起记录由 panel-state 自己按卡片消失(closed)与 TTL, 容量上限回收。
     */
    autoInfiniteAttempted.delete(callId)
    handled.delete(callId)
    timedOut.delete(callId)
    settledModes.delete(callId)
    passive.delete(callId)
    syncUnavailable.delete(callId)
    deadlines.delete(callId)
    paused.delete(callId)
    deferred.delete(callId)
    draftSyncFailed.delete(callId)
    draftSyncFailures.delete(callId)
    draftReportedAt.delete(callId)
    draftIgnored.delete(callId)
    projectedCounts.delete(callId)
    projectedQuestions.delete(callId)
    optionInteractions.delete(callId)
    callActive.delete(callId)
    seenLive.delete(callId)
    callTouchedAt.delete(callId)
    draftTooLarge.delete(callId)
    draftTooLargeAt.delete(callId)
    interrupted.delete(callId)
    badCallIdWarned.delete(callId)
    clearCustomState(callId)
    /*
     * lastDrafts 故意不在这里清: 提问被外层预算中止时这一轮根本不会进投影,
     * forgetCall 之后工具行仍停在失败态, 草稿要靠这份实时副本搬成只读气泡。
     * 容量由 pruneDrafts 兜底, 正常提交的那条在点击提交时已经删掉。
     */
  }

  /*
   * 清理长会话里的残留登记。
   * 一个调用离开 active 之后再没被看到时, handled/timedOut 之类的登记会一直留着;
   * 按最近打点时间淘汰, 并按容量兜底淘汰最旧的。
   */
  const pruneCallStates = (): void => {
    const now = Date.now()
    for (const [callId, touchedAt] of callTouchedAt) {
      if (now - touchedAt <= CALL_STATE_TTL_MS) continue
      forgetCall(callId)
    }
    while (callTouchedAt.size > MAX_CLIENT_CALL_STATES) {
      let oldestId: string | undefined
      let oldestAt = Number.POSITIVE_INFINITY
      for (const [callId, touchedAt] of callTouchedAt) {
        if (touchedAt >= oldestAt) continue
        oldestAt = touchedAt
        oldestId = callId
      }
      if (oldestId === undefined) break
      forgetCall(oldestId)
    }
    /*
     * 告警去重集合按会话登记, 而投影面长期缺失时这些会话既不在订阅表也不在轮询表里,
     * 回收路径碰不到它们; 这里按容量兜底, 避免长会话里只增不减。
     */
    for (const warned of [subscribeWarned, evaluateWarned]) {
      while (warned.size > MAX_SESSION_SUBSCRIPTIONS * 8) {
        const oldest = warned.keys().next()
        if (oldest.done) break
        warned.delete(oldest.value)
      }
    }
  }

  /* 草稿快照只保留最近若干条, 防止长时间使用后无限增长 */
  const pruneDrafts = (): void => {
    while (drafts.size > MAX_KEPT_DRAFTS) {
      const oldest = drafts.keys().next()
      if (oldest.done) break
      drafts.delete(oldest.value)
    }
    while (lastDrafts.size > MAX_KEPT_DRAFTS) {
      const oldest = lastDrafts.keys().next()
      if (oldest.done) break
      lastDrafts.delete(oldest.value)
    }
  }
  /* 当前打开的只读草稿悬浮卡片 */
  let panel: HTMLElement | undefined
  /* 悬浮卡片锚定的气泡按钮 */
  let panelAnchor: HTMLElement | undefined

  /* 当前生效的插件配置 */
  const options = (): AdapterOptions => source.getOptions()

  /*
   * 超时后是否保留宿主的再次回答入口。
   * allow: 卡片照旧撤座收起, 但保留宿主「回答」入口与等待文案,
   * 用户重开的卡片保持可作答, 补交的答复由宿主的晚回复通道作为一条用户消息送达;
   * block: 收起卡片并藏掉宿主入口, 收起记录不因 reveal 放行。
   */
  const keepsLateAnswer = (): boolean => allowsLateAnswer(options().lateAnswer)

  /* 单个调用结算时生效的作答模式; 尚未结算的调用按当前配置 */
  const keepsLateAnswerFor = (key: string): boolean => settledModes.get(key) ?? keepsLateAnswer()

  /*
   * 把卡片增强开关同步成 documentElement 上的类名: 单选选中底色等静态样式按它门控,
   * 关闭卡片增强后这些装饰不出现。只有明确读到 false 才按关闭处理,
   * 读不到宿主配置时会退回 schema 默认值(true), 否则一次读取失败就会把装饰全部关掉。
   */
  const syncEnhancementsClass = (): void => {
    document.documentElement.classList.toggle(CARD_ENHANCEMENTS_CLASS, options().cardEnhancements !== false)
  }

  /*
   * 「问答自动无限等待」常开开关的状态。
   * 存在 localStorage 里: 这是用户对后续所有提问的长期选择, 刷新后不该回到默认。
   * 存储不可用时退化为本次页面有效。
   */
  /*
   * 卸载标志: 卸载后仍然可能有在途的通道回执, 它们若继续改 DOM 会把自绘控件重新插回宿主界面,
   * 而那时事件监听已经撤掉, 残留控件点了也没有反应。所有异步回执都先看这个标志。
   */
  let disposed = false
  let autoInfinite = readAutoInfinite()

  /*
   * 常开开关定位失败的告警: 每轮扫描都会在同一处落空, 按原因只报一次,
   * 不能每秒刷一条同样的日志。
   */
  const autoInfiniteWarned = new Set<string>()

  /* 每次调用只尝试自动接管一次, 免得通道报错后每秒重试一次 */
  const autoInfiniteAttempted = new Set<string>()

  /* 每个调用最近一次上报草稿的时间, 避免每次扫描都发一次请求 */
  const draftReportedAt = new Map<string, number>()
  /*
   * 服务端回执 ignored 表示它收下了请求却没有可用登记, 这份快照不会有人取走,
   * 记下来之后短时间内不再为该调用上报, 免得每秒发一个注定无人取走的请求。
   *
   * 不能永久记住: 服务端登记会被热替换或重启清空, 那时活跃提问的草稿会全部收到
   * ignored, 永久记住等于让这些提问此后再也不上报, 草稿全部丢失。
   * 登记恢复后超过这个时长就重新尝试。
   */
  const DRAFT_IGNORED_RETRY_MS = 30_000
  const draftIgnored = new Map<string, number>()

  /* 倒计时文案, 暂停态与运行态分开 */
  const countdownText = (remainingMs: number, isPaused: boolean): string => {
    const seconds = Math.max(0, Math.ceil(remainingMs / 1000))
    const template = isPaused
      ? pick(COUNTDOWN_PAUSED_TEXT_ZH, COUNTDOWN_PAUSED_TEXT_EN)
      : pick(COUNTDOWN_TEXT_ZH, COUNTDOWN_TEXT_EN)
    return template.replace('{seconds}', String(seconds))
  }

  /* 在卡片右上角确保插件自绘倒计时存在 */
  const ensureCountdown = (card: HTMLElement, key: string): HTMLElement | undefined => {
    const actions = card.querySelector(HEADER_ACTIONS_SELECTOR)
    if (!(actions instanceof HTMLElement)) return undefined
    const selector = '[' + COUNTDOWN_ATTRIBUTE + ']'
    const found = actions.querySelector(selector)
    if (found instanceof HTMLElement && found.getAttribute(COUNTDOWN_ATTRIBUTE) === key) return found
    if (found instanceof HTMLElement) found.remove()
    const element = document.createElement('span')
    element.setAttribute(COUNTDOWN_ATTRIBUTE, key)
    actions.insertBefore(element, actions.firstChild)
    return element
  }

  /* 插不进自绘倒计时只告警一次: 每轮扫描都会在同一处落空, 不能每秒刷一条同样的日志 */
  let countdownWarned = false
  const warnCountdownOnce = (): void => {
    if (countdownWarned) return
    countdownWarned = true
    console.warn(
      '[question-timeout-protection] 卡片右上角找不到操作区, 无法插入倒计时, 这张卡片保持宿主原样',
    )
  }

  /* 在倒计时右侧确保「无限等待」按钮存在 */
  const ensureInfiniteButton = (card: HTMLElement, countdown: HTMLElement | undefined): HTMLElement | undefined => {
    const actions = card.querySelector(HEADER_ACTIONS_SELECTOR)
    if (!(actions instanceof HTMLElement)) return undefined
    const selector = 'button.' + INFINITE_BUTTON_CLASS
    const found = actions.querySelector(selector)
    if (found instanceof HTMLElement) return found
    const button = document.createElement('button')
    button.type = 'button'
    button.className = INFINITE_BUTTON_CLASS
    if (countdown !== undefined && countdown.parentElement === actions) {
      actions.insertBefore(button, countdown.nextSibling)
    } else {
      actions.insertBefore(button, actions.firstChild)
    }
    return button
  }

  /* 常开开关定位失败按原因告警一次: 每轮扫描都在同一处落空, 不能每秒刷一条同样的日志 */
  const warnAutoInfiniteOnce = (reason: string, message: string): void => {
    if (autoInfiniteWarned.has(reason)) return
    autoInfiniteWarned.add(reason)
    console.warn('[question-timeout-protection] ' + message)
  }

  /* 把元素提升到工具栏的直接子节点, 作为开关的插入锚点 */
  const directChildOf = (element: HTMLElement, host: HTMLElement): HTMLElement | undefined => {
    let anchor: HTMLElement = element
    while (anchor.parentElement !== null && anchor.parentElement !== host) anchor = anchor.parentElement
    return anchor.parentElement === host ? anchor : undefined
  }

  /*
   * 定位常开开关的宿主容器与插入锚点, 按三级兜底:
   * 1. 按模型选择控件的无障碍标签找到触发按钮, 开关插在它所在的模型选择块之前;
   * 2. 标签与宿主对不上时, 退到会话容器里的工具栏容器, 按结构取最后一个子节点(模型选择插槽)作锚点;
   * 3. 工具栏不在会话容器里时, 才在全文档范围找, 并跳过属于其它会话的工具栏。
   * 每一级落空都留一条可诊断的日志, 不再让开关静默消失。
   */
  const locateAutoInfiniteAnchor = (
    container: HTMLElement,
  ): { host: HTMLElement; anchor: HTMLElement | undefined } | undefined => {
    const sessionId = container.getAttribute('data-conversation-session')
    /* 结构锚点取工具栏最后一个元素子节点: 宿主 standardControls 的最后一项就是模型选择插槽 */
    const structuralAnchor = (host: HTMLElement): HTMLElement | undefined => {
      const last = host.lastElementChild
      return last instanceof HTMLElement ? last : undefined
    }
    const fromTrigger = (
      trigger: HTMLElement,
    ): { host: HTMLElement; anchor: HTMLElement | undefined } | undefined => {
      const controls = trigger.closest(COMPOSER_CONTROLS_SELECTOR)
      const host = controls instanceof HTMLElement ? controls : trigger.parentElement
      if (!(host instanceof HTMLElement)) return undefined
      return { host, anchor: directChildOf(trigger, host) ?? structuralAnchor(host) }
    }
    const trigger = container.querySelector(MODEL_SELECTOR_BUTTON)
    if (trigger instanceof HTMLElement) {
      const located = fromTrigger(trigger)
      if (located !== undefined) return located
      warnAutoInfiniteOnce(
        'trigger',
        '找到了模型选择控件, 但它不在可插入的工具栏里, 「问答自动无限等待」开关改用工具栏容器内的结构定位',
      )
    }
    const controls = container.querySelector(COMPOSER_CONTROLS_SELECTOR)
    if (controls instanceof HTMLElement) {
      warnAutoInfiniteOnce(
        'fallback',
        '工具栏里暂时没有模型选择控件(尚未挂载或无障碍标签不符), 「问答自动无限等待」开关改用容器内的结构定位',
      )
      return { host: controls, anchor: structuralAnchor(controls) }
    }
    for (const candidate of Array.from(document.querySelectorAll(COMPOSER_CONTROLS_SELECTOR))) {
      if (!(candidate instanceof HTMLElement)) continue
      const owner = candidate.closest(SESSION_CONTAINER_SELECTOR)
      /* 多会话界面下不把开关挂到别的会话的工具栏上 */
      if (
        sessionId !== null
        && owner instanceof HTMLElement
        && owner.getAttribute('data-conversation-session') !== sessionId
      ) {
        continue
      }
      warnAutoInfiniteOnce('document', '会话容器里没有工具栏, 「问答自动无限等待」开关已退回全文档范围定位')
      const scoped = candidate.querySelector(MODEL_SELECTOR_BUTTON)
      if (scoped instanceof HTMLElement) {
        const located = fromTrigger(scoped)
        if (located !== undefined) return located
      }
      return { host: candidate, anchor: structuralAnchor(candidate) }
    }
    warnAutoInfiniteOnce(
      'missing',
      '定位不到模型选择控件与工具栏容器, 「问答自动无限等待」开关未渲染, 请核对宿主 DOM 结构',
    )
    return undefined
  }

  /*
   * 「问答自动无限等待」常开开关: 放在对话框模型选择控件左侧。
   * 开启后每次提问都自动进入无限等待, 关闭后回到插件默认的计时行为。
   * 锚点定位见 locateAutoInfiniteAnchor, 宿主重渲染后被移除时由下一轮扫描补回。
   */
  const ensureAutoInfiniteButtonIn = (container: HTMLElement): void => {
    const located = locateAutoInfiniteAnchor(container)
    if (located === undefined) return
    const { host, anchor } = located
    const existing = host.querySelector('button.' + AUTO_INFINITE_BUTTON_CLASS)
    let button: HTMLButtonElement
    if (existing instanceof HTMLButtonElement) {
      button = existing
      /* 锚点就是自己时不能插到自己前面; 位置已经正确时也不重复移动 */
      if (anchor !== undefined && anchor !== button && button.nextElementSibling !== anchor) {
        anchor.insertAdjacentElement('beforebegin', button)
      }
    } else {
      button = document.createElement('button')
      button.type = 'button'
      button.className = AUTO_INFINITE_BUTTON_CLASS
      if (anchor === undefined) host.appendChild(button)
      else anchor.insertAdjacentElement('beforebegin', button)
    }
    button.setAttribute(AUTO_INFINITE_STATE_ATTRIBUTE, autoInfinite ? AUTO_INFINITE_STATE_ON : AUTO_INFINITE_STATE_OFF)
    button.setAttribute('aria-pressed', autoInfinite ? 'true' : 'false')
    button.title = pick(AUTO_INFINITE_TITLE_ZH, AUTO_INFINITE_TITLE_EN)
    const label = pick(AUTO_INFINITE_LABEL_ZH, AUTO_INFINITE_LABEL_EN)
    const state = autoInfinite
      ? pick(AUTO_INFINITE_ON_TEXT_ZH, AUTO_INFINITE_ON_TEXT_EN)
      : pick(AUTO_INFINITE_OFF_TEXT_ZH, AUTO_INFINITE_OFF_TEXT_EN)
    const text = label + ' · ' + state
    if (button.textContent !== text) button.textContent = text
  }

  const ensureAutoInfiniteButton = (containers: HTMLElement[] = sessionContainers()): void => {
    /*
     * 卡片增强关掉时没有倒计时与「无限等待」按钮, 自动冻结又走装饰那条链路,
     * 留着这个开关只会让人以为已经开启; 「无限等待」本身关掉时同理。
     * 只有明确读到 false 才移除: 读不到宿主配置时会退回 schema 默认值(true),
     * 若按假值处理, 一次配置读取失败就会把用户打开的开关静默摘掉。
     */
    /*
     * 界面语言不是中文或英文时必须移除: 自动冻结依赖读取宿主倒计时,
     * 而这些语言的宿主文案插件认不出来, 开关会渲染出来却永远不生效。
     */
    if (
      options().infiniteWait === false
      || options().cardEnhancements === false
      || !isRecognisedLocale()
    ) {
      const roots = containers.length > 0 ? containers : [document]
      for (const root of roots) {
        for (const element of Array.from(root.querySelectorAll('button.' + AUTO_INFINITE_BUTTON_CLASS))) {
          element.remove()
        }
      }
      return
    }
    /*
     * 每个会话容器各挂一个开关: 全局 querySelector 在多会话界面下会挂到别的对话框工具栏上。
     * 页面上还没有会话容器时退回整个文档, 否则新会话页面会一直没有这个开关。
     */
    const targets = containers.length > 0 ? containers : [document.documentElement]
    for (const container of targets) ensureAutoInfiniteButtonIn(container)
  }

  /* 切换常开开关: 开启后立刻把已在等待的提问也切到无限等待 */
  const toggleAutoInfinite = (): void => {
    autoInfinite = !autoInfinite
    writeAutoInfinite(autoInfinite)
    ensureAutoInfiniteButton()
    if (autoInfinite) scan()
    /*
     * 关闭时不动已经暂停的提问: 服务端已经按「无限等待」登记, 单方面恢复倒计时
     * 会让界面显示到期而模型那边还在等, 两边对不上。这些提问由用户提交结束。
     */
  }

  /* 隐藏宿主自带的倒计时与等待状态文本, 由插件自绘 */
  const hideHostWaitStatus = (card: HTMLElement): void => {
    for (const element of Array.from(card.querySelectorAll(WAIT_STATUS_SELECTOR))) {
      if (!(element instanceof HTMLElement)) continue
      /* 自动拒绝是宿主施加的阻塞截止时间, 与插件自绘倒计时并存时也必须保持可见 */
      const text = (element.textContent ?? '').trim()
      if (HOST_AUTO_REJECT_PATTERNS.some((pattern) => pattern.test(text))) continue
      element.classList.add(HIDDEN_CONTROL_CLASS)
    }
  }

  /* 隐藏宿主的收起/展开开关与「慢慢回答」按钮 */
  const hideHostControls = (card: HTMLElement): void => {
    for (const element of Array.from(card.querySelectorAll(CARD_BUTTON_SELECTOR))) {
      const label = element.getAttribute('aria-label') ?? element.getAttribute('title') ?? ''
      if (COLLAPSE_CONTROL_LABELS.includes(label)) {
        element.classList.add(HIDDEN_CONTROL_CLASS)
        continue
      }
      if (TAKE_TIME_TEXTS.includes(element.textContent?.trim() ?? '')) element.classList.add(HIDDEN_CONTROL_CLASS)
    }
  }

  /*
   * 把卡片还原成宿主原样: 撤销插件加的隐藏类, 移除自绘倒计时与「无限等待」按钮。
   * 交还宿主时(兜底关闭或通道不可用)用得上, 那时卡片保持可继续作答。
   * 这里只撤插件加过的类与节点; 收起记录由 panel-state 自己回收。
   */
  const restoreCard = (card: HTMLElement): void => {
    /* 收起时隐藏类加在卡片根节点自身, querySelectorAll 不含自身, 必须单独清一次 */
    card.classList.remove(HIDDEN_CONTROL_CLASS)
    for (const element of Array.from(card.querySelectorAll('.' + HIDDEN_CONTROL_CLASS))) {
      element.classList.remove(HIDDEN_CONTROL_CLASS)
    }
    /* 按文案隐藏的节点带自有标记, 还原时一并清掉, 免得下次复判拿不到依据 */
    for (const element of Array.from(card.querySelectorAll('[' + HIDDEN_WAIT_ATTRIBUTE + ']'))) {
      element.removeAttribute(HIDDEN_WAIT_ATTRIBUTE)
    }
    for (const element of Array.from(
      card.querySelectorAll('[' + COUNTDOWN_ATTRIBUTE + '], button.' + INFINITE_BUTTON_CLASS),
    )) {
      element.remove()
    }
    /* 自定义选择的单选按钮、提示与根类名也要一并撤掉 */
    removeCustomChoiceUI(card)
  }

  /*
   * 带还原指纹的还原: 历史卡片每轮扫描仍会被看到, 重复还原只是白遍历一遍节点。
   * 指纹由卡片 key 与收尾状态(已超时/已交还)组成, 状态变化或宿主换节点/换 key 时
   * 指纹不匹配, 还原会重跑; 状态不变时跳过, 收起类名不会被反复摘掉。
   * extra 用于区分到期未结算这类临时状态, 避免结算后还原被指纹挡住。
   */
  const restoredCards = new WeakMap<HTMLElement, string>()
  const restoreCardOnce = (card: HTMLElement, key: string, extra = ''): void => {
    const identity = parseCardKey(card.getAttribute('data-question-key'))
    const stateKey = identity === undefined ? undefined : callKey(identity.sessionId, identity.callId)
    const state = (stateKey !== undefined && timedOut.has(stateKey) ? 't' : '')
      + (stateKey !== undefined && passive.has(stateKey) ? 'p' : '')
    const signature = key + ':' + state + ':' + extra
    if (restoredCards.get(card) === signature) return
    restoreCard(card)
    restoredCards.set(card, signature)
  }

  /*
 * 按文案隐藏宿主的等待状态提示: 宿主可能把「会一直等你回答」「已继续工作, 仍可回答」
 * 渲染在类名不匹配的容器里, 只靠类名后缀会漏掉, 插件接管后必须一并藏起来。
 */
function hideHostWaitText(root: HTMLElement): void {
  for (const element of Array.from(root.querySelectorAll('span, div'))) {
    if (!(element instanceof HTMLElement)) continue
    if (element.hasAttribute(COUNTDOWN_ATTRIBUTE) || element.querySelector('button') !== null) continue
    const text = (element.textContent ?? '').trim()
    if (text === '' || text.length > 40) continue
    if (!HOST_WAIT_PATTERNS.some((pattern) => text.includes(pattern))) continue
    element.classList.add(HIDDEN_CONTROL_CLASS)
    element.setAttribute(HIDDEN_WAIT_ATTRIBUTE, '')
  }
}

/* 装饰一张提问卡片: 倒计时、无限等待按钮、宿主控件隐藏、超时收起 */
  const decorateCard = (card: HTMLElement, identity: CardIdentity): void => {
    /*
     * 先打点再看分支: 交还宿主的卡片会一直留在界面上, 若在它上面提前返回,
     * 这轮调用的登记就会被当成"很久没出现"的残留清掉, 卡片随后被重新装饰。
     */
    rememberCallSession(identity)
    const key = callKey(identity.sessionId, identity.callId)
    /*
     * 界面语言不是中文或英文时不挂任何装饰: 宿主控件的识别标签只有中英两套,
     * 读不到倒计时就登记不了截止时间, 倒计时与「无限等待」只会以英文出现却不起作用,
     * 界面语言热切换后还会留下残留控件。超时收尾由 panelState 独立处理,
     * 这里提前返回不影响该收的卡片被撤座。
     */
    if (!isRecognisedLocale()) {
      /*
       * 界面语言热切换到插件不认识的语言时, 先把已经插上去的装饰撤掉并还原宿主控件,
       * 否则冻结的倒计时与隐藏的等待文案会一直留在卡片上。
       */
      restoreCardOnce(card, QUESTION_CARD_KEY_PREFIX + identity.sessionId + ':' + identity.callId, 'locale')
      return
    }
    /* 已交还宿主的调用不挂装饰, 卡片保持宿主原样 */
    if (passive.has(key)) return
    /*
     * allow 模式下已超时的卡片不再挂任何装饰: 倒计时与「无限等待」都已失效,
     * 继续走下面的装饰分支会把宿主的「已继续工作, 仍可回答」与收起控件一并藏掉,
     * 用户重开的卡片也就不能作答了。
     */
    if (timedOut.has(key) && keepsLateAnswerFor(key)) return
    /* 首次读到的剩余时长记为插件自己的截止时间 */
    if (!deadlines.has(key) && !paused.has(key)) {
      for (const element of Array.from(card.querySelectorAll(WAIT_STATUS_SELECTOR))) {
        if (!(element instanceof HTMLElement)) continue
        const statusText = element.textContent?.trim() ?? ''
        /*
         * 暂停态下的剩余秒数不是真实到期时间, 拿它当截止时间会让自绘倒计时从暂停值开始走。
         * 但也不能就此把这次调用记成插件的「已暂停」: 宿主在用户开始编辑回答时就会切到暂停态,
         * 那时插件从没向服务端上报过「无限等待」, 工具侧计时照常到期。
         * 这里只是本轮不登记截止时间(不显示倒计时、不挂无限等待按钮), 下一轮读到真实倒计时再登记。
         */
        if (PAUSED_TEXT_PATTERNS.some((pattern) => pattern.test(statusText))) break
        const total = parseRemainingSeconds(statusText)
        if (total === undefined) continue
        deadlines.set(key, Date.now() + total * 1000)
        break
      }
    }
    const frozen = paused.get(key)
    const deadline = deadlines.get(key)
    /*
     * 插件自己的截止时间已过: 不再渲染「0秒后超时」与警示闪烁,
     * 也不再给一个上报后必然回 expired 的「无限等待」按钮。
     * 暂停态的剩余毫秒是冻结值, 不受到期判定影响。
     */
    const expired = frozen === undefined && deadline !== undefined && Date.now() >= deadline
    /*
     * 只有正在进行的提问才挂倒计时与「无限等待」: 历史提问与已结算回答的只读卡片
     * 没有宿主等待状态, 也就拿不到截止时间, 这时把插件控件一律隐藏, 并把宿主原样还原
     * (含「已继续工作, 仍可回答」提示与收起/展开控件), 不要连带宿主文案一起藏掉。
     * 已按插件截止时间到期但投影里尚无结算结果的卡片仍算 live: 它不算历史卡片,
     * 这段空窗由下面的到期分支还原宿主原样, 结算回执到达后由 panel-state 撤座收起。
     */
    const live = frozen !== undefined || deadline !== undefined
    /*
     * 常开开关打开时, 每条新提问都自动切到无限等待:
     * 与用户点「无限等待」走同一条路径(冻结倒计时 + 通知服务端继续阻塞),
     * 因此表现和手动点击完全一致, 关闭开关后新的提问恢复计时行为。
     * 每个调用只尝试一次: 通道报错时由 pauseCountdown 自己降级, 不能每秒重试。
     */
    if (
      live
      && !expired
      && autoInfinite
      && isRecognisedLocale()
      && deadline !== undefined
      && frozen === undefined
      && options().infiniteWait
      && !timedOut.has(key)
      && !syncUnavailable.has(key)
      && !draftSyncFailed.has(key)
      && !autoInfiniteAttempted.has(key)
    ) {
      autoInfiniteAttempted.add(key)
      pauseCountdown(card, identity)
      return
    }
    /*
     * 插件截止时间已过但投影还没结算这一轮: 不能把宿主的等待状态藏掉又什么都不显示,
     * 否则卡片在这段空窗里既没有超时提示也不能收起。这里撤掉插件装饰并还原宿主原样,
     * 由宿主自己的等待状态接管, 结算回执到达后由 panel-state 撤座收起。
     */
    if (expired && !timedOut.has(key)) {
      restoreCardOnce(card, key, 'expired')
      return
    }
    if (!live) {
      /*
       * 历史与只读卡片不挂插件控件, 一律还原宿主原样;
       * 已超时调用的收起由 panelState 的座位压制负责, 这里不再碰卡片。
       */
      restoreCardOnce(card, key)
      return
    }
    /* 卡片重新进入进行中状态: 清掉还原指纹, 下次退回历史态时才会重新还原 */
    restoredCards.delete(card)
    const countdown = ensureCountdown(card, key)
    if (countdown === undefined) {
      /*
       * 先把宿主藏掉再插插件控件会两头落空: 宿主容器改版时用户既看不到剩余时间,
       * 也没有「无限等待」入口, 比只少一个装饰更差。插不进去就还原宿主原样。
       */
      warnCountdownOnce()
      restoreCardOnce(card, key, 'no-countdown')
      return
    }
    hideHostWaitStatus(card)
    hideHostWaitText(card)
    hideHostControls(card)
    if (countdown !== undefined) {
      let remainingMs: number | undefined
      if (frozen !== undefined) remainingMs = frozen
      else if (deadline !== undefined) remainingMs = Math.max(0, deadline - Date.now())
      if (draftSyncFailed.has(key)) {
        /* 草稿送不到模型时给出可见提示, 用户才知道内容不会被带走 */
        const text = pick(DRAFT_SYNC_FAILED_TEXT_ZH, DRAFT_SYNC_FAILED_TEXT_EN)
        if (countdown.textContent !== text) countdown.textContent = text
        countdown.classList.remove(HIDDEN_CONTROL_CLASS, COUNTDOWN_PAUSED_CLASS)
        /* 到期但仍未结算(timedOut)时故障提示仍要可见, 只是不再附加闪烁警示类 */
        countdown.classList.toggle(COUNTDOWN_WARNING_CLASS, !expired)
      } else if (draftTooLarge.has(key)) {
        /* 内容过大与通道故障是两件事, 提示也不同, 用户才知道该删减 */
        const text = pick(DRAFT_TOO_LARGE_TEXT_ZH, DRAFT_TOO_LARGE_TEXT_EN)
        if (countdown.textContent !== text) countdown.textContent = text
        countdown.classList.remove(HIDDEN_CONTROL_CLASS, COUNTDOWN_PAUSED_CLASS)
        /* 到期但仍未结算(timedOut)时故障提示仍要可见, 只是不再附加闪烁警示类 */
        countdown.classList.toggle(COUNTDOWN_WARNING_CLASS, !expired)
      } else if (syncUnavailable.has(key)) {
        /* 通道不可达时倒计时位置显示不可用提示, 不给人「已经无限等待」的错觉 */
        const text = pick(SYNC_UNAVAILABLE_TEXT_ZH, SYNC_UNAVAILABLE_TEXT_EN)
        if (countdown.textContent !== text) countdown.textContent = text
        countdown.classList.remove(HIDDEN_CONTROL_CLASS, COUNTDOWN_PAUSED_CLASS)
        /* 到期但仍未结算(timedOut)时故障提示仍要可见, 只是不再附加闪烁警示类 */
        countdown.classList.toggle(COUNTDOWN_WARNING_CLASS, !expired)
      } else if (remainingMs === undefined || timedOut.has(key) || expired) {
        countdown.textContent = ''
        countdown.classList.add(HIDDEN_CONTROL_CLASS)
        countdown.classList.remove(COUNTDOWN_WARNING_CLASS, COUNTDOWN_PAUSED_CLASS)
      } else {
        const next = countdownText(remainingMs, frozen !== undefined)
        if (countdown.textContent !== next) countdown.textContent = next
        countdown.classList.remove(HIDDEN_CONTROL_CLASS)
        const seconds = Math.ceil(remainingMs / 1000)
        countdown.classList.toggle(
          COUNTDOWN_WARNING_CLASS,
          frozen === undefined && seconds <= options().warningSeconds,
        )
        countdown.classList.toggle(COUNTDOWN_PAUSED_CLASS, frozen !== undefined)
      }
    }

    const button = ensureInfiniteButton(card, countdown)
    if (button !== undefined) {
      /*
       * 草稿通道已经不可用时, 「无限等待」走的是同一条通道, 点了也必然失败,
       * 因此这时把它一并隐藏, 不给一个注定无效的按钮.
       */
      const hidden =
        !options().infiniteWait ||
        timedOut.has(key) ||
        expired ||
        frozen !== undefined ||
        syncUnavailable.has(key) ||
        draftSyncFailed.has(key)
      button.classList.toggle(HIDDEN_CONTROL_CLASS, hidden)
      const label = pick(INFINITE_WAIT_LABEL_ZH, INFINITE_WAIT_LABEL_EN)
      if (button.textContent !== label) button.textContent = label
    }
  }

  /*
   * 宿主自己的定时器是否已经停下。
   * 用户点过「慢慢回答」或开始编辑回答后, 宿主会切到「会一直等你回答」并把内部截止时间清空,
   * 这时卡片上既没有倒计时也没有暂停控件 —— 停表已完成, 不需要也不能再点一次。
   */
  const hostTimerStopped = (card: HTMLElement): boolean => {
    for (const element of Array.from(card.querySelectorAll(WAIT_STATUS_SELECTOR))) {
      const text = (element.textContent ?? '').trim()
      if (text === '') continue
      if (HOST_HELD_PATTERNS.some((pattern) => text.includes(pattern))) return true
    }
    return false
  }

  /*
   * 触发宿主自带的「慢慢回答」, 让宿主自己的定时器也停下。
   * 三态返回: clicked 表示点到了控件, already-stopped 表示宿主已经停表(编辑中或已点过),
   * missing 表示既没点到控件也没有停表迹象 —— 只有这种情况才说明宿主仍在计时。
   * 宿主在编辑态不渲染该按钮, 因此不能把"没找到按钮"直接当成"宿主没停表"。
   */
  const clickHostTakeTime = (identity: CardIdentity): 'clicked' | 'already-stopped' | 'missing' => {
    const card = findCard(identity)
    if (card === undefined) return 'missing'
    for (const element of Array.from(card.querySelectorAll(CARD_BUTTON_SELECTOR))) {
      if (!TAKE_TIME_TEXTS.includes(element.textContent?.trim() ?? '')) continue
      /* 提交在途时宿主会把卡片按钮置为 disabled, 这时 click() 不派发事件, 不能算作已停表 */
      if (element instanceof HTMLButtonElement && element.disabled) continue
      element.click()
      return 'clicked'
    }
    return hostTimerStopped(card) ? 'already-stopped' : 'missing'
  }

  /* 点击「无限等待」: 冻结本次问答的倒计时, 直到用户提交为止 */
  const pauseCountdown = (card: HTMLElement, identity: CardIdentity): void => {
    const key = callKey(identity.sessionId, identity.callId)
    if (paused.has(key)) return
    const deadline = deadlines.get(key)
    paused.set(key, deadline === undefined ? 0 : Math.max(0, deadline - Date.now()))
    decorateCard(card, identity)
    void reportInfiniteWait(identity, deadlines.get(key)).then((reply) => {
      if (disposed) return
      /*
       * 只有服务端确实登记了「无限等待」才停宿主自己的定时器:
       * 宿主的「慢慢回答」是单向的, 先点后报一旦失败就无法还原, 卡片再也回不到计时状态。
       */
      if (reply.ok) {
        /* 回调到达时卡片可能已经超时收起, 不再对已结算的卡片写宿主草稿 */
        if (timedOut.has(key)) return
        /*
         * 宿主没有可用的暂停控件时, 它自己的定时器不会停: 界面显示「已暂停」,
         * 宿主却可能先结算成超时, 模型拿到的仍是超时结果, 两边结论对不上。
         * 这时撤回冻结并把该轮交还宿主, 让界面与模型保持一致。
         */
        /* 点到了控件, 或宿主本来就已经停表, 两种都说明宿主不会再先结算 */
        if (clickHostTakeTime(identity) !== 'missing') return
        paused.delete(key)
        syncUnavailable.add(key)
        /*
         * 除了撤掉本地冻结, 还要把登记从服务端撤销: 只撤本地的话服务端仍以为有人在等,
         * 工具到期会继续阻塞, 而界面已经显示「无法无限等待」并把这一轮交还宿主。
         */
        void reportInfiniteWait(identity, undefined, false)
        console.warn(
          '[question-timeout-protection] 宿主没有可用的暂停控件, 「无限等待」无法让宿主停止计时, 本次问答改由宿主原版处理',
        )
        const unsettled = findCard(identity)
        if (unsettled !== undefined) decorateCard(unsettled, identity)
        return
      }
      if (reply.reason === 'expired') {
        /*
         * 上报到达时这一轮提问已经过了截止时刻, 工具多半已经按超时结算:
         * 这时不能继续冻结界面, 否则用户看到的是"已暂停", 模型那边却是超时结果。
         */
        paused.delete(key)
        console.warn('[question-timeout-protection] 「无限等待」上报时提问已到期, 保持超时结果')
        const current = findCard(identity)
        if (current !== undefined) decorateCard(current, identity)
        return
      }
      if (reply.reason === 'bad-call-id' || reply.reason === 'bad-session-id') {
        /* 调用或会话标识不合规时「无限等待」永远登记不上: 撤回冻结, 但不判成通道故障 */
        paused.delete(key)
        if (!badCallIdWarned.has(key)) {
          badCallIdWarned.add(key)
          console.warn('[question-timeout-protection] 调用或会话标识不符合通道格式, 「无限等待」无法登记')
        }
        const badIdCard = findCard(identity)
        if (badIdCard !== undefined) decorateCard(badIdCard, identity)
        return
      }
      /*
       * 通道不可达(没有网页客户端, 令牌取不到, 或请求被拒)时无限等待根本无法生效,
       * 这里撤回冻结、把该调用交还宿主, 并在倒计时位置给出可见提示, 避免到期仍提交草稿。
       */
      paused.delete(key)
      syncUnavailable.add(key)
      console.warn('[question-timeout-protection] 「无限等待」状态上报失败, 本次问答改由宿主原版处理')
      const current = findCard(identity)
      if (current !== undefined) decorateCard(current, identity)
    })
  }

  /* 把悬浮卡片摆到气泡旁边: 优先下方, 放不下翻到上方, 水平居中并夹在视口内 */
  const placePanel = (root: HTMLElement, anchor: HTMLElement): void => {
    const card = root.firstElementChild
    if (!(card instanceof HTMLElement)) return
    const rect = anchor.getBoundingClientRect()
    const width = card.offsetWidth
    const height = card.offsetHeight
    const viewWidth = window.innerWidth
    const viewHeight = window.innerHeight
    let left = rect.left + rect.width / 2 - width / 2
    left = Math.max(DRAFT_PANEL_MARGIN, Math.min(left, viewWidth - width - DRAFT_PANEL_MARGIN))
    let top = rect.bottom + DRAFT_PANEL_OFFSET
    if (top + height > viewHeight - DRAFT_PANEL_MARGIN) {
      const above = rect.top - DRAFT_PANEL_OFFSET - height
      top = above >= DRAFT_PANEL_MARGIN ? above : Math.max(DRAFT_PANEL_MARGIN, viewHeight - height - DRAFT_PANEL_MARGIN)
    }
    root.style.left = String(Math.round(left)) + 'px'
    root.style.top = String(Math.round(top)) + 'px'
  }

  /*
   * 跟随锚点重新定位; 锚点被滚出视口或已从文档移除时直接收起悬浮卡片,
   * 避免卡片停在界面之外或指向已经不在视野里的气泡。
   */
  const repositionPanel = (): void => {
    if (panel === undefined || panelAnchor === undefined) return
    if (!panelAnchor.isConnected) {
      closeDraftPanel()
      return
    }
    const rect = panelAnchor.getBoundingClientRect()
    if (rect.bottom < 0 || rect.top > window.innerHeight) {
      closeDraftPanel()
      return
    }
    placePanel(panel, panelAnchor)
  }

  /* 关闭只读草稿悬浮卡片 */
  const closeDraftPanel = (): void => {
    if (panel === undefined) return
    panel.remove()
    panel = undefined
    panelAnchor = undefined
    window.removeEventListener('scroll', repositionPanel, true)
    window.removeEventListener('resize', repositionPanel)
    document.removeEventListener('keydown', onPanelKeyDown, true)
    document.removeEventListener('pointerdown', onPanelPointerDown, true)
  }

  /* Esc 关闭悬浮卡片 */
  function onPanelKeyDown(event: Event): void {
    if (!(event instanceof KeyboardEvent) || event.key !== 'Escape') return
    closeDraftPanel()
  }

  /* 点击卡片外部关闭悬浮卡片, 点气泡本身交给点击处理器做开关 */
  function onPanelPointerDown(event: Event): void {
    if (panel === undefined) return
    const target = event.target
    if (!(target instanceof Node)) return
    if (panel.contains(target)) return
    if (panelAnchor !== undefined && panelAnchor.contains(target)) return
    closeDraftPanel()
  }

  /* 打开只读草稿悬浮卡片: 只展示超时那一刻的内容, 不提供任何作答入口 */
  const openDraftPanel = (draft: StoredDraft, anchor: HTMLElement): void => {
    closeDraftPanel()
    const root = document.createElement('div')
    root.id = DRAFT_PANEL_ID
    const card = document.createElement('div')
    card.className = 'dqtp-draft-card'
    const title = document.createElement('div')
    title.className = 'dqtp-draft-title'
    title.textContent = pick(DRAFT_PANEL_TITLE_ZH, DRAFT_PANEL_TITLE_EN)
    const note = document.createElement('div')
    note.className = 'dqtp-draft-note'
    note.textContent = pick(DRAFT_PANEL_NOTE_ZH, DRAFT_PANEL_NOTE_EN)
    const body = document.createElement('div')
    body.className = 'dqtp-draft-body'
    /*
     * 题数取题目与草稿条目两者的较大值: 提问被外层预算中止时投影里没有题目元信息,
     * 只按题目遍历会把已经填好的内容整段丢掉, 面板上只剩「没有内容」。
     */
    const blockCount = Math.max(draft.questions.length, draft.items.length)
    const blocks = Array.from({ length: blockCount }, (_, index) => {
      const question = draft.questions[index]
      const item = draft.items[index] ?? emptyItem()
      const heading = (question?.header ?? question?.question ?? '').trim()
      const content = hasItemContent(item)
        ? composeItem(item)
        : pick(DRAFT_PANEL_UNANSWERED_ZH, DRAFT_PANEL_UNANSWERED_EN)
      return (heading === '' ? '' : heading + '\n') + content
    })
    body.textContent = blocks.length === 0 ? pick(DRAFT_PANEL_EMPTY_ZH, DRAFT_PANEL_EMPTY_EN) : blocks.join('\n\n')
    card.appendChild(title)
    card.appendChild(note)
    card.appendChild(body)
    root.appendChild(card)
    document.body.appendChild(root)
    panel = root
    panelAnchor = anchor
    placePanel(root, anchor)
    window.addEventListener('scroll', repositionPanel, true)
    window.addEventListener('resize', repositionPanel)
    document.addEventListener('keydown', onPanelKeyDown, true)
    document.addEventListener('pointerdown', onPanelPointerDown, true)
  }

  /* 从工具调用行向上取会话与调用标识: 优先所在会话容器, 容器缺失时退回草稿快照里的会话 */
  const resolveIdentity = (row: HTMLElement): CardIdentity | undefined => {
    const host = row.closest(TOOL_CALL_ID_SELECTOR)
    if (!(host instanceof HTMLElement)) return undefined
    const callId = host.getAttribute(TOOL_CALL_ID_ATTRIBUTE)
    if (callId === null || callId === '') return undefined
    const container = row.closest(SESSION_CONTAINER_SELECTOR)
    const containerSession = container instanceof HTMLElement ? container.getAttribute('data-conversation-session') : null
    if (containerSession !== null && containerSession !== '') return { sessionId: containerSession, callId }
    for (const [key, draft] of drafts) {
      if (draft.callId === callId && key === callKey(draft.sessionId, draft.callId)) return { sessionId: draft.sessionId, callId }
    }
    return { sessionId: UNKNOWN_SESSION, callId }
  }

  /* 在提问工具调用行确保「提问标识气泡」存在 */
  const ensureBubble = (row: HTMLElement): HTMLElement | undefined => {
    const found = row.querySelector('button.' + BUBBLE_BUTTON_CLASS)
    if (found instanceof HTMLElement) return found
    const button = document.createElement('button')
    button.type = 'button'
    button.className = BUBBLE_BUTTON_CLASS
    const anchor = row.querySelector(PANEL_BUTTON_SELECTOR)
    if (anchor instanceof HTMLElement && anchor.parentElement !== null) {
      anchor.parentElement.insertBefore(button, anchor.nextSibling)
    } else {
      row.appendChild(button)
    }
    return button
  }

  /*
   * 定位宿主那枚「回答」按钮: 它是宿主提供的重新打开问答卡片的入口,
   * 与插件自绘的提问气泡功能冲突, 取缔后由插件气泡承接。
   */
  const findHostReopen = (row: HTMLElement): HTMLElement | undefined => {
    for (const button of Array.from(row.querySelectorAll(CARD_BUTTON_SELECTOR))) {
      if (button.classList.contains(BUBBLE_BUTTON_CLASS)) continue
      const label = (button.getAttribute('aria-label') ?? button.getAttribute('title') ?? '').trim()
      const text = (button.textContent ?? '').trim()
      if (ASK_REOPEN_LABELS.includes(label) || ASK_REOPEN_LABELS.includes(text)) {
        return button
      }
    }
    return undefined
  }

  /* 隐藏宿主「回答」按钮, 去掉原版问答气泡 */
  const hideHostReopen = (row: HTMLElement): void => {
    const button = findHostReopen(row)
    if (button !== undefined) button.classList.add(HIDDEN_CONTROL_CLASS)
  }

  /*
   * 恢复宿主「回答」按钮。
   * 已超时的调用若晚回复结算, 同一枚按钮会变成「查看回答」入口;
   * 隐藏类不能一直留着, 否则用户永久失去回看入口。
   */
  const showHostReopen = (row: HTMLElement): void => {
    const button = findHostReopen(row)
    if (button !== undefined) button.classList.remove(HIDDEN_CONTROL_CLASS)
  }

  /*
   * 恢复宿主写在工具行里的等待文案: 结算后宿主可能复用同一行节点,
   * 只隐藏不还原会让「已继续工作, 仍可回答」永久不可见。
   */
  const showHostWaitText = (row: HTMLElement): void => {
    /*
     * 按隐藏时打的标记还原, 不再复判当前文案: 宿主若复用同一节点改写了措辞,
     * 复判会让这个节点永久保持隐藏。
     */
    for (const element of Array.from(row.querySelectorAll('[' + HIDDEN_WAIT_ATTRIBUTE + ']'))) {
      if (!(element instanceof HTMLElement)) continue
      element.classList.remove(HIDDEN_CONTROL_CLASS)
      element.removeAttribute(HIDDEN_WAIT_ATTRIBUTE)
    }
  }

  /* 已装饰过的工具行及其状态指纹: 状态没变就不重复遍历行内按钮 */
  const decoratedRows = new WeakMap<HTMLElement, string>()

  /* 工具行是否停在失败态: 宿主把失败与中止都写在 data-state 上 */
  const failedRowState = (row: HTMLElement): boolean => {
    const state = row.getAttribute(TOOL_ROW_STATE_ATTRIBUTE)
    return state !== null && TOOL_ROW_FAILED_STATES.includes(state)
  }

  /*
   * 把被中断的提问的草稿搬成只读气泡快照。
   * PTC 子调用被外层预算中止时宿主不会把这一轮写进提问投影, 于是既没有超时接管,
   * 也没有「已继续工作」的晚回复; 用户在卡片里填的内容只存在这份实时副本里,
   * 不搬到气泡上就等于当场丢掉。
   */
  const promoteInterruptedDraft = (row: HTMLElement, identity: CardIdentity): void => {
    const key = callKey(identity.sessionId, identity.callId)
    if (timedOut.has(key) || passive.has(key)) return
    const items = lastDrafts.get(key)
    if (items === undefined || !items.some(hasItemContent)) return
    if (!drafts.has(key)) {
      /* 投影里没有这一行时题目元信息为空, 面板按草稿条目逐条展示 */
      drafts.set(key, { sessionId: identity.sessionId, callId: identity.callId, questions: projectedQuestions.get(key) ?? [], items })
      pruneDrafts()
    }
    interrupted.add(key)
  }

  /*
   * 装饰一行提问工具调用: 只有记录了超时草稿才出现插件气泡。
   * block 模式下宿主那枚「回答」气泡与插件气泡功能冲突, 取缔掉它 —— 需要看回答草稿时用插件气泡;
   * allow 模式下宿主入口保留, 插件气泡退化成「宿主入口不可用时的兜底」。
   * 未超时且正常作答的行则由宿主的问答卡片本身承接, 不额外提供重新打开的入口。
   */
  const decorateRow = (row: HTMLElement): void => {
    const identity = resolveIdentity(row)
    if (identity === undefined) return
    const key = callKey(identity.sessionId, identity.callId)
    /* 提问已被中断(工具行停在失败态)时, 先把实时草稿搬成只读气泡快照 */
    if (failedRowState(row)) promoteInterruptedDraft(row, identity)
    /*
     * allow 模式: 超时行的宿主入口与等待文案必须保持可见, 用户才有地方补交答复。
     * 被中断(PTC 外层预算)的行不属于宿主的 continued 行, 仍按原样收起入口。
     */
    const allowLate = keepsLateAnswerFor(key)
    const keepHostEntry = !interrupted.has(key) && (!timedOut.has(key) || allowLate)
    /*
     * 普通历史行(没有草稿, 未超时, 未交还)装饰一次后每轮跳过:
     * 它们只需要一个隐藏的气泡按钮, 长会话里这类行占绝大多数。
     * 接管过的行每轮照旧重跑, 宿主重渲染把隐藏类清掉时还会重新藏回去。
     * 气泡节点被宿主移除时指纹不匹配, 会重新创建。
     */
    const plain = !timedOut.has(key) && !passive.has(key) && !interrupted.has(key) && !drafts.has(key)
    const bubblePresent = row.querySelector('button.' + BUBBLE_BUTTON_CLASS) !== null
    /*
     * 指纹必须带上超时与交还状态: 结算后这两个状态会从有到无,
     * 只按 callId 与气泡节点比对时指纹不变, 快路径会提前返回,
     * 宿主的「回答」入口就再也恢复不回来。
     */
    const signature =
      key
      + (bubblePresent ? '1' : '0')
      + (timedOut.has(key) ? 'T' : '-')
      + (passive.has(key) ? 'P' : '-')
      + (interrupted.has(key) ? 'I' : '-')
      + (allowLate ? 'A' : 'B')
    if (plain && decoratedRows.get(row) === signature) return
    /* 该调用不在超时接管或中断状态时(或 allow 模式下的超时行), 宿主入口与等待文案必须可见 */
    if (keepHostEntry) {
      showHostReopen(row)
      showHostWaitText(row)
    }
    const button = ensureBubble(row)
    if (button === undefined) return
    /* 已交还宿主的行不出现插件气泡, 宿主「回答」入口保持可见 */
    if (passive.has(key)) {
      button.classList.add(HIDDEN_CONTROL_CLASS)
      decoratedRows.set(row, signature)
      return
    }
    const draft = drafts.get(key)
    /*
     * allow 模式下宿主入口优先: 插件只读气泡只在宿主入口不可用时(非中英界面、卡片结构改版)
     * 才出现, 两个入口同时挂在一行上会让人不知道点哪个; 结算后宿主换成的「查看回答」
     * 同样是入口, 因此这里不按超时态区分。
     */
    const hostEntry = allowLate && findHostReopen(row) !== undefined
    const hidden = draft === undefined || hostEntry
    button.classList.toggle(HIDDEN_CONTROL_CLASS, hidden)
    if (draft === undefined) {
      /* block 模式下没有草稿也被接管(空草稿超时): 宿主那句「已继续工作, 仍可回答」同样要收起 */
      if (timedOut.has(key) && !allowLate) {
        hideHostReopen(row)
        hideHostWaitText(row)
      }
      decoratedRows.set(row, signature)
      return
    }
    const label = pick(BUBBLE_DRAFT_LABEL_ZH, BUBBLE_DRAFT_LABEL_EN)
    if (button.textContent !== label) button.textContent = label
    if (button.getAttribute(BUBBLE_STATE_ATTRIBUTE) !== BUBBLE_STATE_DRAFT)
      button.setAttribute(BUBBLE_STATE_ATTRIBUTE, BUBBLE_STATE_DRAFT)
    if (interrupted.has(key) || (timedOut.has(key) && !allowLate)) {
      hideHostReopen(row)
      /*
       * 宿主把等待结果写在这条工具行的摘要里(「已继续工作, 仍可回答」),
       * 而 block 模式或中断已经把这一轮收尾并交出草稿, 留着这句话等于告诉用户"还能继续答",
       * 与卡片已关闭的事实冲突, 因此接管后同样要按文案把它藏掉。
       */
      hideHostWaitText(row)
    }
    decoratedRows.set(row, signature)
  }

  /*
   * 超时后的统一收尾: 让宿主把卡片从 composer 座位上撤下来, 不产生任何提交。
   * 撤座改走宿主卡片对象自己的 dismiss(): 点宿主的关闭按钮要认界面文案与卡片结构,
   * 而且宿主在会话切换或刷新后会重建卡片并重新发布, 只撤一次座挡不住它。
   * 收起状态由 panelState 记住, 宿主重建出来的卡片会在座位选举时被重新压下。
   */
  const closeCardAfterTimeout = (identity: CardIdentity, allowLate: boolean): void => {
    panelState.collapse(identity.sessionId, identity.callId, allowLate ? 'allow' : 'block')
  }

  /*
   * 把当前卡片的草稿快照上报给服务端。
   * 只在"仍可作答"的状态下上报, 已超时或已退让的卡片不再重复发送。
   */
  const reportCurrentDraft = (identity: CardIdentity, card: HTMLElement): void => {
    const key = callKey(identity.sessionId, identity.callId)
    const current = options()
    /*
     * 只要兜底开着就上报, 是否真的注入由服务端按它自己的配置决定。
     * 客户端读不到宿主配置时会退回一套保守取值, 与服务端的实际配置可能不一致;
     * 如果这里按客户端的猜测决定不上报, 服务端就会等满宽限期拿到空草稿,
     * 模型只收到超时说明, 而界面上却显示草稿已保留 —— 用户输入就这样静默丢了。
     */
    if (!current.draftFallback) return
    /*
     * 已经判定通道不可用并交还宿主的那一轮不再上报:
     * 继续每轮发送只会产生无人取走的请求, 也改变不了这一轮的结算结果。
     */
    if (draftSyncFailed.has(key)) return
    /*
     * 收到 ignored 后只冷却一段时长: 服务端登记恢复(热替换完成或重启后)时
     * 必须能重新上报, 否则这一轮提问的草稿就彻底送不出去了。
     */
    const ignoredAt = draftIgnored.get(key)
    if (ignoredAt !== undefined) {
      if (Date.now() - ignoredAt < DRAFT_IGNORED_RETRY_MS) return
      draftIgnored.delete(key)
    }
    /*
     * 草稿超出通道上限后按固定间隔重试: 用户删减内容要能恢复上报,
     * 但持续超限时不能每轮都把同一份长文重新序列化并上传一遍。
     */
    const tooLargeAt = draftTooLargeAt.get(key)
    if (tooLargeAt !== undefined) {
      if (Date.now() - tooLargeAt < DRAFT_TOO_LARGE_RETRY_MS) return
      draftTooLargeAt.delete(key)
    }
    if (timedOut.has(key) || passive.has(key)) return
    /*
     * 只上报仍在进行的提问: 已结算的历史卡片也会被扫描到,
     * 为它们持续上报只会产生无人取走的请求, 而且拿不到任何回执信息。
     * 判据取并集: 投影里的活动行覆盖原生调用, 卡片上的宿主等待状态覆盖 PTC 子调用 ——
     * 后者的投影要等超时后的 pending 结果才建行, 只认投影等于提问期间一次都不上报。
     */
    /*
     * 非中英界面下 hostStillWaiting 读不到文案, PTC 子调用又还没进投影,
     * 两条判据都会漏掉; 这里补一条与界面语言无关的判据: 卡片上还有任何等待状态文案
     * 就认为这一轮仍在等待。结算后服务端回 ignored, 客户端随即可冷却。
     */
    const waitingByStatus = Array.from(card.querySelectorAll(WAIT_STATUS_SELECTOR)).some(
      (element) => (element.textContent ?? '').trim() !== '',
    )
    if (!callActive.has(key) && !hostStillWaiting(card) && !waitingByStatus) return
    rememberCallSession(identity)
    const progress = readProgress(card)
    const projected = projectedCounts.get(key) ?? 1
    const count = Math.max(progress?.count ?? 1, projected)
    const items = applyCustomChoice(
      mergeDrafts(
        gateDraftSelections(readHostDrafts(identity, count), identity),
        readLiveDrafts(card, count, readLiveSelected(card, identity)),
        lastDrafts.get(key),
        count,
        progress?.index,
      ),
      key,
    )
    /*
     * 空草稿也要上报: 服务端据此知道"确实没有草稿", 工具到期时不必再空等一段宽限时间,
     * 用户清空输入后服务端拿到的也是空草稿, 不会把旧值当成用户还留着的内容。
     * 上报空草稿不等于交出卡片, 卡片怎么处理仍由超时收尾逻辑决定。
     */
    const last = draftReportedAt.get(key)
    const now = Date.now()
    if (last !== undefined && now - last < DRAFT_REPORT_INTERVAL_MS) return
    draftReportedAt.set(key, now)
    /* 宿主提交时会 trim 自由文本(宿主产物 client.js:978), 上报前同样 trim, 免得把首尾空白交给模型 */
    const answers = items.map((item, index) => {
      const custom = item.custom.trim()
      return {
        index,
        selected: [...item.selected],
        ...(custom === '' ? {} : { custom }),
      }
    })
    /*
     * 上报失败不能默默吞掉: 草稿随工具的返回值进入模型上下文, 通道不通时模型根本拿不到草稿。
     * 连续失败达到阈值后标记该调用通道不可用, 卡片交还宿主, 并在界面上给出可见提示。
     */
    void reportDraftSnapshot(identity, answers).then((reply) => {
      if (disposed) return
      /*
       * 回执里会重绘卡片与写 localStorage: 抛错不能变成未处理的 promise rejection,
       * 也不能让这一轮的失败状态停在半路, 因此整段包一层, 记一条后由下一轮扫描接着处理。
       */
      try {
        handleDraftReply(reply)
      } catch (error) {
        console.warn('[question-timeout-protection] 处理草稿上报回执时出错', error)
      }
    })
    /* 回执处理拆成独立函数, 便于整体包一层异常保护 */
    function handleDraftReply(reply: Awaited<ReturnType<typeof reportDraftSnapshot>>): void {
      /*
       * 回执到达时这一轮可能已经离开 active 并被 forgetCall 回收:
       * 那时再写 draftSyncFailures / draftTooLarge 会留下 pruneCallStates 看不到的残留,
       * 因此失败类回执一律不再写这两个映射。
       * 成功回执仍要撤掉旧的「草稿过长」提示并重绘卡片, 既有行为不变。
       */
      const settled = forgotten.has(key)
      if (reply.ok) {
        draftSyncFailures.delete(key)
        draftSyncFailed.delete(key)
        /*
         * 服务端没有可用登记时, 这份快照不会随任何 pending 结果交给模型,
         * 继续上报只是白跑请求, 因此标记该调用后直接返回。
         */
        if (reply.ignored === true) {
          draftIgnored.set(key, Date.now())
          return
        }
        /*
         * 成功上报说明当前草稿已经送达, 之前那条「草稿过长」的提示必须撤掉;
         * 服务端没有可用登记(调用已结算或本来就不限时)时同样不必保留提示。
         */
        draftTooLargeAt.delete(key)
        if (draftTooLarge.delete(key)) {
          const card = findCard(identity)
          if (card !== undefined) decorateCard(card, identity)
        }
        return
      }
      if (settled) return
      if (reply.reason === 'bad-call-id' || reply.reason === 'bad-session-id') {
        /*
         * 调用标识不符合通道格式属于内容问题, 不是通道故障:
         * 计入连续失败会让整轮被判定为通道不可用并把卡片交还宿主, 反而掩盖真实原因。
         */
        if (!badCallIdWarned.has(key)) {
          badCallIdWarned.add(key)
          console.warn('[question-timeout-protection] 调用或会话标识不符合通道格式, 这一轮的草稿无法送达')
        }
        /*
         * 草稿永远送不到, 就不能按超时收走卡片: 交还宿主原版路径,
         * 让用户还能在卡片里作答, 而不是看着卡片消失却没有任何提示。
         */
        syncUnavailable.add(key)
        const badIdCard = findCard(identity)
        if (badIdCard !== undefined) decorateCard(badIdCard, identity)
        return
      }
      if (reply.reason === 'too-large') {
        /*
         * 内容本身超出通道上限, 与通道故障无关: 不计入连续失败次数,
         * 否则一份长文草稿会连带把整条通道判成不可用。
         */
        draftTooLargeAt.set(key, Date.now())
        if (!draftTooLarge.has(key)) {
          draftTooLarge.add(key)
          console.warn('[question-timeout-protection] 草稿快照超过通道上限, 本次未能送达')
          const card = findCard(identity)
          if (card !== undefined) decorateCard(card, identity)
        }
        return
      }
      const failures = (draftSyncFailures.get(key) ?? 0) + 1
      draftSyncFailures.set(key, failures)
      if (failures < DRAFT_SYNC_FAILURE_THRESHOLD) return
      if (draftSyncFailed.has(key)) return
      draftSyncFailed.add(key)
      console.warn(
        '[question-timeout-protection] 草稿快照上报连续失败, 本次问答改由宿主原版处理',
      )
      const current = findCard(identity)
      if (current !== undefined) decorateCard(current, identity)
    }
  }

  /* 评估一行 continued 投影: 按题收集草稿, 按兜底范围提交或收起卡片 */
  const evaluateRow = (identity: CardIdentity, row: ProjectionRow): void => {
    rememberCallSession(identity)
    const key = callKey(identity.sessionId, identity.callId)
    const card = findCard(identity)
    if (handled.has(key)) return
    const stored = lastDrafts.get(key)
    /* 卡片还没挂载也没有历史记录时先挂起, 等扫描到卡片再评估, 避免丢失卡里已填内容 */
    if (card === undefined && stored === undefined) {
      deferred.set(key, row)
      return
    }
    handled.add(key)
    deferred.delete(key)
    /*
     * 题数与上报链路用同一口径: 投影里的题数可能少于卡片分页数, 也可能是空数组,
     * 只按 row.questions.length 会在结算那一刻把后面几题的草稿截掉,
     * 极端情况下 items 为空, 一份非空草稿会被当成空草稿处理并直接关卡片。
     */
    const progress = card === undefined ? undefined : readProgress(card)
    const count = Math.max(progress?.count ?? 1, projectedCounts.get(key) ?? 1, row.questions.length)
    const liveIndex = progress?.index
    /*
     * 结算时的草稿以宿主的持久化记录为主: 宿主在用户每次改动时同步写一次,
     * 用户清空输入后那里写下的就是空值, 不会把用户删掉的内容当成草稿带回模型。
     * 宿主的记录取不到(存储不可用或题数对不上)时, 用插件自己记录的快照兜底。
     */
    const items = applyCustomChoice(
      mergeDrafts(
        gateDraftSelections(readHostDrafts(identity, count), identity),
        readLiveDrafts(card, count, card === undefined ? [] : readLiveSelected(card, identity)),
        stored,
        count,
        liveIndex,
      ),
      key,
    )
    lastDrafts.set(key, items)
    const current = options()
    /*
     * 接管条件只有两条: 超时草稿兜底开启, 且草稿非空; 另外「无限等待」上报失败时让路,
     * 因为通道不可用还照常提交会违背用户意图。其余情形一律接管, 不让宿主把超时问题继续挂着。
     */
    /*
     * 只有两种情况可以退让: 兜底关闭, 或「无限等待」通道不可用。
     * 草稿非空就必须接管 —— 否则用户会看到宿主那句「已继续工作, 仍可回答」,
     * 等于超时了还把问题挂着, 与插件存在的意义相反。
     */
    const takeover =
      current.draftFallback
      && !syncUnavailable.has(key)
      && !draftSyncFailed.has(key)
      && items.some(hasItemContent)
    if (!takeover) {
      /*
       * 兜底关闭或「无限等待」通道不可用时交还宿主原版路径, 卡片保持可继续作答。
       * 草稿为空时不同: 这轮提问已经超时结束, 宿主不会自己收起卡片, 插件必须把卡片关掉,
       * 否则会留下一张点不动也答不了的对话框。
       * 是否同时藏掉宿主「回答」入口由 lateAnswer 决定: block 不给重新打开的余地,
       * allow 保留入口, 用户超时后仍能回来作答(草稿为空不影响入口本身)。
       */
      const emptyDraftTimeout =
        current.draftFallback
        && !syncUnavailable.has(key)
        && !draftSyncFailed.has(key)
        && !items.some(hasItemContent)
      if (emptyDraftTimeout) {
        /*
         * 当场定下这一轮的作答模式: 之后改配置只影响新的提问,
         * 不会把已经按 allow 结算的问答补刀锁死。
         */
        const allowLate = keepsLateAnswer()
        settledModes.set(key, allowLate)
        timedOut.add(key)
        drafts.delete(key)
        closeCardAfterTimeout(identity, allowLate)
        return
      }
      passive.add(key)
      timedOut.delete(key)
      drafts.delete(key)
      /* 交还宿主: 丢弃收起记录, 必要时把已经被撤下来的座位放回去 */
      panelState.release(identity.sessionId, identity.callId)
      if (card !== undefined) restoreCard(card)
      return
    }
    /* 作答模式在结算那一刻定下, 之后就按这个值收尾与显示, 不随配置热切换改变 */
    const allowLate = keepsLateAnswer()
    settledModes.set(key, allowLate)
    timedOut.add(key)
    /* 走到这里说明已接管, 草稿兜底开关必然为真, 直接记快照即可 */
    drafts.set(key, { sessionId: identity.sessionId, callId: identity.callId, questions: row.questions, items })
    pruneDrafts()
    /*
     * 草稿进上下文的唯一通道是工具的返回值: 超时前客户端已经把草稿快照交给服务端,
     * 工具到期时取走这份快照, 随 pending 结果一起交给模型。
     * 这里不再向宿主另开一条晚回复通道, 只负责把卡片收干净, 并留下只读草稿供回看。
     */
    closeCardAfterTimeout(identity, allowLate)
  }

  /* 评估一个会话的提问投影 */
  const evaluateProjection = (sessionId: string, snapshot: unknown): void => {
    if (typeof snapshot !== 'object' || snapshot === null) return
    const active = (snapshot as { active?: unknown }).active
    if (!Array.isArray(active)) {
      /*
       * 投影面在但结构不符: 这条链路一旦静默返回, 超时接管与收尾就再也不会发生,
       * 因此按会话去重留一条日志, 便于宿主改结构后定位。
       */
      if (!evaluateWarned.has(sessionId)) {
        evaluateWarned.add(sessionId)
        console.warn('[question-timeout-protection] 提问投影结构不符, 该会话的超时接管可能不会生效')
      }
      return
    }
    /* 所有仍在 active 的行都保留状态, 只有真正离开 active 才算结算 */
    const live = new Set<string>()
    for (const row of active as ProjectionRow[]) {
      if (typeof row.callId !== 'string') continue
      const key = callKey(sessionId, row.callId)
      live.add(key)
      seenLive.add(key)
      /* 仍在 active 的行才算进行中的提问, 只有它们值得上报草稿 */
      callActive.add(key)
      /* 行重新出现在投影里, 说明这一轮还在进行, 不是已回收 */
      forgotten.delete(key)
      callTouchedAt.set(key, Date.now())
      if (!Array.isArray(row.questions)) continue
      /*
       * 记下投影里的题目数: 卡片上的分页文案有时读不到,
       * 那时上报草稿按这个题数来, 免得只报第一题而把后面的题丢掉。
       * 必须对全部活动行记录: 草稿上报发生在提问进行中(open), 等到 continued 才记就晚了。
       */
      projectedCounts.set(key, row.questions.length)
      projectedQuestions.set(key, row.questions)
      if (row.state !== 'continued') continue
      evaluateRow({ sessionId, callId: row.callId }, row)
    }
    /*
     * 该行一旦离开 active 就说明已经结算(无论是插件提交, 用户自己提交, 还是宿主处理),
     * 这里统一回收状态, 不再依赖"点了提交按钮"这一条路径。
     * active 集合里带会话标识, 只回收本会话离开 active 的复合键,
     * 多会话同时打开时不会互相把对方的接管状态抹掉。
     */
    const prefix = sessionId + '\n'
    for (const key of knownCallIds()) {
      if (live.has(key)) continue
      if (!key.startsWith(prefix)) continue
      /* 从没进过投影的调用(PTC 子调用在途)不在这里回收, 交给 TTL 与容量兜底 */
      if (!seenLive.has(key)) continue
      forgetCall(key)
    }
  }

  /*
   * 订阅失败按会话去重告警, 避免每次扫描都刷一条同样的 warn;
   * 宿主若只给快照不给订阅, 就登记进轮询兜底, 否则投影停在 open 就再也不会触发超时分支。
   */
  const subscribeWarned = new Set<string>()
  /* 投影评估的异常按会话只报一次, 避免每秒刷一条同样的警告 */
  const evaluateWarned = new Set<string>()
  const polledSessions = new Map<string, () => void>()
  /* 各会话最近一次在界面上出现的时间, 用于限制订阅数量 */
  const subscriptionSeen = new Map<string, number>()
  /* 各会话首次从界面上消失的时刻: 离开超过 SUBSCRIPTION_IDLE_RELEASE_MS 就释放订阅 */
  const subscriptionMissing = new Map<string, number>()

  /*
   * 限制轮询兜底的数量: 它每次扫描都会求值一次, 数量失控会同时拖慢扫描与占用内存。
   * 淘汰最久没在界面上出现的会话, 与订阅上限用同一套取向。
   */
  const enforcePolledLimit = (): void => {
    while (polledSessions.size > MAX_SESSION_SUBSCRIPTIONS) {
      let oldestSession: string | undefined
      let oldestAt = Number.POSITIVE_INFINITY
      for (const [id, seenAt] of subscriptionSeen) {
        if (seenAt >= oldestAt) continue
        if (!polledSessions.has(id)) continue
        oldestAt = seenAt
        oldestSession = id
      }
      if (oldestSession === undefined) break
      polledSessions.delete(oldestSession)
      subscriptionSeen.delete(oldestSession)
      /* 告警去重随会话一起回收, 之后若重新出现还能再留一条日志 */
      subscribeWarned.delete(oldestSession)
      evaluateWarned.delete(oldestSession)
      console.warn('[question-timeout-protection] 会话轮询兜底数量达到上限, 已释放最久未出现的会话, 该会话的超时兜底可能不再生效')
    }
  }

  /* 为会话订阅提问投影 */
  const ensureSubscription = (sessionId: string): void => {
    if (subscriptions.has(sessionId)) return
    /*
     * 被上限淘汰过的会话会停在轮询兜底里, 若这里直接返回, 它永远升不回真实订阅,
     * 之后每次投影变化都要等下一轮扫描才被发现。名额有空时把它接回订阅。
     */
    const wasPolled = polledSessions.has(sessionId)
    if (wasPolled && subscriptions.size >= MAX_SESSION_SUBSCRIPTIONS) return
    /*
     * 直接读 ctx.sessions 在未注入时会被框架抛错(cannot get property without inject),
     * 因此这里先读属性再退回 ctx.get, 缺该服务时只失去投影订阅而不是整个适配器。
     */
    const face = resolveProjectionFace(ctx, sessionId)
    if (face === undefined) {
      /*
       * 这条链路宿主侧任何一环改名都会让它返回 undefined, 而三条超时分支全靠它驱动,
       * 静默失效会让整个兜底能力凭空消失, 因此失败必须留下一条可追的日志。
       */
      if (!subscribeWarned.has(sessionId)) {
        subscribeWarned.add(sessionId)
        console.warn('[question-timeout-protection] 无法订阅提问投影, 该会话的超时兜底不会生效')
      }
      return
    }
    /* 投影面确实拿到了才从轮询兜底里摘掉: 解析失败时留着轮询, 该会话不至于彻底不再求值 */
    if (wasPolled) polledSessions.delete(sessionId)
    const evaluate = (): void => {
      if (disposed) return
      /*
       * 投影回调与每秒扫描都在守护用户输入: 单次抛错不能让整条链路停摆,
       * 否则后续的卡片装饰、草稿上报与超时接管会被一并跳过。
       */
      try {
        evaluateProjection(sessionId, face.getSnapshot?.())
      } catch (error) {
        if (!evaluateWarned.has(sessionId)) {
          evaluateWarned.add(sessionId)
          console.warn('[question-timeout-protection] 评估提问投影时出错, 该会话的兜底可能受影响', error)
        }
      }
    }
    if (typeof face.subscribe !== 'function') {
      polledSessions.set(sessionId, evaluate)
      subscriptionSeen.set(sessionId, Date.now())
      if (!subscribeWarned.has(sessionId)) {
        subscribeWarned.add(sessionId)
        console.warn('[question-timeout-protection] 提问投影不支持订阅, 改用轮询兜底')
      }
      enforcePolledLimit()
      evaluate()
      return
    }
    subscriptions.set(sessionId, face.subscribe(evaluate))
    subscriptionSeen.set(sessionId, Date.now())
    /* 页面里会不断打开新会话, 订阅只增不减会一直累积, 这里按最近出现时间淘汰最旧的一条 */
    while (subscriptions.size > MAX_SESSION_SUBSCRIPTIONS) {
      let oldestSession: string | undefined
      let oldestAt = Number.POSITIVE_INFINITY
      for (const [id, seenAt] of subscriptionSeen) {
        /* 只淘汰真的还持有订阅的会话: 轮询兜底的会话没有订阅可释放 */
        if (!subscriptions.has(id)) continue
        if (seenAt < oldestAt) {
          oldestAt = seenAt
          oldestSession = id
        }
      }
      if (oldestSession === undefined) break
      subscriptions.get(oldestSession)?.()
      subscriptions.delete(oldestSession)
      subscriptionSeen.delete(oldestSession)
      /*
       * 被淘汰的会话如果还在等待提问, 它的超时兜底会静默失效,
       * 因此改成轮询兜底: 至少投影还会被求值, 接管与收尾不会完全不发生。
       */
      const evictedSession = oldestSession
      polledSessions.set(evictedSession, () => {
        /*
         * 轮询兜底也是"单点出错不能拖停整轮扫描"的位置: 这里抛出会中断 scanOnce,
         * 让所有卡片的装饰、草稿上报与超时收尾一起停摆。
         */
        try {
          const face = resolveProjectionFace(ctx, evictedSession)
          if (face === undefined) return
          evaluateProjection(evictedSession, face.getSnapshot?.())
        } catch (error) {
          if (!evaluateWarned.has(evictedSession)) {
            evaluateWarned.add(evictedSession)
            console.warn('[question-timeout-protection] 评估提问投影时出错, 该会话的兜底可能受影响', error)
          }
        }
      })
      /*
       * 淘汰下来的会话也要进最近出现表, 否则它既不在订阅表也不在最近出现表里,
       * 下面这轮上限检查根本看不到它, 轮询兜底就会随会话切换无限累积。
       */
      subscriptionSeen.set(evictedSession, Date.now())
      enforcePolledLimit()
      console.warn('[question-timeout-protection] 会话订阅数量达到上限, 已把最久未出现的会话改为轮询兜底, 该会话的超时接管会延后生效')
    }
    evaluate()
  }

  /*
   * 委托监听插件自绘控件与提交按钮:
   * 宿主会在收起/展开时复用同一批按钮节点, 所以每次点击都按当时的类名与文案判定。
   */
  const onDocumentClick = (event: Event): void => {
    const target = event.target
    if (!(target instanceof Element)) return
    /*
     * 先记录用户点过选项: 宿主打开卡片时就会预选推荐项,
     * 只有用户实际点过选项, 卡片上的 aria-checked 才能当作他的选择。
     */
    const option = target.closest('button[role="radio"], button[role="checkbox"]')
    /* 插件自绘的「自定义回答」按钮同样带 role=radio, 由下面的专用分支处理 */
    if (option instanceof HTMLElement && !option.classList.contains(CUSTOM_RADIO_CLASS)) {
      const card = option.closest(QUESTION_CARD_SELECTOR)
      if (card instanceof HTMLElement) {
        const identity = parseCardKey(card.getAttribute('data-question-key'))
        if (identity !== undefined) {
          /*
           * 顺手登记调用归属: 只点过选项、没有走到装饰与上报的调用也要能被
           * pruneCallStates 按最近使用时间回收, 否则这张交互表只增不减。
           */
          rememberCallSession(identity)
          const index = readProgress(card)?.index ?? 0
          const key = callKey(identity.sessionId, identity.callId)
          const touched = optionInteractions.get(key) ?? new Set<number>()
          touched.add(index)
          optionInteractions.set(key, touched)
          /*
           * 单选题: 点预设选项等于放弃「自定义回答」这一项。
           * 输入过的内容继续留在 typedCustom 里, 由提示按钮提供恢复入口, 不再写回输入框 ——
           * 宿主的单选只要输入框有内容就以自定义为准, 回填会把刚选中的选项又清掉。
           */
          if (card.querySelector('[role="group"]') === null) {
            setCustomChoice(key, index, false)
            ensureCustomChoiceUI(card, identity)
          }
        }
      }
    }
    const button = target.closest(CARD_BUTTON_SELECTOR)
    if (!(button instanceof HTMLElement)) return

    if (button.classList.contains(CUSTOM_RADIO_CLASS) || button.classList.contains(CUSTOM_HINT_CLASS)) {
      event.preventDefault()
      event.stopPropagation()
      const card = button.closest(QUESTION_CARD_SELECTOR)
      const identity = parseCardKey(card instanceof HTMLElement ? card.getAttribute('data-question-key') : null)
      if (!(card instanceof HTMLElement) || identity === undefined) return
      const index = readProgress(card)?.index ?? 0
      const key = callKey(identity.sessionId, identity.callId)
      setCustomChoice(key, index, true)
      rememberCallSession(identity)
      const field = customFieldOf(card)
      if (field !== undefined) {
        /*
         * 目标内容取"记住的输入"优先, 其次取输入框现有值(刷新后宿主持久化草稿里有内容,
         * 但内存表是空的); 两者都没有才是空自定义。绝不能无条件写空串, 那会删掉用户的输入。
         */
        const typed = typedCustomAt(key, index)
        const intended = typed ?? field.value
        if (intended !== '') rememberTypedCustom(key, index, intended)
        /*
         * 写两次并复核: 同值写入会被 React 去重, 宿主收不到 onChange, 单选的 selected
         * 就清不掉 —— 回车/下一题/提交会把用户没点过的预设项交出去。
         */
        writeFieldWithChange(field, intended)
        if (hostHasCheckedOption(card)) writeFieldWithChange(field, intended)
      }
      ensureCustomChoiceUI(card, identity)
      field?.focus()
      return
    }

    if (button.classList.contains(AUTO_INFINITE_BUTTON_CLASS)) {
      event.preventDefault()
      event.stopPropagation()
      toggleAutoInfinite()
      return
    }

    if (button.classList.contains(INFINITE_BUTTON_CLASS)) {
      event.preventDefault()
      event.stopPropagation()
      const card = button.closest(QUESTION_CARD_SELECTOR)
      const identity = parseCardKey(card instanceof HTMLElement ? card.getAttribute('data-question-key') : null)
      if (card instanceof HTMLElement && identity !== undefined) pauseCountdown(card, identity)
      return
    }

    if (button.classList.contains(BUBBLE_BUTTON_CLASS)) {
      event.preventDefault()
      event.stopPropagation()
      const row = button.closest(ASK_ROW_SELECTOR)
      if (!(row instanceof HTMLElement)) return
      const identity = resolveIdentity(row)
      if (identity === undefined) return
      const draft = drafts.get(callKey(identity.sessionId, identity.callId))
      if (draft === undefined) return
      if (panel !== undefined && panelAnchor === button) closeDraftPanel()
      else openDraftPanel(draft, button)
      return
    }

    /* 用户提交后本次问答结束, 暂停状态随之解除 */
    if (button.closest(CARD_FOOTER_ACTIONS_SELECTOR) === null) return
    if (!SUBMIT_TEXTS.includes(button.textContent?.trim() ?? '')) return
    const card = button.closest(QUESTION_CARD_SELECTOR)
    const identity = parseCardKey(card instanceof HTMLElement ? card.getAttribute('data-question-key') : null)
    if (identity === undefined) return
    const key = callKey(identity.sessionId, identity.callId)
    paused.delete(key)
    deadlines.delete(key)
    lastDrafts.delete(key)
    clearCustomState(key)
  }
  document.addEventListener('click', onDocumentClick, true)

  /* 扫描受管卡片与提问工具行 */
  /*
   * 从页面上取当前打开的会话标识: 宿主在对话区域根节点上标了 data-conversation-session。
   * 订阅不能只靠扫到提问卡片才建立 —— 卡片被收起或页面切换后就没有卡片了,
   * 那时投影的 continued 行永远不会被评估, 超时接管与收尾都不会发生。
   * 入参是每轮扫描已经取到的会话容器, 这里不再另做一次全文档查询。
   */
  const visibleSessionIds = (containers: HTMLElement[]): string[] => {
    const ids: string[] = []
    for (const element of containers) {
      const id = element.getAttribute('data-conversation-session')
      if (typeof id === 'string' && id !== '' && !ids.includes(id)) ids.push(id)
    }
    return ids
  }

  const scanOnce = (): void => {
    pruneCallStates()
    /* 本轮只做一次全文档查询: 宿主持久化草稿缓存也以这一刻为界 */
    const containers = sessionContainers()
    /* 本轮只读一次卡片增强开关: 每张卡片重复取配置快照没有意义 */
    const enhancementOn = options().cardEnhancements !== false
    nextHostDraftRound()
    syncEnhancementsClass()
    ensureAutoInfiniteButton(containers)
    for (const evaluate of polledSessions.values()) evaluate()
    const visibleSessions = new Set(visibleSessionIds(containers))
    for (const sessionId of visibleSessions) ensureSubscription(sessionId)
    /*
     * 会话被关掉或切走后订阅会一直留着, 上限淘汰只能等新会话把它挤掉;
     * 这里按"连续若干轮看不见"主动释放, 免得长时间开着多个会话时一直占着。
     */
    for (const [sessionId, off] of subscriptions) {
      if (visibleSessions.has(sessionId)) {
        subscriptionMissing.delete(sessionId)
        continue
      }
      /*
       * 按时间判定而不是按扫描轮次: 扫描既被 1s 定时器驱动, 也被 DOM 变更按帧触发,
       * 轮次计数会让"十分钟"缩成一两分钟, 把仍在等待的会话提前释放掉。
       */
      const missingSince = subscriptionMissing.get(sessionId)
      if (missingSince === undefined) {
        subscriptionMissing.set(sessionId, Date.now())
        continue
      }
      if (Date.now() - missingSince < SUBSCRIPTION_IDLE_RELEASE_MS) continue
      off()
      subscriptions.delete(sessionId)
      subscriptionMissing.delete(sessionId)
      /*
       * 释放后落到轮询兜底: 该会话可能还有在途提问, 完全不再求值会让超时接管与草稿上报
       * 在用户切回之前静默失效。轮询表同样受数量上限约束。
       */
      polledSessions.set(sessionId, () => {
        try {
          const face = resolveProjectionFace(ctx, sessionId)
          if (face === undefined) return
          evaluateProjection(sessionId, face.getSnapshot?.())
        } catch (error) {
          if (evaluateWarned.has(sessionId)) return
          evaluateWarned.add(sessionId)
          console.warn('[question-timeout-protection] 评估提问投影时出错, 该会话的兜底可能受影响', error)
        }
      })
      subscriptionSeen.set(sessionId, Date.now())
      enforcePolledLimit()
      /* 告警去重随订阅一起回收: 会话重新出现时若仍缺服务, 还能再留一条日志 */
      subscribeWarned.delete(sessionId)
      evaluateWarned.delete(sessionId)
    }
    /* 卡片查询按会话容器收敛; 宿主把卡片挂在会话容器里, 容器缺失时退回全文档 */
    const roots = containers.length > 0 ? containers : [document]
    const cards: HTMLElement[] = []
    for (const root of roots) {
      for (const element of Array.from(root.querySelectorAll(QUESTION_CARD_SELECTOR))) {
        if (element instanceof HTMLElement) cards.push(element)
      }
    }
    for (const element of cards) {
      const identity = parseCardKey(element.getAttribute('data-question-key'))
      if (identity === undefined) continue
      const cardKey = QUESTION_CARD_KEY_PREFIX + identity.sessionId + ':' + identity.callId
      const key = callKey(identity.sessionId, identity.callId)
      /* 超时兜底不依赖界面开关, 因此延迟评估必须在开关之外执行 */
      const pending = deferred.get(key)
      if (pending !== undefined) {
        deferred.delete(key)
        evaluateRow(identity, pending)
      }
      /*
       * 界面增强不再看 callActive: 它只由投影填充, 投影面取不到时若用它当入口门,
       * 连首次读取宿主倒计时并登记截止时间的机会都没有, 倒计时, 无限等待与宿主控件隐藏会一并消失。
       * decorateCard 自己按卡片状态判定: 读到宿主倒计时才登记 deadlines, 之后以 deadlines / paused
       * 为「正在进行」的依据; 历史卡片与已结算只读卡片没有这两种状态, 一律还原宿主原样且不挂控件。
       * 活性判据只留在这条与草稿相关的分支里, 以及 reportCurrentDraft 自己的门里,
       * 不往已结算调用写工作副本, 也不发无人取走的上报请求。
       * 判据是并集: 投影的活动行之外还认宿主卡片上的等待状态, 因为 PTC 子调用在超时前
       * 不会进入投影(宿主只在 tool/ptc-dispatch 返回 pending 时才把它加进去)。
       */
      subscriptionSeen.set(identity.sessionId, Date.now())
      /*
       * 先订阅再上报: 订阅会立刻求值一次投影, 原生调用的草稿上报靠投影里的活动行判定,
       * 顺序反了会让第一轮扫描里的上报被当成"历史卡片"跳过。
       */
      ensureSubscription(identity.sessionId)
      /*
       * 单选题: 只有"仍在等待且没有交还宿主"的卡片才挂自定义选择控件。
       * 已超时的调用一律不挂: allow 模式不锁卡, 用户重开的那张卡片会照常通过活性判据,
       * 挂上去的按钮带写入副作用(点一下会改写宿主输入框), 与"已超时不再装饰"冲突。
       * 先挂后还原会让还原指纹在第二轮早退, 残留的按钮就再也撤不掉。
       */
      if (
        enhancementOn
        && !passive.has(key)
        && !timedOut.has(key)
        && (callActive.has(key) || hostStillWaiting(element))
      ) {
        ensureCustomChoiceUI(element, identity)
      } else {
        removeCustomChoiceUI(element)
      }
      if (enhancementOn && (callActive.has(key) || hostStillWaiting(element))) {
        const previous = lastDrafts.get(key)
        const progress = readProgress(element)
        const count = Math.max(progress?.count ?? 1, previous?.length ?? 1)
        /* 参数顺序必须与 evaluateRow 一致, 取舍规则也必须一致 */
        lastDrafts.set(
          key,
          applyCustomChoice(
            mergeDrafts(
              gateDraftSelections(readHostDrafts(identity, count), identity),
              readLiveDrafts(element, count, readLiveSelected(element, identity)),
              previous,
              count,
              progress?.index,
            ),
            key,
          ),
        )
      }
      /*
       * 装饰受卡片增强开关门控; 交还宿主的调用每轮补一次还原,
       * 宿主重渲染换节点后插件加的隐藏类与自绘控件不会留在界面上。
       * 超时收尾不在这里: 撤座与收起状态由 panelState 独立负责, 与界面开关无关。
       */
      if (enhancementOn) decorateCard(element, identity)
      if (!enhancementOn || passive.has(key)) restoreCardOnce(element, cardKey)
      /*
       * 提问还没超时的时候就把草稿持续交给服务端: 工具到期时直接从服务端取这份快照,
       * 随 pending 返回值一起交给模型, 不再依赖事后的晚回复通道。
       */
      reportCurrentDraft(identity, element)
    }
    if (enhancementOn) {
      for (const root of roots) {
        for (const row of Array.from(root.querySelectorAll(ASK_ROW_SELECTOR))) {
          if (row instanceof HTMLElement) decorateRow(row)
        }
      }
    } else {
      /*
       * 卡片增强在运行中被关掉时, 先前挂在工具行上的隐藏类必须还原:
       * 行级装饰整体被这个开关门控, 没有装饰就不再有还原点,
       * 否则宿主「回答」入口与等待文案会一直藏着, 直到页面重载或插件卸载。
       */
      for (const root of roots) {
        for (const row of Array.from(root.querySelectorAll(ASK_ROW_SELECTOR))) {
          if (!(row instanceof HTMLElement)) continue
          showHostReopen(row)
          showHostWaitText(row)
          for (const bubble of Array.from(row.querySelectorAll('button.' + BUBBLE_BUTTON_CLASS))) {
            bubble.remove()
          }
        }
      }
    }
    repositionPanel()
  }

  /* 一轮扫描出错不能中断整个守护: 记录一次, 下一轮继续 */
  let scanWarned = false
  const scan = (): void => {
    if (disposed) return
    try {
      scanOnce()
    } catch (error) {
      if (scanWarned) return
      scanWarned = true
      console.warn('[question-timeout-protection] 扫描界面时出错, 本轮跳过', error)
    }
  }

  /*
   * 流式输出时 mutation 会按帧触发, 直接全量重扫代价过高:
   * 用一次 120ms 的延迟合并同一批变更, 定时扫描只作为兜底。
   */
  let scanTimer: number | undefined
  const scheduleScan = (): void => {
    if (scanTimer !== undefined) return
    scanTimer = window.setTimeout(() => {
      scanTimer = undefined
      scan()
    }, SCAN_DEBOUNCE_MS)
  }
  /*
   * 宿主持久化草稿变化时必须让按轮缓存立即失效: 同页编辑不会触发 storage 事件,
   * 输入与变更事件补上这条路径; 别的标签页的改动由 storage 事件覆盖。
   */
  const onDraftStorageChange = (event: Event): void => {
    const key = (event as StorageEvent).key
    /* 另一个标签页切换了「问答自动无限等待」: 本页跟着改, 不必等刷新 */
    if (key === AUTO_INFINITE_STORAGE_KEY) {
      autoInfinite = readAutoInfinite()
      scheduleScan()
      return
    }
    if (typeof key === 'string' && !key.startsWith(HOST_DRAFT_STORAGE_PREFIX)) return
    invalidateHostDraftCache()
    scheduleScan()
  }
  const onDraftContentChange = (event: Event): void => {
    const target = event.target
    if (!(target instanceof Element) || target.closest(QUESTION_CARD_SELECTOR) === null) return
    invalidateHostDraftCache()
    scheduleScan()
    /*
     * 只认可信事件: 插件自己派发的 input 事件不是用户编辑, 不能用来推断选中状态。
     * 用户在输入框里打字等于选中「自定义回答」这一项, 同时把内容记下来,
     * 之后切到预设选项时内容仍保留, 只是不再算数。
     */
    if (!event.isTrusted) return
    const card = target.closest(QUESTION_CARD_SELECTOR)
    if (!(card instanceof HTMLElement)) return
    const identity = parseCardKey(card.getAttribute('data-question-key'))
    const index = readProgress(card)?.index
    if (identity === undefined || index === undefined) return
    const field = customFieldOf(card)
    if (field === undefined || field !== target) return
    /* 多选题的自定义与选项可以并存, 不参与单选的选择状态 */
    if (card.querySelector('[role="radiogroup"]') === null) return
    const key = callKey(identity.sessionId, identity.callId)
    rememberTypedCustom(key, index, field.value)
    setCustomChoice(key, index, true)
    ensureCustomChoiceUI(card, identity)
  }
  window.addEventListener('storage', onDraftStorageChange)
  document.addEventListener('input', onDraftContentChange, true)
  document.addEventListener('change', onDraftContentChange, true)
  const observer = new MutationObserver(scheduleScan)
  /*
   * body 尚未建立时(脚本在 head 里提前执行)直接 observe 会抛错,
   * 那时监听与样式都已装上, 抛错会留下无法卸载的半装状态。
   * 这里退回 documentElement, 它在这时一定存在; 两者都缺席才跳过观察, 定时器仍会兜底扫描。
   */
  const observeTarget: Node | null = document.body ?? document.documentElement ?? null
  if (observeTarget !== null) {
    observer.observe(observeTarget, { childList: true, subtree: true, characterData: true })
  } else {
    console.warn('[question-timeout-protection] 页面尚无根节点, 本次跳过 DOM 变化观察, 仅靠定时扫描')
  }
  const timer = window.setInterval(scan, SCAN_INTERVAL_MS)
  scan()

  return () => {
    disposed = true
    observer.disconnect()
    window.clearInterval(timer)
    if (scanTimer !== undefined) window.clearTimeout(scanTimer)
    document.removeEventListener('click', onDocumentClick, true)
    window.removeEventListener('storage', onDraftStorageChange)
    document.removeEventListener('input', onDraftContentChange, true)
    document.removeEventListener('change', onDraftContentChange, true)
    closeDraftPanel()
    for (const off of subscriptions.values()) off()
    subscriptions.clear()
    /* 卸载时把插件加过的东西全部撤掉, 不让隐藏类与自绘节点留在宿主界面上 */
    for (const element of Array.from(document.querySelectorAll(QUESTION_CARD_SELECTOR))) {
      if (!(element instanceof HTMLElement)) continue
      restoreCard(element)
    }
    for (const element of Array.from(
      document.querySelectorAll(
        '[' + COUNTDOWN_ATTRIBUTE + '], button.' + INFINITE_BUTTON_CLASS + ', button.' + BUBBLE_BUTTON_CLASS
          + ', button.' + CUSTOM_RADIO_CLASS + ', button.' + CUSTOM_HINT_CLASS,
      ),
    )) {
      element.remove()
    }
    for (const element of Array.from(document.querySelectorAll('.' + HIDDEN_CONTROL_CLASS))) {
      element.classList.remove(HIDDEN_CONTROL_CLASS)
    }
    /* 工具行上的还原标记也要摘掉: 否则卸载后节点上留着一个没人认的旧标记 */
    for (const element of Array.from(document.querySelectorAll('[' + HIDDEN_WAIT_ATTRIBUTE + ']'))) {
      element.removeAttribute(HIDDEN_WAIT_ATTRIBUTE)
    }
    for (const element of Array.from(document.querySelectorAll('button.' + AUTO_INFINITE_BUTTON_CLASS))) {
      element.remove()
    }
    for (const element of Array.from(document.querySelectorAll('.' + CUSTOM_CHOICE_CLASS))) {
      element.classList.remove(CUSTOM_CHOICE_CLASS)
    }
    releaseStyle()
    /*
     * 卡片增强根类名按使用者计数移除: 热更新时新旧实例短暂并存,
     * 旧实例卸载不能把新实例还要用的开关类一起删掉。
     */
    enhancementUsers -= 1
    if (enhancementUsers <= 0) document.documentElement.classList.remove(CARD_ENHANCEMENTS_CLASS)
    syncUnavailable.clear()
    autoInfiniteAttempted.clear()
    forgotten.clear()
    lastDrafts.clear()
    drafts.clear()
    subscribeWarned.clear()
    evaluateWarned.clear()
  }
}
