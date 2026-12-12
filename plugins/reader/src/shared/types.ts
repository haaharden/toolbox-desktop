export const MAX_BYTES = 24 * 1024 * 1024
export const encoder = new TextEncoder()
export function base64(bytes: Uint8Array) {
  let text = ''
  for (let i = 0; i < bytes.length; i += 32768) text += String.fromCharCode(...bytes.subarray(i, i + 32768))
  return btoa(text)
}
export function bytes64(value: string) {
  if (value.length > Math.ceil(MAX_BYTES / 3) * 4) throw Error('文件超过 24 MB')
  return Uint8Array.from(atob(value), (char) => char.charCodeAt(0))
}
export async function hash(bytes: Uint8Array<ArrayBuffer>) {
  return Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256', bytes)), (b) =>
    b.toString(16).padStart(2, '0'),
  ).join('')
}
export type Category = '书籍' | '小说' | '文章'
export type Kind = 'epub' | 'txt' | 'article' | 'md'
export type Position = { spine: string; anchor: string; paragraph: number; offset: number }
export type Book = {
  v: 1
  kind: Kind
  id: string
  category?: Category
  documentId?: string
  edition?: number
  tags?: string[]
  relocated?: boolean
  title: string
  source: string
  stamp: number
  device: string
  position: Position | null
}
export type Block = {
  tag: 'p' | 'h2' | 'h3' | 'pre' | 'figcaption' | 'img'
  text: string
  image?: string
  frontMatter?: boolean
  spine: string
  anchor: string
}
export type Chapter = { label: string; paragraph: number }
export type Document = {
  title: string
  blocks: Block[]
  toc: Chapter[]
  cover?: string
  author?: string
  missing?: number
}
export type Appearance = {
  font: number
  width: number
  spacing?: number
  margin?: number
  paper?: 'auto' | 'light' | 'sepia' | 'dark'
  face?: 'serif' | 'sans'
}
export type Details = {
  author?: string
  image?: string
  excerpt?: string
  opening?: string | null
  length: number
  toc: Chapter[]
  missing?: number
}
export type Request = {
  connection?: string
  url: string
  method?: string
  headers?: Record<string, string>
  body?: string
}
export type ResponseData = { status: number; url: string; type: string; body: string }
export type Config = {
  managed?: boolean
  connection?: string
  provider: 'local' | 'drive'
}
export type Settings = Config
export type ShelfChange = { before: string[]; remove?: string; revision?: string }
export interface Platform {
  delivered?(handler:()=>void):()=>void
  delivery?():Promise<void>
  inbox?(enable:boolean):Promise<string>
  read(key: string): Promise<string | null>
  write(key: string, data: string, change?: ShelfChange): Promise<void>
  config(): Promise<Config>
  configure(settings: Settings): Promise<void>
  request(channel: 'article' | 'remote', request: Request): Promise<ResponseData>
  cloudBook?(key: string): Promise<string>
  cloudSync?(): Promise<void>
  showSwitcher?(show: boolean): void
  backEnabled?(enabled: boolean): void
  paper?(paper: NonNullable<Appearance['paper']>): void
  mobile: boolean
}
export function checked(response: ResponseData, allowed: number[] = []) {
  if ((response.status < 200 || response.status >= 300) && !allowed.includes(response.status)) {
    throw Error(
      response.status === 401 || response.status === 403
        ? `访问被拒绝（${response.status}），请检查授权和应用密码后重试`
        : `服务器返回 ${response.status}，请检查地址后重试`,
    )
  }
  return response
}
export const jsonBytes = (value: unknown) => encoder.encode(JSON.stringify(value))
export const json64 = (value: unknown) => base64(jsonBytes(value))
export const parse64 = (data: string) =>
  JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(bytes64(data)))
