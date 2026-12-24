import { validateTodoBackup } from '../coordinators/validateBackup'
import { join } from 'node:path'
import type { DesktopPluginMain, PluginHostContext } from '@toolbox/sdk'
import { ArticleStore } from '../articles/main'
import { BotWebhookCoordinator } from '../coordinators/botWebhook'
import { DietGuideStore } from '../diet/main'
import { SymptomStore } from '../symptoms/main'
import { MealReminders } from '../meals/main/reminders'
import { MealStore } from '../meals/main'
import { pluginActions } from './actions'
import { focusScope } from './focusRounds'
import { todoScope } from './cloud'
import { TodoService } from './service'

function createServices(ctx: PluginHostContext) {
  const todo = new TodoService(ctx)
  const webhook = new BotWebhookCoordinator(ctx)
  const symptoms = new SymptomStore(ctx, join(ctx.dataDir, 'symptoms'))
  const meals = new MealStore(ctx, join(ctx.dataDir, 'meals'))
  const diet = new DietGuideStore(ctx, join(ctx.dataDir, 'diet'))
  const reminders = new MealReminders(ctx, join(ctx.dataDir, 'meals', 'photo-local.json'), () => meals.list(), () => todo.workOnly)
  todo.onWorkMode = work => work ? reminders.cancel() : reminders.refresh()
  meals.onChange = () => reminders.refresh()
  meals.onMealCreated = meal => todo.onMealCreated(meal)
  meals.onMealDeleted = mealId => todo.onMealDeleted(mealId)
  meals.onMealsSynced = records => todo.onMealsSynced(records)
  meals.canAttach = token => reminders.canAttach(token)
  const articles = new ArticleStore(ctx, join(ctx.dataDir, 'articles'), fetch, webhook)
  function privateRead<T>(run: () => T, all = false) {
    if (todo.workOnly || (all && todo.lifeOnly)) throw Error('当前视图不可用')
    return run()
  }
  const rpc = {
    ...todo.rpc,
    listSymptoms: () => privateRead(() => symptoms.list()),
    saveSymptom: (input: unknown) => privateRead(() => symptoms.edit(input)),
    deleteSymptom: (input: unknown) => privateRead(() => symptoms.edit(input, true)),
    mealPrompt: () => privateRead(async () => {
      const status = await reminders.current()
      if (!status?.due) return status
      const { notices } = await diet.get()
      if (todo.workOnly) return null
      return { ...status, rows:notices.map(({ id, text }) => ({ id, text })) }
    }),
    pickMealPhoto: (key: unknown) => privateRead(() => reminders.pickPhoto(key, async () => !!(await diet.get()).notices.length)),
    skipMealPhoto: (key: unknown) => privateRead(() => reminders.skip(key)),
    setMealNotifications: (enabled: unknown) => privateRead(() => reminders.set(enabled)),
    listMeals: () => privateRead(() => meals.list()),
    mealPhoto: (hash: unknown) => privateRead(() => meals.photo(hash)),
    saveMeal: (input: unknown) => privateRead(() => meals.save(input)),
    deleteMeal: (input: unknown) => privateRead(() => meals.delete(input)),
    mealWebhookStatus: () => privateRead(() => meals.webhookStatus()),
    saveMealWebhook: (url: unknown) => privateRead(() => meals.saveWebhook(url)),
    testMealWebhook: () => privateRead(() => meals.triggerWebhook()),
    getDietGuide: () => privateRead(() => diet.get()),
    saveDietNotice: (input: unknown) => privateRead(() => diet.notice(input)),
    reorderDietNotices: (input: unknown) => privateRead(() => diet.reorder(input)),
    removeDietRow: (input: unknown) => privateRead(() => diet.remove(input)),
    undoDietRow: (input: unknown) => privateRead(() => diet.remove(input, true)),
    saveDietRecipe: (input: unknown) => privateRead(() => diet.saveRecipe(input)),
    deleteDietRecipe: (input: unknown) => privateRead(() => diet.deleteRecipe(input)),
    saveDietItem: (input: unknown) => privateRead(() => diet.saveItem(input)),
    deleteDietItem: (input: unknown) => privateRead(() => diet.deleteItem(input)),
    listArticles: () => privateRead(() => articles.list(), true),
    articleAsset: (name: unknown) => privateRead(() => articles.asset(name), true),
    saveArticle: (input: unknown) => privateRead(() => articles.save(input), true),
    setArticleRead: (input: unknown) => privateRead(() => articles.setRead(input), true),
    setArticleProgress: (input: unknown) => privateRead(() => articles.setReadProgress(input), true),
    deleteArticle: (input: unknown) => privateRead(() => articles.delete(input), true),
    listBotCommands: () => privateRead(() => articles.listCommands(), true),
    submitBotCommand: (input: unknown) => privateRead(() => articles.submitCommand(input), true),
    deleteBotCommand: (input: unknown) => privateRead(() => articles.deleteCommand(input), true),
    listEntityLinks: () => privateRead(() => articles.listLinks(), true),
    saveEntityLink: (input: unknown) => privateRead(() => articles.saveLink(input), true),
    deleteEntityLink: (input: unknown) => privateRead(() => articles.deleteLink(input), true),
  }
  return { todo, symptoms, meals, diet, articles, webhook, reminders, rpc }
}

let service: ReturnType<typeof createServices> | undefined
const current = () => {
  if (!service) throw new Error('待办插件尚未启动')
  return service
}

const entry: DesktopPluginMain = {
  validateLocalBackup: validateTodoBackup,
  async onActivate(ctx) {
    const services = createServices(ctx)
    await Promise.all([services.symptoms.start(), services.meals.start(), services.diet.start(), services.articles.start()])
    service = services
    await services.todo.start()
    await services.reminders.start()
  },
  async onDeactivate() {
    const active = service
    service = undefined
    if (active) {
      active.webhook.stop()
      await active.reminders.stop()
      await Promise.all([active.todo.stop(), active.symptoms.stop(), active.meals.stop(), active.diet.stop(), active.articles.stop()])
    }
  },
  onHostActivity(activity) {
    if (activity !== 'unlock') service?.todo.hostActivity(activity)
    if (activity !== 'suspend') service?.reminders.refresh()
  },
  cloud: () => {
    const { todo, symptoms, meals, diet, articles } = current()
    return [todoScope('todo', todo), todoScope('habits', todo), meals.adapter(), diet.adapter(), articles.adapter(), symptoms.adapter(), focusScope(todo)]
  },
  actions: pluginActions(() => current().todo),
  get rpc() { return current().rpc },
}

export default entry
