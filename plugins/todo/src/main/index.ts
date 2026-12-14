import { join } from 'node:path'
import type { DesktopPluginMain, PluginHostContext } from '@toolbox/sdk'
import { ArticleStore } from '../articles/main'
import { BotWebhookCoordinator } from '../coordinators/botWebhook'
import { DietGuideStore } from '../diet/main'
import { MealStore } from '../meals/main'
import { pluginActions } from './actions'
import { todoScope } from './cloud'
import { TodoService } from './service'

function createServices(ctx: PluginHostContext) {
  const todo = new TodoService(ctx)
  const webhook = new BotWebhookCoordinator(ctx)
  const meals = new MealStore(ctx, join(ctx.dataDir, 'meals'))
  const diet = new DietGuideStore(ctx, join(ctx.dataDir, 'diet'))
  const articles = new ArticleStore(ctx, join(ctx.dataDir, 'articles'), fetch, webhook)
  const rpc = {
    ...todo.rpc,
    listMeals: () => meals.list(),
    mealPhoto: (hash: unknown) => meals.photo(hash),
    saveMeal: (input: unknown) => meals.save(input),
    deleteMeal: (input: unknown) => meals.delete(input),
    mealWebhookStatus: () => meals.webhookStatus(),
    saveMealWebhook: (url: unknown) => meals.saveWebhook(url),
    testMealWebhook: () => meals.triggerWebhook(),
    getDietGuide: () => diet.get(),
    saveDietRecipe: (input: unknown) => diet.saveRecipe(input),
    deleteDietRecipe: (input: unknown) => diet.deleteRecipe(input),
    saveDietItem: (input: unknown) => diet.saveItem(input),
    deleteDietItem: (input: unknown) => diet.deleteItem(input),
    listArticles: () => articles.list(),
    articleAsset: (name: unknown) => articles.asset(name),
    saveArticle: (input: unknown) => articles.save(input),
    setArticleRead: (input: unknown) => articles.setRead(input),
    setArticleProgress: (input: unknown) => articles.setReadProgress(input),
    deleteArticle: (input: unknown) => articles.delete(input),
    listBotCommands: () => articles.listCommands(),
    submitBotCommand: (input: unknown) => articles.submitCommand(input),
    deleteBotCommand: (input: unknown) => articles.deleteCommand(input),
    listEntityLinks: () => articles.listLinks(),
    saveEntityLink: (input: unknown) => articles.saveLink(input),
    deleteEntityLink: (input: unknown) => articles.deleteLink(input),
  }
  return { todo, meals, diet, articles, webhook, rpc }
}

let service: ReturnType<typeof createServices> | undefined
const current = () => {
  if (!service) throw new Error('待办插件尚未启动')
  return service
}

const entry: DesktopPluginMain = {
  async onActivate(ctx) {
    const services = createServices(ctx)
    await Promise.all([services.meals.start(), services.diet.start(), services.articles.start()])
    service = services
    await services.todo.start()
  },
  async onDeactivate() {
    const active = service
    service = undefined
    if (active) {
      active.webhook.stop()
      await Promise.all([active.todo.stop(), active.meals.stop(), active.diet.stop(), active.articles.stop()])
    }
  },
  onHostActivity(activity) { service?.todo.hostActivity(activity) },
  cloud: () => {
    const { todo, meals, diet, articles } = current()
    return [todoScope('todo', todo), todoScope('habits', todo), meals.adapter(), diet.adapter(), articles.adapter()]
  },
  actions: pluginActions(() => current().todo),
  get rpc() { return current().rpc },
}

export default entry
