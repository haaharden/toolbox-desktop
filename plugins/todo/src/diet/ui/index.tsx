import { useMemo, useState } from 'react'
import type { PluginUIProps } from '@toolbox/sdk'
import { Button, Checkbox, ConfirmDialog, Dialog, Input, Textarea } from '@toolbox/ui'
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
  type DietRecipe,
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

function safetyDotColor(safety: DietSafety) {
  if (safety === 'safe') return 'var(--tb-success)'
  if (safety === 'caution') return 'var(--tb-warning)'
  return 'var(--tb-danger)'
}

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
  const lines: string[] = ['【安全饮食菜单与忌口清单】']
  const recipes = guide.recipes
  if (recipes.length) {
    lines.push('', '一、推荐菜谱')
    for (const r of recipes) {
      const tags = r.mealTags.map(t => dietMealTagLabels[t]).join('/')
      const parts = [
        `• ${r.name}${tags ? `（${tags}）` : ''}`,
        r.safePortion ? `安全量：${r.safePortion}` : '',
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
    lines.push('', '二、安全食材参考')
    for (const it of ingredients) {
      lines.push(`• ${it.name}${it.safeAmount ? `（安全量：${it.safeAmount}）` : ''}${it.safety === 'caution' ? ' [限量]' : ''}${it.note ? ` - ${it.note}` : ''}`)
    }
  }
  const seasonings = guide.items.filter(i => i.kind === 'seasoning')
  if (seasonings.length) {
    lines.push('', '三、可用调料')
    for (const it of seasonings) {
      lines.push(`• ${it.name}${it.safeAmount ? `（安全量：${it.safeAmount}）` : ''}${it.safety === 'caution' ? ' [限量]' : ''}${it.note ? ` - ${it.note}` : ''}`)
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
  invoke,
  close,
  onSaved,
}: Pick<PluginUIProps, 'invoke'> & {
  recipe?: DietRecipe
  close: () => void
  onSaved: () => void
}) {
  const [name, setName] = useState(recipe?.name ?? '')
  const [mealTags, setMealTags] = useState<DietMealTag[]>(recipe?.mealTags ?? ['lunch', 'dinner'])
  const [safety, setSafety] = useState<'safe' | 'caution'>(recipe?.safety ?? 'safe')
  const [safePortion, setSafePortion] = useState(recipe?.safePortion ?? '')
  const [ingredientsText, setIngredientsText] = useState(recipe?.ingredients.join('、') ?? '')
  const [seasoningsText, setSeasoningsText] = useState(recipe?.seasonings.join('、') ?? '')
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
        ...(recipe ? { id: recipe.id } : {}),
        name: name.trim(),
        mealTags,
        safety,
        safePortion: safePortion.trim(),
        ingredients: ingredientsText,
        seasonings: seasoningsText,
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
      await invoke('deleteDietRecipe', { id: recipe.id })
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
    <Dialog open size="md" title={recipe ? '编辑菜谱' : '新增菜谱'} onClose={() => { if (!busy) close() }}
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
            <Button tone="primary" type="submit" disabled={busy || !name.trim()}>保存菜谱</Button>
          </div>
        </div>
      </div>}>
      <div className="grid gap-3">
        <div className="grid gap-3 min-[460px]:grid-cols-[minmax(0,1fr)_160px]">
          <label className="grid gap-1 text-[12.5px] font-semibold text-[var(--tb-text)]">菜谱名称
            <Input autoFocus required value={name} onChange={e => setName(e.currentTarget.value)} placeholder="如：清蒸鲈鱼、南瓜小米粥" />
          </label>
          <label className="grid gap-1 text-[12.5px] font-semibold text-[var(--tb-text)]">安全量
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
            <span className="text-[12px] font-semibold text-[var(--tb-muted)]">安全级别</span>
            {(['safe', 'caution'] as const).map(level => <button key={level} type="button" onClick={() => setSafety(level)}
              className={pillBtn + ' ' + (safety === level ? chipActive : chipIdle)}>
              {dietSafetyLabels[level]}
            </button>)}
          </div>
        </div>

        <div className="grid gap-3 min-[460px]:grid-cols-2">
          <label className="grid gap-1 text-[12.5px] font-semibold text-[var(--tb-text)]">食材（顿号/逗号分隔）
            <Input value={ingredientsText} onChange={e => setIngredientsText(e.currentTarget.value)} placeholder="鲈鱼、姜片、米饭" />
          </label>
          <label className="grid gap-1 text-[12.5px] font-semibold text-[var(--tb-text)]">调料（顿号/逗号分隔）
            <Input value={seasoningsText} onChange={e => setSeasoningsText(e.currentTarget.value)} placeholder="少许盐、茶油1茶匙（不放酱油辣椒）" />
          </label>
        </div>

        <label className="grid gap-1 text-[12.5px] font-semibold text-[var(--tb-text)]">做法 / 烹饪叮嘱
          <Textarea rows={3} autoGrow value={steps} onChange={e => setSteps(e.currentTarget.value)} placeholder="水开上锅蒸 8 分钟，倒掉腥水，淋少许热油和盐…" />
        </label>

        <label className="grid gap-1 text-[12.5px] font-semibold text-[var(--tb-text)]">备注（可选）
          <Input value={note} onChange={e => setNote(e.currentTarget.value)} placeholder="如：老爸拿手菜，吃完无腹胀" />
        </label>

        <Checkbox checked={pinned} onChange={e => setPinned(e.currentTarget.checked)}>置顶为常吃招牌菜</Checkbox>
      </div>
    </Dialog>
    {recipe && confirmDelete && <ConfirmDialog open size="sm" title="删除菜谱？" description={`将删除「${recipe.name}」。`}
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
  const [kind, setKind] = useState<DietItemKind>(item?.kind ?? defaultKind)
  const [name, setName] = useState(item?.name ?? '')
  const [category, setCategory] = useState(item?.category ?? '')
  const [safety, setSafety] = useState<DietSafety>(item?.safety ?? (defaultKind === 'minefield' ? 'avoid' : 'safe'))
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
        ...(item ? { id: item.id } : {}),
        kind,
        name: name.trim(),
        category: category.trim(),
        safety: kind === 'minefield' ? 'avoid' : safety,
        severity: kind === 'minefield' ? severity : 'low',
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
      await invoke('deleteDietItem', { id: item.id })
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
        <div className="flex flex-wrap items-center gap-1.5">
          {(['ingredient', 'seasoning', 'minefield'] as const).map(k => <button key={k} type="button"
            onClick={() => { setKind(k); if (k === 'minefield') setSafety('avoid'); else if (safety === 'avoid') setSafety('safe') }}
            className={pillBtn + ' ' + (kind === k ? chipActive : chipIdle)}>
            {dietItemKindLabels[k]}
          </button>)}
        </div>

        <div className="grid gap-3 min-[460px]:grid-cols-[minmax(0,1fr)_170px]">
          <label className="grid gap-1 text-[12.5px] font-semibold text-[var(--tb-text)]">名称
            <Input autoFocus required value={name} onChange={e => setName(e.currentTarget.value)}
              placeholder={kind === 'minefield' ? '如：大白菜、深色酱油、辣椒' : kind === 'seasoning' ? '如：茶油、细盐、姜片' : '如：白米饭、鲈鱼、胡萝卜'} />
          </label>
          <label className="grid gap-1 text-[12.5px] font-semibold text-[var(--tb-text)]">
            {kind === 'minefield' ? '耐受上限（可选）' : '安全量'}
            <Input value={safeAmount} onChange={e => setSafeAmount(e.currentTarget.value)}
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
            <span className="text-[12px] font-semibold text-[var(--tb-muted)]">安全状态</span>
            {(['safe', 'caution'] as const).map(sf => <button key={sf} type="button" onClick={() => setSafety(sf)}
              className={pillBtn + ' ' + (safety === sf ? chipActive : chipIdle)}>
              {dietSafetyLabels[sf]}
            </button>)}
          </div>}

        {(kind === 'minefield' || safety === 'caution') && <label className="grid gap-1 text-[12.5px] font-semibold text-[var(--tb-text)]">
          {kind === 'minefield' ? '触发反应 / 雷区原因' : '过量提示 / 反应'}
          <Textarea rows={2} autoGrow value={reaction} onChange={e => setReaction(e.currentTarget.value)}
            placeholder={kind === 'minefield' ? '如：含硫高，吃完易加重 KC / 腹胀产气' : '如：超过半碗容易反流'} />
        </label>}

        <label className="grid gap-1 text-[12.5px] font-semibold text-[var(--tb-text)]">
          {kind === 'minefield' ? '替代方案 / 备注' : '备注'}
          <Input value={note} onChange={e => setNote(e.currentTarget.value)}
            placeholder={kind === 'minefield' ? '如：用冬瓜/胡萝卜替代；用白灼替代红烧' : '购买/处理注意'} />
        </label>

        <Checkbox checked={pinned} onChange={e => setPinned(e.currentTarget.checked)}>
          {kind === 'minefield' ? '置顶为首要红线' : '置顶常用'}
        </Checkbox>
      </div>
    </Dialog>
    {item && confirmDelete && <ConfirmDialog open size="sm" title="删除记录？" description={`将删除「${item.name}」。`}
      confirmLabel="删除" cancelLabel="取消" onClose={() => setConfirmDelete(false)} onConfirm={() => void remove()} />}
  </>
}

export function DietMenuLibrary({
  guide,
  invoke,
  onChanged,
  toast,
}: Pick<PluginUIProps, 'invoke'> & {
  guide: DietGuideData
  onChanged: () => void
  toast?: (text: string) => void
}) {
  const [section, setSection] = useState<'all' | 'recipe' | 'ingredient' | 'seasoning'>('all')
  const [query, setQuery] = useState('')
  const [editingRecipe, setEditingRecipe] = useState<DietRecipe | 'new' | null>(null)
  const [editingItem, setEditingItem] = useState<{ item?: DietItem; kind: DietItemKind } | null>(null)

  const q = query.trim().toLowerCase()
  const recipes = useMemo(() => guide.recipes.filter(r => {
    if (!q) return true
    return [r.name, r.safePortion, r.steps, r.note, ...r.ingredients, ...r.seasonings].join(' ').toLowerCase().includes(q)
  }), [guide.recipes, q])

  const ingredients = useMemo(() => guide.items.filter(it => {
    if (it.kind !== 'ingredient') return false
    if (!q) return true
    return [it.name, it.category, it.safeAmount, it.note, it.reaction].join(' ').toLowerCase().includes(q)
  }), [guide.items, q])

  const seasonings = useMemo(() => guide.items.filter(it => {
    if (it.kind !== 'seasoning') return false
    if (!q) return true
    return [it.name, it.category, it.safeAmount, it.note, it.reaction].join(' ').toLowerCase().includes(q)
  }), [guide.items, q])

  async function copyMenu() {
    const text = buildCopyableMenu(guide)
    try {
      await navigator.clipboard.writeText(text)
      toast?.('已复制安全菜单与忌口清单，可直接发给家人')
    } catch {
      toast?.('复制失败，请检查剪贴板权限')
    }
  }

  const showRecipes = section === 'all' || section === 'recipe'
  const showIngredients = section === 'all' || section === 'ingredient'
  const showSeasonings = section === 'all' || section === 'seasoning'

  return <div data-diet-menu className="grid min-w-0 gap-4">
    {/* Toolbar */}
    <div className="flex flex-wrap items-center gap-2 rounded-[12px] border border-solid border-[var(--tb-border)] bg-[var(--tb-surface)] px-3 py-2.5 shadow-[var(--tb-shadow-xs)]">
      <div className="flex flex-wrap items-center gap-1">
        {([
          ['all', `全部 ${recipes.length + ingredients.length + seasonings.length}`],
          ['recipe', `菜谱 ${recipes.length}`],
          ['ingredient', `食材 ${ingredients.length}`],
          ['seasoning', `调料 ${seasonings.length}`],
        ] as const).map(([key, label]) => <button key={key} type="button" onClick={() => setSection(key)}
          className={pillBtn + ' ' + (section === key ? chipActive : chipIdle)}>
          {label}
        </button>)}
      </div>
      <Input value={query} onChange={e => setQuery(e.currentTarget.value)} aria-label="搜索菜谱、食材或调料"
        placeholder="搜索菜谱、食材、调料、安全量…" className="min-w-[160px] flex-1 !min-h-[30px] !py-1 !text-[12.5px]" />
      <div className="flex flex-wrap items-center gap-1.5">
        <Button tone="quiet" className="!min-h-[30px] !px-2.5 !py-0 !text-[12px]" onClick={() => void copyMenu()}>
          复制菜单
        </Button>
        <Button tone="neutral" className="!min-h-[30px] !px-2.5 !py-0 !text-[12px]"
          onClick={() => setEditingItem({ kind: section === 'seasoning' ? 'seasoning' : 'ingredient' })}>
          <Icon name="plus" className="size-3.5" />食材/调料
        </Button>
        <Button tone="warm" className="!min-h-[30px] !px-2.5 !py-0 !text-[12px]" onClick={() => setEditingRecipe('new')}>
          <Icon name="plus" className="size-3.5" />菜谱
        </Button>
      </div>
    </div>

    {/* Recipes Section */}
    {showRecipes && <section className="grid min-w-0 gap-2.5">
      <div className="flex items-center justify-between gap-2 px-0.5">
        <div className="flex items-center gap-2">
          <h2 className="m-0 font-[family-name:var(--tb-display)] text-[14.5px] font-semibold text-[var(--tb-text)]">安全菜谱</h2>
          <span className="rounded-full bg-[var(--tb-surface-2)] px-2 py-0.5 text-[11px] font-medium tabular-nums text-[var(--tb-muted)]">{recipes.length}</span>
        </div>
        <button type="button" onClick={() => setEditingRecipe('new')}
          className="cursor-pointer border-0 bg-transparent p-0 font-[inherit] text-[12px] text-[var(--tb-muted)] hover:text-[var(--tb-warm)]">
          + 添加菜谱
        </button>
      </div>
      {recipes.length === 0 ? <div className="rounded-[12px] border border-dashed border-[var(--tb-border)] bg-[var(--tb-surface)] px-4 py-5 text-center text-[12.5px] text-[var(--tb-muted)]">
        还没有整理菜谱 · 可以把常吃的清淡菜谱、食材、调料和安全量记在这里，方便随时对照或一键发给家人。
      </div>
        : <div className="grid min-w-0 gap-2.5 @min-[700px]/workspace:grid-cols-2">
          {recipes.map(r => <button key={r.id} type="button" onClick={() => setEditingRecipe(r)}
            className="group grid min-w-0 cursor-pointer content-start gap-2 rounded-[12px] border border-solid border-[var(--tb-border)] bg-[var(--tb-surface)] p-3.5 text-left font-[inherit] transition-colors hover:border-[var(--tb-warm-border)] hover:bg-[var(--tb-surface-elevated)]">
            <div className="flex min-w-0 items-start gap-2">
              <span aria-hidden="true" className="mt-[6px] size-2 shrink-0 rounded-full" style={{ backgroundColor: safetyDotColor(r.safety) }} />
              <div className="min-w-0 flex-1">
                <div className="flex flex-wrap items-center gap-1.5">
                  <span className="font-[family-name:var(--tb-display)] text-[14.5px] font-semibold text-[var(--tb-text)]">{r.name}</span>
                  {r.pinned && <Icon name="pin" className="size-3 text-[var(--tb-warm)]" />}
                  {r.mealTags.map(t => <span key={t} className="rounded-[5px] bg-[var(--tb-surface-2)] px-1.5 py-[1px] text-[10.5px] font-medium text-[var(--tb-muted)]">{dietMealTagLabels[t]}</span>)}
                </div>
              </div>
              {r.safePortion && <span className="shrink-0 rounded-full border border-solid border-[var(--tb-success)]/30 bg-[var(--tb-success)]/10 px-2 py-0.5 text-[11px] font-semibold text-[var(--tb-success)]">
                安全量 {r.safePortion}
              </span>}
            </div>
            {(r.ingredients.length > 0 || r.seasonings.length > 0) && <div className="grid gap-1 text-[12px] leading-[1.5]">
              {r.ingredients.length > 0 && <div className="flex min-w-0 items-baseline gap-1.5">
                <span className="shrink-0 font-medium text-[var(--tb-subtle)]">食材</span>
                <span className="min-w-0 flex-1 text-[var(--tb-text)]/90">{r.ingredients.join(' · ')}</span>
              </div>}
              {r.seasonings.length > 0 && <div className="flex min-w-0 items-baseline gap-1.5">
                <span className="shrink-0 font-medium text-[var(--tb-subtle)]">调料</span>
                <span className="min-w-0 flex-1 text-[var(--tb-muted)]">{r.seasonings.join(' · ')}</span>
              </div>}
            </div>}
            {(r.steps || r.note) && <p className="m-0 line-clamp-2 border-0 border-t border-solid border-[var(--tb-border-subtle)] pt-1.5 text-[12px] leading-[1.5] text-[var(--tb-muted)]">
              {r.steps || r.note}
            </p>}
          </button>)}
        </div>}
    </section>}

    {/* Ingredients & Seasonings Compact Safe Tables */}
    {(showIngredients || showSeasonings) && <div className={'grid min-w-0 gap-4 ' + (showIngredients && showSeasonings ? '@min-[860px]/workspace:grid-cols-2' : '')}>
      {showIngredients && <section className="grid min-w-0 content-start gap-2 rounded-[12px] border border-solid border-[var(--tb-border)] bg-[var(--tb-surface)] p-3.5 shadow-[var(--tb-shadow-xs)]">
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <h2 className="m-0 font-[family-name:var(--tb-display)] text-[14px] font-semibold text-[var(--tb-text)]">食材安全库</h2>
            <span className="rounded-full bg-[var(--tb-surface-2)] px-1.5 py-0.5 text-[11px] tabular-nums text-[var(--tb-muted)]">{ingredients.length}</span>
          </div>
          <button type="button" onClick={() => setEditingItem({ kind: 'ingredient' })}
            className="cursor-pointer border-0 bg-transparent p-0 font-[inherit] text-[12px] text-[var(--tb-muted)] hover:text-[var(--tb-warm)]">
            + 添加食材
          </button>
        </div>
        {ingredients.length === 0 ? <p className={muted + ' text-[12.5px]'}>暂无食材记录，可记录主食、肉蛋、蔬菜的安全量。</p>
          : <div className="divide-y divide-[var(--tb-border-subtle)]">
            {ingredients.map(it => <button key={it.id} type="button" onClick={() => setEditingItem({ item: it, kind: 'ingredient' })}
              className="flex w-full min-w-0 cursor-pointer items-center gap-2 border-0 bg-transparent px-1 py-2 text-left font-[inherit] transition-colors hover:bg-[var(--tb-nav-hover)]">
              <span aria-hidden="true" className="size-2 shrink-0 rounded-full" style={{ backgroundColor: safetyDotColor(it.safety) }} />
              <div className="min-w-0 flex-1">
                <div className="flex flex-wrap items-center gap-1.5">
                  <span className="text-[13.5px] font-medium text-[var(--tb-text)]">{it.name}</span>
                  {it.category && <span className="rounded-[5px] bg-[var(--tb-surface-2)] px-1.5 py-[1px] text-[10.5px] text-[var(--tb-muted)]">{it.category}</span>}
                  {it.safety === 'caution' && <span className="rounded-[5px] bg-[var(--tb-warning-surface)] px-1.5 py-[1px] text-[10.5px] font-medium text-[var(--tb-warning)]">限量</span>}
                </div>
                {(it.note || it.reaction) && <p className="m-0 mt-0.5 truncate text-[11.5px] text-[var(--tb-muted)]">{it.note || it.reaction}</p>}
              </div>
              {it.safeAmount && <span className="shrink-0 rounded-full bg-[var(--tb-surface-subtle)] px-2 py-0.5 text-[11.5px] font-medium tabular-nums text-[var(--tb-text)]">
                {it.safeAmount}
              </span>}
            </button>)}
          </div>}
      </section>}

      {showSeasonings && <section className="grid min-w-0 content-start gap-2 rounded-[12px] border border-solid border-[var(--tb-border)] bg-[var(--tb-surface)] p-3.5 shadow-[var(--tb-shadow-xs)]">
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <h2 className="m-0 font-[family-name:var(--tb-display)] text-[14px] font-semibold text-[var(--tb-text)]">调料安全库</h2>
            <span className="rounded-full bg-[var(--tb-surface-2)] px-1.5 py-0.5 text-[11px] tabular-nums text-[var(--tb-muted)]">{seasonings.length}</span>
          </div>
          <button type="button" onClick={() => setEditingItem({ kind: 'seasoning' })}
            className="cursor-pointer border-0 bg-transparent p-0 font-[inherit] text-[12px] text-[var(--tb-muted)] hover:text-[var(--tb-warm)]">
            + 添加调料
          </button>
        </div>
        {seasonings.length === 0 ? <p className={muted + ' text-[12.5px]'}>暂无调料记录，可整理油、盐、香料的安全用量。</p>
          : <div className="divide-y divide-[var(--tb-border-subtle)]">
            {seasonings.map(it => <button key={it.id} type="button" onClick={() => setEditingItem({ item: it, kind: 'seasoning' })}
              className="flex w-full min-w-0 cursor-pointer items-center gap-2 border-0 bg-transparent px-1 py-2 text-left font-[inherit] transition-colors hover:bg-[var(--tb-nav-hover)]">
              <span aria-hidden="true" className="size-2 shrink-0 rounded-full" style={{ backgroundColor: safetyDotColor(it.safety) }} />
              <div className="min-w-0 flex-1">
                <div className="flex flex-wrap items-center gap-1.5">
                  <span className="text-[13.5px] font-medium text-[var(--tb-text)]">{it.name}</span>
                  {it.category && <span className="rounded-[5px] bg-[var(--tb-surface-2)] px-1.5 py-[1px] text-[10.5px] text-[var(--tb-muted)]">{it.category}</span>}
                  {it.safety === 'caution' && <span className="rounded-[5px] bg-[var(--tb-warning-surface)] px-1.5 py-[1px] text-[10.5px] font-medium text-[var(--tb-warning)]">限量</span>}
                </div>
                {(it.note || it.reaction) && <p className="m-0 mt-0.5 truncate text-[11.5px] text-[var(--tb-muted)]">{it.note || it.reaction}</p>}
              </div>
              {it.safeAmount && <span className="shrink-0 rounded-full bg-[var(--tb-surface-subtle)] px-2 py-0.5 text-[11.5px] font-medium tabular-nums text-[var(--tb-text)]">
                {it.safeAmount}
              </span>}
            </button>)}
          </div>}
      </section>}
    </div>}

    {editingRecipe && <RecipeDialog recipe={editingRecipe === 'new' ? undefined : editingRecipe}
      invoke={invoke} close={() => setEditingRecipe(null)} onSaved={onChanged} />}
    {editingItem && <DietItemDialog item={editingItem.item} defaultKind={editingItem.kind}
      invoke={invoke} close={() => setEditingItem(null)} onSaved={onChanged} />}
  </div>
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
        placeholder="原因/反应（可选，如：含硫高、加重KC）"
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
