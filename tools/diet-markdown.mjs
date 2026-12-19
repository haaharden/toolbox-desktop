// Parsing is deliberately conservative. A warning blocks the whole write until the
// source is disambiguated in the private sidecar. Never evaluate Markdown or URLs.
export function requireInput(condition, description) {
  if (!condition) throw Error(description)
}
const check = requireInput
export function object(value, keys, where) {
  check(value && typeof value === 'object' && !Array.isArray(value) &&
    Object.keys(value).every(k => keys.includes(k)), '无效或未知字段 · ' + where)
  return value
}

function split(text, separator) {
  const pieces = []
  let level = 0, current = ''
  for (const ch of text) {
    if ('（(【['.includes(ch)) level++
    if ('）)】]'.includes(ch)) level--
    if (level < 0) return []
    if (level === 0 && separator.test(ch)) { pieces.push(current.trim()); current = '' }
    else current += ch
  }
  return level === 0 ? [...pieces, current.trim()] : []
}

function quantities(text, count, pairing) {
  if (count === 1) return [text]
  const marker = /[（(]?\s*(?:(?:按顺序|依次|分别)(?:对应|为)?|对应)\s*[）)]?[：:]?\s*/g
  const marked = /依次|分别|对应|按顺序/.test(pairing)
  const amounts = text.replace(marker, ' ').trim()
  const values = split(amounts, marked ? /[、，,；;／/]/ : /[、，,；;]/)
  if (!values.length) return null
  if (marked || values.length > 1) {
    if (values.length !== count || values.some(v => !v || /^[\d.\s~-]+$/.test(v))) return null
    // 生重、熟重 can describe two states of one shared amount.
    if (!marked && values.some(v => !/^[\d０-９半一二三四五六七八九十]/.test(v))) return null
    return values
  }
  if (/(?:各|任选|共选|二选一|三选一|择一|每种|每项|合计|共计)/.test(pairing)) return Array(count).fill(text)
  return null
}

function ruleReferences(content, heading) {
  const body = content.replace(/^(?:[-*+]\s+)?(?:\*\*)?/, '')
  const marker = /(?:食谱|编号|第)\s*(\d{2}(?:[、，,]\s*\d{2})*)(?!\d)/g
  const prefix = body.match(/^(\d{2}(?:[、，,]\s*\d{2})*)(?=[：:号道《.．）)]|\s+(?!克|毫升|分钟|秒|g\b|ml\b))/)
  const title = heading.match(/^\*\*(\d{2}(?:[、，,]\s*\d{2})*)(?=\s|[：:号道《.．）)*])/)
  const bracket = /[（(【[]\s*(\d{2}(?:[、，,]\s*\d{2})*)\s*[）)】\]]/g
  const hits = [prefix, title, ...body.matchAll(marker), ...heading.matchAll(marker), ...body.matchAll(bracket)]
    .filter(Boolean).map(m => m[1].match(/\d{2}/g))
  if (!hits.length || hits.some(ids => ids.join() !== hits[0].join())) return null
  if (/\d{2}\s*[-—~～至]\s*\d{2}/.test(body)) return null
  return hits[0]
}

function autoParts(sentence, kind, items) {
  const original = sentence.replace(/[。；;]\s*$/, '').trim()
  if (kind === 'seasoning' && /^(原味|无|无需调味|不加调味料)(?:[（(].*[）)])?$/.test(original)) return []
  const phrases = split(original, /[、，,；;。]/)
  if (!phrases.length) return null
  const out = []
  let pending = []
  for (const phrase of phrases) {
    if (/^另配/.test(phrase)) pending = []
    const piece = phrase.replace(/^另配\s*/, '')
    if (!piece) return null
    const choices = items.filter(i => i.kind === kind && piece.startsWith(i.name) &&
      /^(?:$|\s*(?:各|约|共|半|少许|适量|可省|一点|一|两|三|四|五|六|七|八|九|十|[\d０-９（(]))/.test(piece.slice(i.name.length)))
    if (choices.length !== 1) return null
    const item = choices[0]
    let amount = piece.slice(item.name.length).trim()
    const optional = /可省|可选/.test(amount)
    amount = amount.replace(/[（(](?:可省|可选)[）)]/g, '').trim()
    if (pending.length && amount && !amount.startsWith('各')) return null
    if (amount.startsWith('各')) {
      amount = amount.slice(1).trim()
      if (!amount) return null
      for (const i of pending) Object.assign(out[i], { amount, optional })
    }
    if (items.some(i => i.kind === kind && i.name && amount.includes(i.name))) return null
    if (/(?:另配|换成|或者|任选|依次|分别|[及和与或加配])/.test(amount.replace(/[（(][^）)]*[）)]/g, ''))) return null
    if (amount || optional) pending = []
    else pending.push(out.length)
    out.push({ kind, name: item.name, amount, optional })
  }
  return out
}

export function parseMarkdown(markdown, supplement = {}) {
  object(supplement, ['items', 'recipes', 'rules', 'notices'], '补充文件')
  const { items: overrides = {}, recipes: corrections = {}, rules = {}, notices = [] } = supplement
  for (const map of [overrides, corrections, rules]) check(map && !Array.isArray(map) && typeof map === 'object', '映射应为对象')
  const unused = [overrides, corrections, rules].map(map => new Set(Object.keys(map)))
  const issues = [], items = [], recipes = [], intro = [], blocks = [], references = []
  const issue = (line, problem) => issues.push({ line, problem })
  const sections = ['食材清单', '调料与用量', '食材替换', '一人份食谱', '参考资料']
  const seen = new Set()
  let title = '', section = '', category = '', group, recipe, block, heading = '', hasTable = false
  const lines = markdown.split(/\r\n?|\n/)
  function finishCategory(line) {
    if (category && !hasTable) issue(line, '分类缺少条目')
    category = ''
    hasTable = false
  }
  for (let index = 0; index < lines.length; index++) {
    const line = index + 1, raw = lines[index], text = raw.trim()
    if (!text) { if (section === '食材替换') block = null; continue }
    if (/^#\s+/.test(text) && !title && !section) { title = text.replace(/^#\s+/, ''); continue }
    if (/^##\s+/.test(text)) {
      finishCategory(line)
      section = text.replace(/^##\s+/, '')
      if (!sections.includes(section) || seen.has(section)) issue(line, '未知或重复章节')
      seen.add(section)
      continue
    }
    if (section === sections[0] || section === sections[1]) {
      if (/^###\s+/.test(text)) {
        finishCategory(line)
        category = text.replace(/^###\s+/, '')
        continue
      }
      const cells = text.replace(/^\|/, '').replace(/\|$/, '').split(/(?<!\\)\|/).map(v => v.trim().replaceAll('\\|', '|'))
      if (!category || cells.length !== 3) { issue(line, '需要分类和三列表格'); continue }
      if (cells.every(v => /^:?-{2,}:?$/.test(v)) || (/名称|食材|调料|调味/.test(cells[0]) && /量/.test(cells[1]) && /用法|方法|用途|搭配/.test(cells[2]))) continue
      const [names, amount, usage] = cells
      if (!names || !amount) { issue(line, '表格缺少名称或用量'); continue }
      hasTable = true
      const kind = section === sections[0] ? 'ingredient' : 'seasoning'
      const parts = split(names.replace(/[（(](?:任选一种|任选其一|任选一|二选一|三选一|共选)[）)]$/, ''), /、/)
      const values = quantities(amount, parts.length, text)
      if (!parts.length || parts.includes('')) issue(line, '请核对同组名称')
      parts.forEach((name, i) => {
        const plainKey = kind + ':' + name
        const key = Object.hasOwn(overrides, line + ':' + plainKey) ? line + ':' + plainKey : plainKey
        const update = Object.hasOwn(overrides, key) ? overrides[key] : {}
        object(update, ['key', 'name', 'category', 'amount', 'usage', 'pairing'], 'items 第 ' + line + ' 行')
        unused[0].delete(key)
        if (!values && !update.amount) issue(line, '多项用量需逐项指明或明确共选')
        if (items.some(i => i.key === (update.key ?? plainKey))) issue(line, '条目重名，请按行号提供独立 key')
        items.push({ key: plainKey, kind, name, category, amount: values?.[i] ?? amount, usage, pairing: raw, ...update })
      })
    } else if (section === '食材替换') {
      const label = text.match(/^\*\*([^*]+)\*\*[：:]?$/)
      if (label) { heading = text; block = null; continue }
      if (!block || /^(?:[-*+]|\d+[.)])\s+/.test(text)) {
        block = { line, heading, lines: [] }
        blocks.push(block)
      }
      block.lines.push(raw)
    } else if (section === '一人份食谱') {
      if (/^###\s+/.test(text)) {
        group = { name: text.replace(/^###\s+/, ''), note: [], tip: [] }
        recipe = null
      } else if (text.startsWith('#')) {
        const match = text.match(/^####\s+(\d{2})[\s　]+(.+)$/)
        if (!match || !group) { issue(line, '需要分组、两位编号和菜名'); continue }
        recipe = { line, number: match[1], name: match[2], group, fields: {}, steps: [], rules: [], substitutes: [] }
        if (recipes.some(r => r.number === recipe.number)) issue(line, '重复食谱编号')
        recipes.push(recipe)
      } else if (!group) intro.push(raw)
      else if (!recipe) (text.startsWith('>') ? group.tip : group.note).push(raw)
      else {
        const field = text.match(/^\*\*(食材|调味)[：:]?\*\*[\s　：:]+(.+)$/)
        if (field && !recipe.fields[field[1]]) recipe.fields[field[1]] = { line, sentence: field[2] }
        else if (/^\d+[.)、．]\s*\S/.test(text)) recipe.steps.push(raw)
        else if (/^\s{2,}/.test(raw) && recipe.steps.length && !field) recipe.steps.push(raw)
        else issue(line, '食谱中有重复或未识别行')
      }
    } else if (section === '参考资料') {
      if (!/^(?:\d+[.、)．]|\[\d+\])/.test(text) || !/https?:\/\/\S+/.test(text)) issue(line, '请核对编号参考链接')
      else references.push(text)
    } else issue(line, '未识别内容')
  }
  finishCategory(lines.length)
  if (!title) issue(1, '缺少标题')
  for (const required of ['食材清单', '调料与用量', '一人份食谱']) if (!seen.has(required)) issue(1, '缺少' + required)
  if (!recipes.length || !items.some(i => i.kind === 'ingredient') || !items.some(i => i.kind === 'seasoning')) issue(1, '缺少食谱、食材或调味料数据')

  for (const b of blocks) {
    const line = String(b.line)
    const rule = Object.hasOwn(rules, line) ? rules[line] : undefined
    unused[2].delete(line)
    if (rule !== undefined) object(rule, ['numbers', 'parts', 'match'], '替换规则第 ' + line + ' 行')
    const content = b.lines.join('\n')
    const text = [b.heading, content].filter(Boolean).join('\n')
    if (rule && rule.match !== content) { issue(b.line, '补充规则原文与当前段落不符'); continue }
    // Never treat weights or an unrelated two-digit number in prose as a recipe ID.
    const ids = rule?.numbers ?? ruleReferences(content,b.heading)
    if (!Array.isArray(ids) || !ids.length || ids.some(id => typeof id !== 'string') || new Set(ids).size !== ids.length) {
      issue(b.line, '替换规则需按段明确关联编号'); continue
    }
    for (const number of ids) {
      const r = recipes.find(r => r.number === number)
      if (!r) { issue(b.line, '替换规则没有匹配食谱'); continue }
      r.rules.push(text)
      if (rule && !Array.isArray(rule.parts)) { issue(b.line, '请指定替换项列表，纯文字规则使用空数组'); continue }
      if (rule?.parts) r.substitutes.push(...rule.parts.map(p => ({ ...p, substitute: true })))
      else if (!corrections[r.number]?.parts) {
        const body = content.replace(/[（(【[]\s*(?:食谱|第|编号)?\s*\d{2}(?:[、，,]\s*\d{2})*[道号]?\s*[）)】\]]/g, '').trim()
        const replacement = body.match(/(?:可换成|可替换为|可换|替换为|换成|改用)\s*([^。；，\n]+)[。；]?$/)?.[1]?.trim()
        const candidates = items.filter(i => i.name === replacement)
        if (candidates.length === 1) {
          const { kind, name } = candidates[0]
          r.substitutes.push({ kind, name, amount: '', substitute: true })
        } else if (!corrections[r.number]?.parts) issue(b.line, '替代项需用补充数据明确或标记为纯文字规则')
      }
    }
  }
  const prepared = recipes.map(r => {
    const patch = Object.hasOwn(corrections, r.number) ? corrections[r.number] : {}
    object(patch, ['parts', 'servings', 'mealTags', 'tip', 'replacement', 'groupNote', 'intro'], '食谱第 ' + r.line + ' 行')
    unused[1].delete(r.number)
    if (!r.steps.length) issue(r.line, '食谱缺少步骤')
    const parts = []
    for (const [label, kind] of [['食材', 'ingredient'], ['调味', 'seasoning']]) {
      const field = r.fields[label]
      if (!field) { issue(r.line, '食谱缺少' + label); continue }
      if (patch.parts !== undefined) continue
      const parsed = autoParts(field.sentence, kind, items)
      if (!parsed) issue(field.line, label + '有未识别项，请按编号补全 parts')
      else parts.push(...parsed)
    }
    return { number: r.number, name: r.name, servings: '1 人份', group: r.group.name,
      intro: intro.join('\n'), groupNote: r.group.note.join('\n'), tip: r.group.tip.join('\n'),
      replacement: r.rules.join('\n\n'), ingredients: [r.fields.食材?.sentence ?? ''],
      seasonings: [r.fields.调味?.sentence ?? ''], steps: r.steps.join('\n'), ...patch,
      parts: [...(patch.parts ?? parts), ...r.substitutes] }
  })
  if (unused.some(set => set.size)) issue(1, '有未命中的补充映射')
  return { title, markdown, items, recipes: prepared, notices, issues, blocks, references }
}
