import { useMemo, useState } from 'react'
import type { PluginUIProps } from '@toolbox/sdk'
import { Button, Dialog, Input, Select } from '@toolbox/ui'
import { Icon } from '../../ui/icons'
import { errorText, muted } from '../../ui/shared'
import {
  dietItemKindLabels, dietMealTagLabels, dietSafetyLabels, linkedItem, partLabel, recipeParts, tolerance,
  warnings, type DietItem, type DietItemKind, type DietRecipe, type DietView, type Part,
} from '../shared'
import { ContextNotices } from './notices'

type LibraryProps = Pick<PluginUIProps,'invoke'> & {
  guide: DietView
  section: 'ingredient' | 'seasoning' | 'recipe'
  toast?: (text: string) => void
  record: (recipe: DietRecipe) => void
  editRecipe: (r: DietRecipe | 'new') => void
  editItem: (entry: { item?: DietItem; kind: DietItemKind }) => void
  copy: () => void
}
type Selection = { recipe: string } | { item: string }
const row = 'flex min-w-0 flex-wrap items-center gap-2'
const detail = 'grid min-w-0 gap-3 text-[14px] leading-[1.75] [overflow-wrap:anywhere]'
const jump = 'cursor-pointer border-0 bg-transparent p-0 text-left font-[inherit] text-[var(--tb-warm)] hover:underline focus-visible:outline-2'
const danger = 'font-semibold text-[var(--tb-danger)]'
const title = 'font-[family-name:var(--tb-display)] text-[15px] font-semibold'
const tag = 'rounded-md bg-[var(--tb-surface-2)] px-2 py-0.5 text-[12px] text-[var(--tb-muted)]'
const recordButton = 'grid min-w-0 flex-[1_1_220px] cursor-pointer content-start gap-1.5 border-0 bg-transparent p-0 text-left font-[inherit] text-[var(--tb-text)] [overflow-wrap:anywhere] hover:text-[var(--tb-warm)]'
const entry = 'flex min-w-0 items-start gap-2 border-0 border-b border-solid border-[var(--tb-border)] px-4 py-3.5 last:border-b-0 hover:bg-[var(--tb-surface-elevated)]'
const label = (r: DietRecipe) => [r.extra?.number,r.name].filter(Boolean).join('　')

function ManualReader({ guide, close }: { guide: DietView; close: () => void }) {
  const [id, select] = useState(guide.manuals[0]?.id)
  const [message, setMessage] = useState('')
  const manual = guide.manuals.find(m => m.id === id)
  const links = [...new Set(manual?.markdown.match(/https?:\/\/[^\s<>"）】\])]+/gi) ?? [])].filter(s => {
    try { const u = new URL(s); return !u.username && !u.password && ['http:', 'https:'].includes(u.protocol) }
    catch { return false }
  })
  return <Dialog open size="lg" title="离线手册" onClose={close}
    footer={<div className={row}><span role="status" className={muted}>{message}</span><Button className="ml-auto" onClick={close}>关闭</Button></div>}>
    <div className={detail}>
      {guide.manuals.length > 1 && <Select aria-label="选择手册" value={id} onValueChange={select}>
        {guide.manuals.map(m => <option key={m.id} value={m.id}>{m.title}</option>)}</Select>}
      {!!links.length && <details>
        <summary className="cursor-pointer font-semibold text-[var(--tb-warm)]">参考链接 · {links.length}</summary>
        {links.map(url => <div key={url} className={row + ' py-1'}>
          <span className="min-w-0 flex-[1_1_200px]">{url}</span>
          <Button onClick={() => void navigator.clipboard.writeText(url).then(() => setMessage('已复制链接'), () => setMessage('请手动复制链接'))}>复制链接</Button>
        </div>)}
      </details>}
      <article data-manual className="select-text whitespace-pre-wrap">{manual?.markdown}</article>
    </div>
  </Dialog>
}

function Warning({ recipe, items }: { recipe: DietRecipe; items: DietItem[] }) {
  const flagged = warnings(recipe,items)
  return flagged.length ? <span className={danger}>个人雷区或避免项 · {flagged.map(p => (p.substitute ? '替换项 ' : '') + p.name).join('、')}</span> : null
}

function RecipePage({ r, guide, invoke, open }: Pick<LibraryProps,'guide'|'invoke'> & { r: DietRecipe; open: (s: Selection) => void }) {
  const parts = recipeParts(r, guide.items)
  const extra = r.extra
  const [checked, setChecked] = useState<number[]>([])
  const partName = (p: Part) => {
    const item = linkedItem(p, guide.items)
    return item ? <button type="button" className={jump} onClick={() => open({item:item.id})}>
      {p.name}{item.name !== p.name ? '（' + item.name + '）' : ''}
    </button> : <span>{p.name}{p.itemId && '（关联已删除）'}</span>
  }
  return <div data-recipe-detail className={detail}>
    <div className={row}>
      {extra?.group && <span className={tag}>{extra.group}</span>}
      <span className={muted}>{[extra?.servings,r.mealTags.map(t => dietMealTagLabels[t]).join('/'),dietSafetyLabels[r.safety],r.safePortion].filter(Boolean).join(' · ')}</span>
    </div>
    <Warning recipe={r} items={guide.items} />
    <ContextNotices guide={guide} invoke={invoke} recipe={r} trigger="recipe" />
    {(extra?.intro || extra?.groupNote) && <div className="whitespace-pre-wrap text-[13px] text-[var(--tb-muted)]">{[extra.intro,extra.groupNote].filter(Boolean).join('\n')}</div>}
    {parts.some(p => !p.substitute) && <section className="grid min-w-0 gap-1">
      <strong>备料　<span className={muted}>{checked.length} / {parts.filter(p => !p.substitute).length}</span></strong>
      {parts.map((p,i) => !p.substitute && <div key={i} className={row + ' border-0 border-b border-solid border-[var(--tb-border)] py-1.5'}>
        <input type="checkbox" aria-label={'备好' + p.name} checked={checked.includes(i)} className="size-4 cursor-pointer accent-[var(--tb-warm)]"
          onChange={() => setChecked(checked.includes(i) ? checked.filter(x => x !== i) : [...checked,i])} />
        <span className={tag}>{dietItemKindLabels[p.kind]}</span>{partName(p)}
        {p.optional && <span className={muted}>可省</span>}
        <span className="ml-auto whitespace-pre-wrap tabular-nums">{p.amount}</span>
      </div>)}
      {!!extra?.parts.length && (r.ingredients.length > 0 || r.seasonings.length > 0) &&
        <details className={muted}><summary className="cursor-pointer">查看用料原文</summary>
          <div className="whitespace-pre-wrap">{[r.ingredients.join('、'),r.seasonings.join('、')].join('\n')}</div></details>}
    </section>}
    {r.steps && <section className="grid gap-1"><strong>做法</strong>
      {r.steps.split(/\n(?=\s*\d+[.、．)])/).map((s,i) => <div key={i} className="whitespace-pre-wrap">{s}</div>)}
    </section>}
    {extra?.tip && <aside className="whitespace-pre-wrap rounded-lg bg-[var(--tb-surface-2)] px-3 py-2">{extra.tip}</aside>}
    {(extra?.replacement || parts.some(p => p.substitute)) && <section className="grid gap-1">
      <strong>食材替换</strong>
      <div className="whitespace-pre-wrap">{extra?.replacement}</div>
      {parts.map((p,i) => p.substitute && <div className={row} key={i}>{partName(p)} {p.amount} {p.optional && '可省'}</div>)}
    </section>}
    {r.note && <div className="whitespace-pre-wrap"><strong>个人备注　</strong>{r.note}</div>}
  </div>
}

function ItemPage({ item, guide, open }: { item: DietItem; guide: DietView; open: (s: Selection) => void }) {
  const links = guide.recipes.flatMap(r => recipeParts(r,guide.items)
    .filter(part => linkedItem(part,guide.items)?.id === item.id).map(part => ({ r, part })))
  return <div data-item-detail className={detail}>
    <div className={row}>
      <span className={tag}>{item.category || dietItemKindLabels[item.kind]}</span>
      <strong className={item.safety === 'avoid' ? danger : ''}>{tolerance(item)}</strong>
      {guide.items.some(i => i.kind === 'minefield' && i.name === item.name) && <span className={danger}>个人雷区</span>}
    </div>
    {[['参考量',item.safeAmount],['原文搭配',item.extra?.pairing],['用法',item.extra?.usage],['个人反应',item.reaction],['个人备注',item.note]].map(([k,v]) =>
      v && <div key={k} className="grid min-w-0 grid-cols-[5em_minmax(0,1fr)]"><span className={muted}>{k}</span><span className="whitespace-pre-wrap">{v}</span></div>)}
    <strong>关联食谱 · {links.length}</strong>
    {links.map(({r,part},i) => <div className={row} key={i}>
      <span className={tag}>{part.substitute ? '可替换' : '原料'}</span>
      <button className={jump} onClick={() => open({recipe:r.id})}>{label(r)}</button>
      <span className="ml-auto">{part.amount}{part.optional && ' · 可省'}</span>
    </div>)}
    {guide.notices.filter(n => n.enabled && n.itemIds.includes(item.id)).map(n =>
      <span className={n.important ? danger : muted} key={n.id}>注意事项 · {n.text}</span>)}
  </div>
}

export function Library({ guide, section, invoke, toast, record, editRecipe, editItem, copy }: LibraryProps) {
  const [query,setQuery] = useState('')
  const [category,setCategory] = useState('')
  const [favorites,setFavorites] = useState(false)
  const [ingredients,setIngredients] = useState<string[]>([])
  const [history,setHistory] = useState<Selection[]>([])
  const [manual,setManual] = useState(false)
  const current = history.at(-1)
  const recipe = current && 'recipe' in current ? guide.recipes.find(r => r.id === current.recipe) : undefined
  const item = current && 'item' in current ? guide.items.find(i => i.id === current.item) : undefined
  const open = (s:Selection) => setHistory([...history,s])
  const close = () => setHistory([])
  const isRecipe = section === 'recipe'
  const group = isRecipe ? '食谱' : dietItemKindLabels[section]
  const q = query.trim().toLowerCase()
  const contains = (values: unknown[]) => values.join(' ').toLowerCase().includes(q)
  const entries = guide.items.filter(i => i.kind === section)
  const categories = [...new Set((isRecipe ? guide.recipes.map(r => r.extra?.group) : entries.map(i => i.category)).filter(Boolean))]
  const items = entries.filter(i => (!favorites || i.pinned) && (!category || category === i.category) &&
    contains([i.name,i.category,i.safeAmount,i.extra?.usage,i.extra?.pairing,i.reaction,i.note,tolerance(i)]))
  const recipes = useMemo(() => guide.recipes.filter(r => {
    if ((favorites && !r.pinned) || (category && r.extra?.group !== category)) return false
    const parts = recipeParts(r,guide.items)
    return ingredients.every(id => parts.some(p => !p.substitute && linkedItem(p,guide.items)?.id === id)) &&
      [r.name,r.note,r.steps,r.safePortion,r.extra?.group,r.extra?.number,r.extra?.replacement,
        ...r.ingredients,...r.seasonings,...parts.map(p => partLabel(p) + ' ' + (linkedItem(p,guide.items)?.name ?? ''))].join(' ').toLowerCase().includes(q)
  }).sort((a,b) => Number(b.pinned) - Number(a.pinned) || (a.extra?.number || '~').localeCompare(b.extra?.number || '~')),
  [favorites,category,ingredients,q,guide])
  const choices = recipes.filter(r => !warnings(r, guide.items).length)
  const bookmark = (r: DietRecipe | DietItem) => <Button tone="quiet" aria-pressed={r.pinned}
    aria-label={(r.pinned ? '取消收藏' : '收藏') + r.name} className={r.pinned ? '!text-[var(--tb-warm)]' : '!text-[var(--tb-muted)]'}
    onClick={() => void ('kind' in r ? invoke('saveDietItem',{...r,pinned:!r.pinned}) : invoke('saveDietRecipe',{...r,pinned:!r.pinned})).catch(e => toast?.(errorText(e)))}>
    <Icon name="pin" className="size-3.5" />{r.pinned ? '已收藏' : '收藏'}
  </Button>
  const count = isRecipe ? recipes.length : items.length
  return <div className="grid min-w-0 gap-3 text-[13px]">
    <div className={row}>
      <Input className="min-w-36 flex-[1_1_220px]" placeholder={'搜索' + group + '、分类或备注'} aria-label={'搜索' + group}
        value={query} onChange={e => setQuery(e.currentTarget.value)} />
      <Select aria-label="分类" className="!w-32" value={category} onValueChange={setCategory}>
        <option value="">全部分类</option>
        {categories.map(c => <option key={c} value={c}>{c}</option>)}
      </Select>
      <Button data-favorites tone={favorites ? 'warm' : 'neutral'} aria-pressed={favorites} onClick={() => setFavorites(!favorites)}>只看收藏</Button>
      <Button tone="warm" data-add-diet onClick={() => isRecipe ? editRecipe('new') : editItem({kind:section})}><Icon name="plus" />新增{group}</Button>
      {!!guide.manuals.length && <Button className="ml-auto" data-read-manual onClick={() => setManual(true)}>离线手册</Button>}
      {isRecipe && <Button tone="quiet" onClick={copy}>复制菜单</Button>}
    </div>
    <div className={row}>
      {isRecipe && <>
        <Select aria-label="按现有食材筛选" className="!w-40" value="" onValueChange={id => { if (id) setIngredients([...ingredients,id]) }}>
          <option value="">按现有食材筛选</option>
          {guide.items.filter(i => i.kind === 'ingredient' && !ingredients.includes(i.id)).map(i =>
            <option key={i.id} value={i.id}>{[i.name,i.category].filter(Boolean).join(' · ')}</option>)}
        </Select>
        {ingredients.map(id => <Button key={id} onClick={() => setIngredients(ingredients.filter(x => x !== id))}>
          {guide.items.find(i => i.id === id)?.name ?? '已删除'} ×</Button>)}
        <Button data-random-recipe disabled={!choices.length} onClick={() => open({ recipe:choices[Math.floor(Math.random()*choices.length)]!.id })}>随机推荐一道</Button>
      </>}
      <span className={muted + ' mr-auto'}>{count} {isRecipe ? '道' : '项'}</span>

    </div>
    {isRecipe && recipes.length > choices.length && <span role="status" className={muted}>
      随机推荐已排除 {recipes.length - choices.length} 道含雷区或避免项的食谱{!choices.length && '，当前没有可推荐的食谱'}。
    </span>}
    {!count && <div className="grid justify-items-center gap-2 py-10 text-[var(--tb-muted)]">
      {q || favorites || category || ingredients.length ? <>
        没有匹配的{group}
        <Button onClick={() => { setQuery(''); setCategory(''); setIngredients([]); setFavorites(false) }}>清除筛选</Button>
      </> : '还没有' + group + '，点击上方按钮新增。'}
    </div>}
    <div className="min-w-0 overflow-hidden rounded-xl bg-[var(--tb-surface)]">
      {isRecipe ? recipes.map(r => <div className={entry} key={r.id}>
        <button data-recipe={r.id} className={recordButton} onClick={() => open({recipe:r.id})}>
          <span className={row}>
            <strong className={title}>{label(r)}</strong>
            {r.extra?.group && <span className={tag}>{r.extra.group}</span>}
            <span className={muted}>{[r.extra?.servings,r.mealTags.map(t => dietMealTagLabels[t]).join('/')].filter(Boolean).join(' · ')}</span>
          </span>
          <span className={'line-clamp-2 ' + muted}>{recipeParts(r,guide.items).filter(p => !p.substitute).map(partLabel).join('、') || r.note}</span>
          <Warning recipe={r} items={guide.items} />
        </button>
        {bookmark(r)}
      </div>) : items.map(i => <div className={entry} key={i.id}>
        <button data-item={i.id} className={recordButton} onClick={() => open({item:i.id})}>
          <span className={row}>
            <strong className={title}>{i.name}</strong>{i.category && <span className={tag}>{i.category}</span>}
            <span className={i.safety === 'avoid' ? danger : muted}>{tolerance(i)}</span>
            {guide.items.some(m => m.kind === 'minefield' && m.name === i.name) && <span className={danger}>个人雷区</span>}
          </span>
          {i.safeAmount && <span className="whitespace-pre-wrap">{i.safeAmount}</span>}
          <span className={'line-clamp-2 ' + muted}>{[i.extra?.usage,i.note].filter(Boolean).join(' · ')}</span>
        </button>
        {bookmark(i)}
      </div>)}
    </div>
    {(recipe || item) && <Dialog open size="md" title={recipe ? label(recipe) : item!.name} onClose={close}
      footer={<div className={row}>
        {history.length > 1 && <Button tone="quiet" onClick={() => setHistory(history.slice(0,-1))}>返回</Button>}
        <Button className="ml-auto" onClick={close}>关闭</Button>
        <Button data-diet-edit onClick={() => { close(); if (recipe) editRecipe(recipe); else if (item) editItem({item,kind:item.kind}) }}>编辑</Button>
        {recipe && <Button data-record-recipe tone="primary" onClick={() => { close(); record(recipe) }}>记录这一餐</Button>}
      </div>}>
      {recipe ? <RecipePage key={recipe.id} r={recipe} guide={guide} invoke={invoke} open={open} />
        : <ItemPage item={item!} guide={guide} open={open} />}
    </Dialog>}
    {manual && <ManualReader guide={guide} close={() => setManual(false)} />}
  </div>
}
