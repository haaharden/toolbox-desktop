import { useMemo, useState } from 'react'
import type { PluginUIProps } from '@toolbox/sdk'
import { Button, Checkbox, ConfirmDialog, Dialog, Input, Select, Textarea } from '@toolbox/ui'
import { Library } from './library'
import { Icon } from '../../ui/icons'
import { errorText, muted } from '../../ui/shared'
import {
  dietItemKindLabels,
  dietMealTagLabels,
  dietSafetyLabels,
  dietSeverityLabels,
  type DietGuideData,
  type DietItem,
  type DietItemKind,
  type DietMealTag,
  type DietRecipe, type RecipeExtra, type Part, type DietView, recipeParts, partLabel, tolerance,
  type DietSafety,
  type DietSeverity,
} from '../shared'

const MEAL_TAGS: DietMealTag[] = ['breakfast', 'lunch', 'dinner', 'snack']
const INGREDIENT_CATS = ['主食', '蛋白', '蔬菜', '水果', '饮品'] as const
const SEASONING_CATS = ['油类', '基础咸鲜', '香料/葱姜', '酱汁'] as const
const MINEFIELD_CATS = ['高硫', '高FODMAP', '辛辣刺激', '重油重盐', '发酵/酱料', '乳糖/麸质', '习惯'] as const

const pillBtn = 'cursor-pointer rounded-full border border-solid px-2.5 py-0.5 font-[inherit] text-[12px] transition-colors'
const chipIdle = 'border-[var(--tb-border)] bg-[var(--tb-surface-subtle)] text-[var(--tb-muted)] hover:border-[var(--tb-border-strong)] hover:text-[var(--tb-text)]'
const chipActive = 'border-[var(--tb-warm-border)] bg-[var(--tb-warm-surface)] font-semibold text-[var(--tb-warm)]'

function severityStyle(severity: DietSeverity) {
  if (severity === 'high') {
    return 'border-[var(--tb-danger-border)] bg-[var(--tb-danger-surface)] text-[var(--tb-danger)]'
  }
  if (severity === 'medium') {
    return 'border-[var(--tb-warning)]/35 bg-[var(--tb-warning-surface)] text-[var(--tb-warning)]'
  }
  return 'border-[var(--tb-border-strong)] bg-[var(--tb-surface-2)] text-[var(--tb-muted)]'
}

function buildCopyableMenu(guide: DietGuideData): string {
  const lines: string[] = ['【饮食菜单与个人雷区】']
  const recipes = guide.recipes
  if (recipes.length) {
    lines.push('', '一、食谱')
    for (const r of recipes) {
      const tags = r.mealTags.map(t => dietMealTagLabels[t]).join('/')
      const parts = [
        `• ${r.name}${tags ? `（${tags}）` : ''}`,
        r.safePortion ? `参考量：${r.safePortion}` : '',
        r.safety === 'caution' ? '[限量]' : '',
      ].filter(Boolean)
      lines.push(parts.join(' · '))
      if (r.ingredients.length) lines.push(`  食材：${r.ingredients.join('、')}`)
      if (r.seasonings.length) lines.push(`  调料：${r.seasonings.join('、')}`)
      if (r.steps) lines.push(`  做法：${r.steps.replace(/\n+/g, '；')}`)
      if (r.note) lines.push(`  注意：${r.note.replace(/\n+/g, '；')}`)
    }
  }
  const ingredients = guide.items.filter(i => i.kind === 'ingredient')
  if (ingredients.length) {
    lines.push('', '二、食材参考')
    for (const it of ingredients) {
      lines.push(`• ${it.name}${it.safeAmount ? `（参考量：${it.safeAmount}）` : ''}${' [' + tolerance(it) + ']'}${it.note ? ` - ${it.note}` : ''}`)
    }
  }
  const seasonings = guide.items.filter(i => i.kind === 'seasoning')
  if (seasonings.length) {
    lines.push('', '三、调味料')
    for (const it of seasonings) {
      lines.push(`• ${it.name}${it.safeAmount ? `（参考量：${it.safeAmount}）` : ''}${' [' + tolerance(it) + ']'}${it.note ? ` - ${it.note}` : ''}`)
    }
  }
  const minefields = guide.items.filter(i => i.kind === 'minefield')
  if (minefields.length) {
    lines.push('', '四、雷区忌口（务必避开）')
    for (const it of minefields) {
      lines.push(`• [${dietSeverityLabels[it.severity]}] ${it.name}${it.reaction ? `：${it.reaction}` : ''}${it.note ? `（${it.note}）` : ''}`)
    }
  }
  return lines.join('\n')
}

function RecipeDialog({
  recipe,
  guide,
  invoke,
  close,
  onSaved,
}: Pick<PluginUIProps, 'invoke'> & {
  guide: DietView
  recipe?: DietRecipe
  close: () => void
  onSaved: () => void
}) {
  const [name, setName] = useState(recipe?.name ?? '')
  const [mealTags, setMealTags] = useState<DietMealTag[]>(recipe?.mealTags ?? ['lunch', 'dinner'])
  const [safety, setSafety] = useState<'safe' | 'caution'>(recipe?.safety ?? 'caution')
  const [safePortion, setSafePortion] = useState(recipe?.safePortion ?? '')
  const [extra, setExtra] = useState<RecipeExtra>(() => ({
    number:'', group:'', servings:'', intro:'', groupNote:'', tip:'', replacement:'', base:'',
    ...recipe?.extra, parts: recipe ? recipeParts(recipe, guide.items) : [],
  }))
  const [dirty, setDirty] = useState(false)
  function parts(next: Part[]) { setDirty(true); setExtra({ ...extra, parts:next }) }
  function update(index: number, change: Partial<Part>) {
    parts(extra.parts.map((p,i) => i === index ? { ...p, ...change } : p))
  }
  const labels = (kind: Part['kind']) => extra.parts.filter(p => !p.substitute && p.kind === kind).map(partLabel)
  const [steps, setSteps] = useState(recipe?.steps ?? '')
  const [note, setNote] = useState(recipe?.note ?? '')
  const [pinned, setPinned] = useState(recipe?.pinned ?? false)
  const [busy, setBusy] = useState(false)
  const [confirmDelete, setConfirmDelete] = useState(false)
  const [error, setError] = useState('')

  const toggleTag = (tag: DietMealTag) => {
    setMealTags(prev => (prev.includes(tag) ? prev.filter(t => t !== tag) : [...prev, tag]))
  }

  async function submit() {
    if (!name.trim() || busy) return
    setBusy(true)
    setError('')
    try {
      await invoke('saveDietRecipe', {
        ...(recipe ? { id: recipe.id, updatedAt: recipe.updatedAt } : {}),
        name: name.trim(),
        mealTags,
        safety,
        safePortion: safePortion.trim(),
        extra,
        ingredients: !dirty && recipe ? recipe.ingredients : labels('ingredient'),
        seasonings: !dirty && recipe ? recipe.seasonings : labels('seasoning'),
        steps,
        note,
        pinned,
      })
      onSaved()
      close()
    } catch (err) {
      setError(errorText(err))
    } finally {
      setBusy(false)
    }
  }

  async function remove() {
    if (!recipe || busy) return
    setBusy(true)
    try {
      await invoke('deleteDietRecipe', { id: recipe.id, updatedAt: recipe.updatedAt })
      onSaved()
      close()
    } catch (err) {
      setError(errorText(err))
    } finally {
      setBusy(false)
      setConfirmDelete(false)
    }
  }

  return <>
    <Dialog open size="md" title={recipe ? '编辑食谱' : '新增食谱'} onClose={() => { if (!busy) close() }}
      formProps={{
        onSubmit: e => { e.preventDefault(); void submit() },
        onKeyDown: e => { if ((e.ctrlKey || e.metaKey) && e.key === 'Enter') { e.preventDefault(); void submit() } },
      }}
      footer={<div className="grid gap-2">
        {error && <p role="alert" className="m-0 rounded-[8px] border border-solid border-[var(--tb-danger-border)] bg-[var(--tb-danger-surface)] px-3 py-1.5 text-[12.5px] text-[var(--tb-danger)]">{error}</p>}
        <div className="flex items-center gap-2">
          {recipe && <Button tone="danger" disabled={busy} onClick={() => setConfirmDelete(true)}>删除</Button>}
          <div className="ml-auto flex gap-2">
            <Button disabled={busy} onClick={close}>取消</Button>
            <Button tone="primary" type="submit" disabled={busy || !name.trim()}>保存食谱</Button>
          </div>
        </div>
      </div>}>
      <div className="grid gap-3">
        <div className="grid gap-3 min-[460px]:grid-cols-[minmax(0,1fr)_160px]">
          <label className="grid gap-1 text-[12.5px] font-semibold text-[var(--tb-text)]">食谱名称
            <Input autoFocus required value={name} onChange={e => setName(e.currentTarget.value)} placeholder="如：清蒸鲈鱼、南瓜小米粥" />
          </label>
          <label className="grid gap-1 text-[12.5px] font-semibold text-[var(--tb-text)]">参考量
            <Input value={safePortion} onChange={e => setSafePortion(e.currentTarget.value)} placeholder="如：150g / 半条" />
          </label>
        </div>

        <div className="flex flex-wrap items-center gap-x-5 gap-y-2">
          <div className="flex items-center gap-1.5">
            <span className="text-[12px] font-semibold text-[var(--tb-muted)]">适用餐次</span>
            {MEAL_TAGS.map(tag => <button key={tag} type="button" onClick={() => toggleTag(tag)}
              className={pillBtn + ' ' + (mealTags.includes(tag) ? chipActive : chipIdle)}>
              {dietMealTagLabels[tag]}
            </button>)}
          </div>
          <div className="flex items-center gap-1.5">
            <span className="text-[12px] font-semibold text-[var(--tb-muted)]">个人耐受</span>
            {(['safe', 'caution'] as const).map(level => <button key={level} type="button" onClick={() => setSafety(level)}
              className={pillBtn + ' ' + (safety === level ? chipActive : chipIdle)}>
              {dietSafetyLabels[level]}
            </button>)}
          </div>
        </div>

        <div className="grid grid-cols-3 gap-2">
          {(['number','group','servings'] as const).map((k,i) => <label key={k} className="grid min-w-0 gap-1 text-[13px]">
            {['编号','分组','份数'][i]}<Input value={extra[k]} onChange={e => setExtra({...extra,[k]:e.currentTarget.value})} />
          </label>)}
        </div>
        <div className="grid min-w-0 gap-2 rounded-xl bg-[var(--tb-surface-2)] p-3 text-[13px]">
          <strong>每份用量</strong>
          {extra.parts.map((p,i) => {
            const options = guide.items.filter(it => it.kind === p.kind)
            return <div key={i} className="grid gap-2 border-0 border-b border-solid border-[var(--tb-border)] pb-2">
              <div className="flex flex-wrap items-center gap-2">
                <span>{dietItemKindLabels[p.kind]}</span>
                <Select aria-label="关联条目" className="min-w-28 flex-1" value={p.itemId} onValueChange={itemId => {
                  const item = options.find(x => x.id === itemId)
                  update(i,{itemId, name:item?.name ?? p.name})
                }}>
                  <option value="">不关联</option>
                  {p.itemId && !options.some(x => x.id === p.itemId) && <option value={p.itemId}>关联条目已删除</option>}
                  {options.map(it => <option key={it.id} value={it.id}>{[it.name,it.category].filter(Boolean).join(' · ')}</option>)}
                </Select>
                <Checkbox checked={p.optional} onChange={() => update(i,{optional:!p.optional})}>可省</Checkbox>
                <Checkbox checked={p.substitute} onChange={() => update(i,{substitute:!p.substitute})}>替换项</Checkbox>
                <Button tone="quiet" onClick={() => parts(extra.parts.filter((_,j) => j !== i))}>移除</Button>
              </div>
              <div className="grid grid-cols-2 gap-2">
                <Input required value={p.name} aria-label="用料名称" placeholder="名称" onChange={e => update(i,{name:e.currentTarget.value,itemId:''})} />
                <Input value={p.amount} aria-label="食谱用量" placeholder="用量与条件" onChange={e => update(i,{amount:e.currentTarget.value})} />
              </div>
            </div>
          })}
          <div className="flex flex-wrap gap-2">
            {(['ingredient','seasoning'] as const).map(kind => <Button key={kind}
              onClick={() => parts([...extra.parts,{kind,itemId:'',name:'',amount:'',optional:false,substitute:false}])}>
              <Icon name="plus" />{dietItemKindLabels[kind]}</Button>)}
          </div>
        </div>
        {(['replacement','intro','groupNote','tip'] as const).map((k,i) =>
          <label key={k} className="grid min-w-0 gap-1 text-[13px]">{['替换规则','通用说明','分组说明','熟度提示'][i]}
            <Textarea rows={1} autoGrow value={extra[k]} onChange={e => setExtra({...extra,[k]:e.currentTarget.value})} />
          </label>)}
        <label className="grid gap-1 text-[12.5px] font-semibold text-[var(--tb-text)]">做法 / 烹饪叮嘱
          <Textarea rows={3} autoGrow value={steps} onChange={e => setSteps(e.currentTarget.value)} placeholder="水开上锅蒸 8 分钟，倒掉腥水，淋少许热油和盐…" />
        </label>

        <label className="grid gap-1 text-[12.5px] font-semibold text-[var(--tb-text)]">备注（可选）
          <Textarea rows={1} autoGrow value={note} onChange={e => setNote(e.currentTarget.value)} placeholder="如：老爸拿手菜，吃完无腹胀" />
        </label>

        <Checkbox checked={pinned} onChange={e => setPinned(e.currentTarget.checked)}>收藏食谱</Checkbox>
      </div>
    </Dialog>
    {recipe && confirmDelete && <ConfirmDialog open size="sm" title="删除食谱？" description={`将删除「${recipe.name}」。`}
      confirmLabel="删除" cancelLabel="取消" onClose={() => setConfirmDelete(false)} onConfirm={() => void remove()} />}
  </>
}

function DietItemDialog({
  item,
  defaultKind,
  invoke,
  close,
  onSaved,
}: Pick<PluginUIProps, 'invoke'> & {
  item?: DietItem
  defaultKind: DietItemKind
  close: () => void
  onSaved: () => void
}) {
  const kind = item?.kind ?? defaultKind
  const [pending, setPending] = useState(item ? tolerance(item) === '待确认' : kind !== 'minefield')
  const [pairing, setPairing] = useState(item?.extra?.pairing ?? '')
  const [usage, setUsage] = useState(item?.extra?.usage ?? '')
  const [name, setName] = useState(item?.name ?? '')
  const [category, setCategory] = useState(item?.category ?? '')
  const [safety, setSafety] = useState<DietSafety>(item?.safety ?? (defaultKind === 'minefield' ? 'avoid' : 'caution'))
  const [severity, setSeverity] = useState<DietSeverity>(item?.severity ?? 'high')
  const [safeAmount, setSafeAmount] = useState(item?.safeAmount ?? '')
  const [reaction, setReaction] = useState(item?.reaction ?? '')
  const [note, setNote] = useState(item?.note ?? '')
  const [pinned, setPinned] = useState(item?.pinned ?? false)
  const [busy, setBusy] = useState(false)
  const [confirmDelete, setConfirmDelete] = useState(false)
  const [error, setError] = useState('')

  const catPresets = kind === 'ingredient' ? INGREDIENT_CATS : kind === 'seasoning' ? SEASONING_CATS : MINEFIELD_CATS

  async function submit() {
    if (!name.trim() || busy) return
    setBusy(true)
    setError('')
    try {
      await invoke('saveDietItem', {
        ...(item ? { id: item.id, updatedAt: item.updatedAt } : {}),
        kind,
        name: name.trim(),
        category: category.trim(),
        safety: kind === 'minefield' ? 'avoid' : safety,
        severity: kind === 'minefield' ? severity : item?.severity ?? 'low',
        extra: kind === 'minefield' ? item?.extra : {pending,pairing,usage,base:item?.extra?.base ?? ''},
        safeAmount: safeAmount.trim(),
        reaction: reaction.trim(),
        note: note.trim(),
        pinned,
      })
      onSaved()
      close()
    } catch (err) {
      setError(errorText(err))
    } finally {
      setBusy(false)
    }
  }

  async function remove() {
    if (!item || busy) return
    setBusy(true)
    try {
      await invoke('deleteDietItem', { id: item.id, updatedAt: item.updatedAt })
      onSaved()
      close()
    } catch (err) {
      setError(errorText(err))
    } finally {
      setBusy(false)
      setConfirmDelete(false)
    }
  }

  const title = item
    ? `编辑${dietItemKindLabels[kind]}`
    : kind === 'minefield' ? '记录饮食雷区' : `新增${dietItemKindLabels[kind]}`

  return <>
    <Dialog open size="md" title={title} onClose={() => { if (!busy) close() }}
      formProps={{
        onSubmit: e => { e.preventDefault(); void submit() },
        onKeyDown: e => { if ((e.ctrlKey || e.metaKey) && e.key === 'Enter') { e.preventDefault(); void submit() } },
      }}
      footer={<div className="grid gap-2">
        {error && <p role="alert" className="m-0 rounded-[8px] border border-solid border-[var(--tb-danger-border)] bg-[var(--tb-danger-surface)] px-3 py-1.5 text-[12.5px] text-[var(--tb-danger)]">{error}</p>}
        <div className="flex items-center gap-2">
          {item && <Button tone="danger" disabled={busy} onClick={() => setConfirmDelete(true)}>删除</Button>}
          <div className="ml-auto flex gap-2">
            <Button disabled={busy} onClick={close}>取消</Button>
            <Button tone="primary" type="submit" disabled={busy || !name.trim()}>保存</Button>
          </div>
        </div>
      </div>}>
      <div className="grid gap-3">

        <div className="grid gap-3 min-[460px]:grid-cols-[minmax(0,1fr)_170px]">
          <label className="grid gap-1 text-[12.5px] font-semibold text-[var(--tb-text)]">名称
            <Input autoFocus required value={name} onChange={e => setName(e.currentTarget.value)}
              placeholder={kind === 'minefield' ? '如：大白菜、深色酱油、辣椒' : kind === 'seasoning' ? '如：茶油、细盐、姜片' : '如：白米饭、鲈鱼、胡萝卜'} />
          </label>
          <label className="grid gap-1 text-[12.5px] font-semibold text-[var(--tb-text)]">
            {kind === 'minefield' ? '耐受上限（可选）' : '参考量'}
            <Textarea rows={1} autoGrow value={safeAmount} onChange={e => setSafeAmount(e.currentTarget.value)}
              placeholder={kind === 'minefield' ? '如：0（完全禁食）' : '如：150g / 1茶匙'} />
          </label>
        </div>

        <div className="grid gap-1.5">
          <label className="grid gap-1 text-[12.5px] font-semibold text-[var(--tb-text)]">分类标签
            <Input value={category} onChange={e => setCategory(e.currentTarget.value)} placeholder="可点下方快捷标签或自定义" />
          </label>
          <div className="flex flex-wrap gap-1">
            {catPresets.map(cat => <button key={cat} type="button" onClick={() => setCategory(cat)}
              className={pillBtn + ' !text-[11px] ' + (category === cat ? chipActive : chipIdle)}>
              {cat}
            </button>)}
          </div>
        </div>

        {kind === 'minefield' ? <div className="flex flex-wrap items-center gap-1.5">
          <span className="text-[12px] font-semibold text-[var(--tb-muted)]">风险等级</span>
          {(['high', 'medium', 'low'] as const).map(sv => <button key={sv} type="button" onClick={() => setSeverity(sv)}
            className={pillBtn + ' ' + (severity === sv ? severityStyle(sv) + ' font-semibold' : chipIdle)}>
            {dietSeverityLabels[sv]}
          </button>)}
        </div>
          : <div className="flex flex-wrap items-center gap-1.5">
            <span className="text-[12px] font-semibold text-[var(--tb-muted)]">个人耐受</span>
            {(['pending','safe','caution','avoid'] as const).map(sf => <button key={sf} type="button"
              onClick={() => { setPending(sf === 'pending'); setSafety(sf === 'pending' ? 'caution' : sf) }}
              className={pillBtn + ' ' + ((pending ? 'pending' : safety) === sf ? chipActive : chipIdle)}>
              {sf === 'pending' ? '待确认' : dietSafetyLabels[sf]}
            </button>)}
          </div>}
        {kind !== 'minefield' && <>
          <label className="grid gap-1 text-[13px]">原文搭配与可选条件
            <Textarea rows={2} autoGrow value={pairing} onChange={e => setPairing(e.currentTarget.value)} />
          </label>
          <label className="grid gap-1 text-[13px]">用法
            <Textarea rows={2} autoGrow value={usage} onChange={e => setUsage(e.currentTarget.value)} />
          </label>
        </>}

        {(kind === 'minefield' || safety !== 'safe' || reaction) && <label className="grid gap-1 text-[12.5px] font-semibold text-[var(--tb-text)]">
          {kind === 'minefield' ? '触发反应 / 雷区原因' : '过量提示 / 反应'}
          <Textarea rows={2} autoGrow value={reaction} onChange={e => setReaction(e.currentTarget.value)}
            placeholder={kind === 'minefield' ? '记录自己的体验或需要留意的情形' : '如：超过半碗容易反流'} />
        </label>}

        <label className="grid gap-1 text-[12.5px] font-semibold text-[var(--tb-text)]">
          {kind === 'minefield' ? '替代方案 / 备注' : '备注'}
          <Textarea rows={1} autoGrow value={note} onChange={e => setNote(e.currentTarget.value)}
            placeholder={kind === 'minefield' ? '如：用冬瓜/胡萝卜替代；用白灼替代红烧' : '购买/处理注意'} />
        </label>

        <Checkbox checked={pinned} onChange={e => setPinned(e.currentTarget.checked)}>
          {kind === 'minefield' ? '置顶为首要红线' : '收藏'}
        </Checkbox>
      </div>
    </Dialog>
    {item && confirmDelete && <ConfirmDialog open size="sm" title="删除记录？" description={`将删除「${item.name}」。`}
      confirmLabel="删除" cancelLabel="取消" onClose={() => setConfirmDelete(false)} onConfirm={() => void remove()} />}
  </>
}

export function DietMenuLibrary(props: Pick<PluginUIProps, 'invoke'> & {
  guide: DietView
  section: 'ingredient' | 'seasoning' | 'recipe'
  onChanged: () => void
  toast?: (text: string) => void
  record: (recipe: DietRecipe) => void
}) {
  const { guide, invoke, toast, onChanged } = props
  const [recipe, setRecipe] = useState<DietRecipe | 'new'>()
  const [item, setItem] = useState<{ item?: DietItem; kind: DietItemKind }>()
  async function copy() {
    try { await navigator.clipboard.writeText(buildCopyableMenu(guide)); toast?.('已复制菜单与个人雷区') }
    catch { toast?.('请检查剪贴板权限') }
  }
  return <>
    <Library {...props} editRecipe={setRecipe} editItem={setItem} copy={copy} />
    {recipe && <RecipeDialog recipe={recipe === 'new' ? undefined : recipe} guide={guide}
      invoke={invoke} close={() => setRecipe(undefined)} onSaved={onChanged} />}
    {item && <DietItemDialog item={item.item} defaultKind={item.kind}
      invoke={invoke} close={() => setItem(undefined)} onSaved={onChanged} />}
  </>
}

export function DietMinefieldView({
  guide,
  invoke,
  onChanged,
  toast,
}: Pick<PluginUIProps, 'invoke'> & {
  guide: DietGuideData
  onChanged: () => void
  toast?: (text: string) => void
}) {
  const [severityFilter, setSeverityFilter] = useState<'all' | DietSeverity>('all')
  const [query, setQuery] = useState('')
  const [quickName, setQuickName] = useState('')
  const [quickReaction, setQuickReaction] = useState('')
  const [quickSeverity, setQuickSeverity] = useState<DietSeverity>('high')
  const [savingQuick, setSavingQuick] = useState(false)
  const [editing, setEditing] = useState<DietItem | 'new' | null>(null)

  const q = query.trim().toLowerCase()
  const severityRank: Record<DietSeverity, number> = { high: 0, medium: 1, low: 2 }
  const minefields = useMemo(() => guide.items
    .filter(it => it.kind === 'minefield')
    .filter(it => severityFilter === 'all' || it.severity === severityFilter)
    .filter(it => !q || [it.name, it.category, it.reaction, it.note, it.safeAmount].join(' ').toLowerCase().includes(q))
    .sort((a, b) => Number(b.pinned) - Number(a.pinned) || severityRank[a.severity] - severityRank[b.severity] || b.updatedAt - a.updatedAt),
  [guide.items, severityFilter, q])

  async function quickAdd() {
    const name = quickName.trim()
    if (!name || savingQuick) return
    setSavingQuick(true)
    try {
      await invoke('saveDietItem', {
        kind: 'minefield',
        name,
        safety: 'avoid',
        severity: quickSeverity,
        reaction: quickReaction.trim(),
      })
      setQuickName('')
      setQuickReaction('')
      onChanged()
      toast?.(`已记录雷区「${name}」`)
    } catch (err) {
      toast?.(errorText(err))
    } finally {
      setSavingQuick(false)
    }
  }

  return <div data-diet-minefield className="grid min-w-0 gap-4">
    {/* 2-second inline quick minefield capture */}
    <form onSubmit={e => { e.preventDefault(); void quickAdd() }}
      className="flex flex-wrap items-center gap-2 rounded-[12px] border border-solid border-[var(--tb-danger-border)] bg-[var(--tb-surface)] px-3 py-2.5 shadow-[var(--tb-shadow-xs)]">
      <Input value={quickName} onChange={e => setQuickName(e.currentTarget.value)} aria-label="快速记录雷区名称"
        placeholder="输入踩雷食物/调料（如：大白菜、深色酱油）…"
        className="min-w-[180px] flex-1 !min-h-[32px] !py-1 !text-[13px]" />
      <Input value={quickReaction} onChange={e => setQuickReaction(e.currentTarget.value)} aria-label="触发症状或原因"
        placeholder="个人反应（可选）"
        className="min-w-[180px] flex-1 !min-h-[32px] !py-1 !text-[13px]" />
      <div className="flex items-center gap-1">
        {(['high', 'medium', 'low'] as const).map(sv => <button key={sv} type="button" onClick={() => setQuickSeverity(sv)}
          className={pillBtn + ' !text-[11.5px] ' + (quickSeverity === sv ? severityStyle(sv) + ' font-semibold' : chipIdle)}>
          {sv === 'high' ? '高危' : sv === 'medium' ? '中度' : '轻度'}
        </button>)}
      </div>
      <Button tone="danger" type="submit" disabled={!quickName.trim() || savingQuick} className="!min-h-[32px] !px-3 !py-0 !text-[12px]">
        记入雷区
      </Button>
    </form>

    {/* Filter bar */}
    <div className="flex flex-wrap items-center gap-2">
      <div className="flex flex-wrap items-center gap-1">
        {([
          ['all', '全部雷区'],
          ['high', '高危红线'],
          ['medium', '中度敏感'],
          ['low', '轻度注意'],
        ] as const).map(([key, label]) => <button key={key} type="button" onClick={() => setSeverityFilter(key)}
          className={pillBtn + ' ' + (severityFilter === key ? chipActive : chipIdle)}>
          {label}
        </button>)}
      </div>
      <Input value={query} onChange={e => setQuery(e.currentTarget.value)} aria-label="搜索雷区"
        placeholder="搜索雷区、反应、替代方案…" className="min-w-[160px] flex-1 !min-h-[30px] !py-1 !text-[12.5px]" />
      <Button tone="quiet" className="!min-h-[30px] !px-2.5 !py-0 !text-[12px]" onClick={() => setEditing('new')}>
        <Icon name="plus" className="size-3.5" />详细记录
      </Button>
    </div>

    {minefields.length === 0 ? <div className="rounded-[12px] border border-dashed border-[var(--tb-border)] bg-[var(--tb-surface)] px-4 py-6 text-center text-[12.5px] text-[var(--tb-muted)]">
      {query || severityFilter !== 'all' ? '没有匹配的雷区记录。' : '还没有手动雷区 · 在上方输入食物和反应，按 Enter 就能立刻归档。'}
    </div>
      : <div className="grid min-w-0 gap-2.5 @min-[700px]/workspace:grid-cols-2">
        {minefields.map(it => <button key={it.id} type="button" onClick={() => setEditing(it)}
          className="grid min-w-0 cursor-pointer content-start gap-1.5 rounded-[12px] border border-solid border-[var(--tb-border)] bg-[var(--tb-surface)] p-3.5 text-left font-[inherit] transition-colors hover:border-[var(--tb-danger-border)] hover:bg-[var(--tb-surface-elevated)]">
          <div className="flex min-w-0 flex-wrap items-center gap-1.5">
            <span className={'rounded-full border border-solid px-2 py-[1px] text-[10.5px] font-semibold ' + severityStyle(it.severity)}>
              {dietSeverityLabels[it.severity]}
            </span>
            <span className="font-[family-name:var(--tb-display)] text-[14.5px] font-semibold text-[var(--tb-text)]">{it.name}</span>
            {it.pinned && <Icon name="pin" className="size-3 text-[var(--tb-danger)]" />}
            {it.category && <span className="rounded-[5px] bg-[var(--tb-surface-2)] px-1.5 py-[1px] text-[10.5px] text-[var(--tb-muted)]">{it.category}</span>}
            {it.safeAmount && <span className="ml-auto text-[11px] font-medium text-[var(--tb-muted)]">上限 {it.safeAmount}</span>}
          </div>
          {it.reaction && <p className="m-0 text-[12.5px] leading-[1.55] text-[var(--tb-text)]/90">{it.reaction}</p>}
          {it.note && <p className="m-0 text-[12px] leading-[1.5] text-[var(--tb-muted)]">替代/备注：{it.note}</p>}
        </button>)}
      </div>}

    {editing && <DietItemDialog item={editing === 'new' ? undefined : editing} defaultKind="minefield"
      invoke={invoke} close={() => setEditing(null)} onSaved={onChanged} />}
  </div>
}
