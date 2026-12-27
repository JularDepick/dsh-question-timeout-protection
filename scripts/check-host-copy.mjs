/*
 * 宿主文案对账: 把插件用于识别宿主控件的文案与 开发验证用的宿主版本实际发布包里的取值逐字比对
 *
 * scripts/check-translation.mjs 的宿主基线是脚本内自证, 只能防"插件常量被误改",
 * 防不住"宿主改措辞而插件没跟"。这里从安装好的宿主包源码里读 zh/en 字典,
 * 与 src/constants.ts 的常量对账: 宿主措辞一变, 这一步先红。
 *
 * 依赖包缺失时默认跳过(只提示), --strict 下视为失败, 发布门禁因此要求先装好依赖。
 * 作者: JularDepick
 */

import fs from 'node:fs'
import path from 'node:path'

const root = process.cwd()
const strict = process.argv.includes('--strict')
const problems = []
const skipped = []

/** 读一个语言对象的键值对; 源码形如 export const zh = { 'k': 'v', ... } */
function readLanguageBlock(source, lang) {
  const start = source.search(new RegExp('export const ' + lang + '\\s*=\\s*\\{'))
  if (start < 0) return undefined
  const body = source.slice(source.indexOf('{', start) + 1)
  const end = body.search(/^\}/m) >= 0 ? body.search(/^\}/m) : body.length
  const text = body.slice(0, end)
  const map = new Map()
  const pattern = /'((?:[^'\\]|\\.)*)'\s*:\s*'((?:[^'\\]|\\.)*)'/g
  for (const match of text.matchAll(pattern)) {
    map.set(match[1], match[2].replace(/\\'/g, "'"))
  }
  return map
}

/** 从包源码里读某语言字典; 包或文件不存在时返回 undefined 并登记 */
function readHostCopy(pkg, file, lang, label) {
  const target = path.join(root, 'node_modules', pkg, file)
  if (!fs.existsSync(target)) {
    skipped.push(label + ' (' + pkg + ' 未安装)')
    return undefined
  }
  const map = readLanguageBlock(fs.readFileSync(target, 'utf8'), lang)
  if (map === undefined) {
    problems.push('在 ' + pkg + ' 的 ' + file + ' 里找不到语言块 ' + lang)
    return undefined
  }
  return map
}

/** 读 src/constants.ts 里的字符串数组字面量 */
function readStringArray(source, name) {
  const start = source.search(new RegExp('export const ' + name + '\\b'))
  if (start < 0) return undefined
  const assign = source.indexOf('=', start)
  const open = source.indexOf('[', assign)
  const close = source.indexOf(']', open)
  if (assign < 0 || open < 0 || close < 0) return undefined
  const body = source.slice(open + 1, close)
  return [...body.matchAll(/'((?:[^'\\]|\\.)*)'/g)].map((match) => match[1].replace(/\\'/g, "'"))
}

/** 读字符串常量(去掉引号) */
function readStringConst(source, name) {
  const at = source.search(new RegExp('export const ' + name + '\\b'))
  if (at < 0) return undefined
  const assign = source.indexOf('=', at)
  if (assign < 0) return undefined
  /* 取值里可能带引号(例如选择器), 因此先认引号再逐字扫到配对的同一种引号 */
  const open = source.slice(assign + 1).search(/['"`]/) + assign + 1
  if (open <= assign) return undefined
  const quote = source[open]
  let out = ''
  for (let i = open + 1; i < source.length; i += 1) {
    const ch = source[i]
    if (ch === '\\') { out += source[i + 1]; i += 1; continue }
    if (ch === quote) return out
    out += ch
  }
  return undefined
}

/** 读单个正则常量的 pattern 串(不编译, 逐字对账) */
function readRegExpConst(source, name) {
  const at = source.search(new RegExp('export const ' + name + '\\b'))
  if (at < 0) return undefined
  const assign = source.indexOf('=', at)
  if (assign < 0) return undefined
  const match = /\/((?:[^\/\\\n]|\\.)+)\/[a-z]*/.exec(source.slice(assign + 1))
  return match === null ? undefined : match[1]
}

/** 读正则数组的 pattern 串(不编译, 逐字对账) */
function readRegExpArray(source, name) {
  const start = source.search(new RegExp('export const ' + name + '\\b'))
  if (start < 0) return undefined
  const assign = source.indexOf('=', start)
  const open = source.indexOf('[', assign)
  const close = source.indexOf(']', open)
  if (assign < 0 || open < 0 || close < 0) return undefined
  return [...source.slice(open + 1, close).matchAll(/\/((?:[^/\\\n]|\\.)+)\/[a-z]*/g)].map((match) => match[1])
}

const constants = fs.readFileSync(path.join(root, 'src/constants.ts'), 'utf8')
const takeTime = readStringArray(constants, 'TAKE_TIME_TEXTS')
const held = readStringArray(constants, 'HOST_HELD_PATTERNS')
const waitPatterns = readStringArray(constants, 'HOST_WAIT_PATTERNS')
const askLabels = readStringArray(constants, 'ASK_REOPEN_LABELS')
const submitTexts = readStringArray(constants, 'SUBMIT_TEXTS')
const modelSelector = readStringConst(constants, 'MODEL_SELECTOR_BUTTON')
const countdownPatterns = readRegExpArray(constants, 'COUNTDOWN_PATTERNS')
const autoRejectPatterns = readRegExpArray(constants, 'HOST_AUTO_REJECT_PATTERNS')
const recommendedPattern = readRegExpConst(constants, 'RECOMMENDED_SUFFIX_PATTERN')
const pausedPatterns = readRegExpArray(constants, 'PAUSED_TEXT_PATTERNS')

for (const [name, value] of Object.entries({
  TAKE_TIME_TEXTS: takeTime,
  HOST_HELD_PATTERNS: held,
  HOST_WAIT_PATTERNS: waitPatterns,
  ASK_REOPEN_LABELS: askLabels,
  SUBMIT_TEXTS: submitTexts,
  COUNTDOWN_PATTERNS: countdownPatterns,
  HOST_AUTO_REJECT_PATTERNS: autoRejectPatterns,
  PAUSED_TEXT_PATTERNS: pausedPatterns,
})) {
  if (value === undefined) problems.push('src/constants.ts 里读不到 ' + name)
}
if (modelSelector === undefined) problems.push('src/constants.ts 里读不到 MODEL_SELECTOR_BUTTON')

const expectEqual = (label, actual, expected) => {
  if (actual !== expected) problems.push(label + ' 应为 ' + JSON.stringify(expected) + ', 宿主实际为 ' + JSON.stringify(actual))
}

if (takeTime !== undefined && held !== undefined && askLabels !== undefined && submitTexts !== undefined
  && waitPatterns !== undefined && countdownPatterns !== undefined && pausedPatterns !== undefined
  && autoRejectPatterns !== undefined) {
  for (const [index, lang] of [['0', 'zh'], ['1', 'en']]) {
    const question = readHostCopy('@deepseek-ai/dsh-client-ui-user-questions', 'src/client/locales.ts', lang, 'user-questions ' + lang)
    const conversation = readHostCopy('@deepseek-ai/dsh-client-ui-conversation', 'src/client/locales.ts', lang, 'conversation ' + lang)
    const selection = readHostCopy('@deepseek-ai/dsh-client-ui-model-selection', 'src/client/locales.ts', lang, 'model-selection ' + lang)
    const baseFile = lang === 'zh' ? 'src/locales/zh.ts' : 'src/locales/en.ts'
    const base = readHostCopy('@deepseek-ai/dsh-client-locale', baseFile, lang, 'locale ' + lang)

    if (question !== undefined) {
      expectEqual('wait.takeTime (' + lang + ')', question.get('wait.takeTime'), takeTime[Number(index)])
      expectEqual('wait.held (' + lang + ')', question.get('wait.held'), held[Number(index)])
      const countdown = question.get('wait.countdown')
      const paused = question.get('wait.paused')
      if (countdown === undefined || !countdown.includes('{seconds}')) {
        problems.push('wait.countdown (' + lang + ') 缺少 {seconds} 占位符: ' + JSON.stringify(countdown))
      } else {
        const rendered = countdown.replace('{seconds}', '12')
        const rule = countdownPatterns[Number(index) * 2]
        if (!(new RegExp(rule).test(rendered))) {
          problems.push('countdown 规则读不出 ' + lang + ' 的宿主文案 ' + JSON.stringify(countdown))
        }
      }
      if (paused === undefined || !paused.includes('{seconds}')) {
        problems.push('wait.paused (' + lang + ') 缺少 {seconds} 占位符: ' + JSON.stringify(paused))
      } else {
        const rendered = paused.replace('{seconds}', '12')
        const rule = countdownPatterns[Number(index) * 2 + 1]
        if (!(new RegExp(rule).test(rendered))) {
          problems.push('paused 规则读不出 ' + lang + ' 的宿主文案 ' + JSON.stringify(paused))
        }
        const mark = pausedPatterns[Number(index)]
        if (!(new RegExp(mark).test(rendered))) {
          problems.push('暂停态特征读不出 ' + lang + ' 的宿主文案 ' + JSON.stringify(paused))
        }
      }
      const rejectCountdown = question.get('wait.rejectCountdown')
      if (rejectCountdown === undefined || !rejectCountdown.includes('{seconds}')) {
        problems.push('wait.rejectCountdown (' + lang + ') 缺少 {seconds} 占位符: ' + JSON.stringify(rejectCountdown))
      } else {
        const rendered = rejectCountdown.replace('{seconds}', '12')
        const rejectRule = autoRejectPatterns[Number(index)]
        if (rejectRule === undefined || !(new RegExp(rejectRule).test(rendered))) {
          problems.push('HOST_AUTO_REJECT_PATTERNS 读不出 ' + lang + ' 的宿主自动拒绝文案 ' + JSON.stringify(rejectCountdown))
        }
        if (countdownPatterns.some((rule) => new RegExp(rule).test(rendered))) {
          problems.push('COUNTDOWN_PATTERNS 把 ' + lang + ' 的宿主自动拒绝文案误识别为前台倒计时: ' + JSON.stringify(rejectCountdown))
        }
      }
    }

    if (conversation !== undefined) {
      expectEqual('ask.reopen (' + lang + ')', conversation.get('ask.reopen'), askLabels[Number(index)])
      expectEqual('ask.review (' + lang + ')', conversation.get('ask.review'), askLabels[Number(index) + 2])
      const pending = conversation.get('ask.pending') ?? ''
      const marker = lang === 'zh' ? waitPatterns[1] : waitPatterns[4]
      if (!pending.includes(marker)) {
        problems.push('ask.pending (' + lang + ') 不再包含识别子串 ' + JSON.stringify(marker) + ': ' + JSON.stringify(pending))
      }
    }

    if (base !== undefined) {
      expectEqual('submit (' + lang + ')', base.get('submit'), submitTexts[Number(index)])
    }

    const composerFile = path.join(root, 'node_modules', '@deepseek-ai/dsh-client-ui-user-questions', 'src/client/QuestionComposer.tsx')
    if (!fs.existsSync(composerFile)) {
      skipped.push('QuestionComposer.tsx')
    } else {
      /* 推荐后缀是宿主的文案约定: 插件靠它认出预选值, 宿主改了就认不出 */
      const hostPattern = /const suffix = \/((?:[^\/\\\n]|\\.)+)\/[a-z]*/.exec(fs.readFileSync(composerFile, 'utf8'))
      if (hostPattern === null) {
        problems.push('宿主 QuestionComposer.tsx 里找不到推荐后缀正则')
      } else if (recommendedPattern === undefined || recommendedPattern !== hostPattern[1]) {
        problems.push('RECOMMENDED_SUFFIX_PATTERN 与宿主不一致: 插件 ' + JSON.stringify(recommendedPattern) + ', 宿主 ' + JSON.stringify(hostPattern[1]))
      }
    }

    if (selection !== undefined) {
      const aria = selection.get('trigger.aria') ?? ''
      const prefix = lang === 'zh' ? '选择模型' : 'Select model'
      if (!aria.startsWith(prefix) || !(modelSelector ?? '').includes(prefix)) {
        problems.push('trigger.aria (' + lang + ') 前缀漂移: 宿主 ' + JSON.stringify(aria) + ', 选择器 ' + JSON.stringify(modelSelector))
      }
    }
  }
}

if (skipped.length > 0) {
  const message = '宿主文案对账跳过: ' + skipped.join(', ')
  if (strict) problems.push(message + ' (--strict 要求先安装这些宿主包)')
  else console.warn('check-host-copy: ' + message)
}

if (problems.length > 0) {
  console.error('check-host-copy: 宿主文案对账未通过')
  for (const problem of problems) console.error('  - ' + problem)
  process.exit(1)
}
console.log('check-host-copy: 通过, 宿主文案与插件识别常量一致')
