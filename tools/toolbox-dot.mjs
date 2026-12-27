#!/usr/bin/env node
// A standalone client. Only the running Toolbox instance owns the data and the undo log.
import { readFile } from 'node:fs/promises'
import { request } from 'node:http'
import { basename, dirname, join } from 'node:path'

const usage = `PowerShell
  node .\\toolbox-dot.mjs status
  $OutputEncoding = [Text.UTF8Encoding]::new($false)
  '{"action":"today"}' | node .\\toolbox-dot.mjs

本机命令需在 Toolbox 的「Dot → 本机接口」点击「开启本机接口」。使用云端收件箱无需开启。
新建规划、更新规划或思考整理稿、恢复整理历史请使用云端收件箱。
每次从标准输入接收一个 UTF-8 JSON 对象，最多 64 KiB。示例
{"action":"today"}
{"action":"todo_add","requestId":"demo-01","text":"整理书桌"}
{"action":"undo","requestId":"demo-02","targetRequestId":"demo-01"}

只读操作
  status                 仅检测连接
  today                  今天的待办与逾期未完成项
  todo_search            按 query 或 date 查未完成项，也可同时指定
  thought_search         query
  thought_get            id

单条写入，每次需提供唯一 requestId，限 1 至 120 位英文字母、数字或 _.:-
  todo_add               text, date?, time?
  todo_done              id, expected
  todo_reschedule        id, expected, date, time?
  thought_create         title, content, todoId?
  thought_append         id, content, todoId?
  reflection_add         content, date?, title?
  undo                   targetRequestId

expected 使用 today 中该项的 updatedAt。日期 YYYY-MM-DD，提醒使用本机未来时间 HH:mm。
改期时省略 time 会沿用原时间，传 null 会清除提醒。
ok=true 仅表示本机成功。断线或超时后仅用原 requestId 和原内容重试。`

const reads = new Set(['status', 'today', 'todo_search', 'thought_search', 'thought_get'])
const writes = new Set(['todo_add', 'todo_done', 'todo_reschedule', 'thought_create',
  'thought_append', 'reflection_add', 'undo'])
const failure = (code, error) => ({ ok: false, code, error })

async function readJson(stream, limit) {
  const chunks = []
  let length = 0
  for await (const chunk of stream) {
    length += chunk.length
    if (length > limit) throw Error('oversized')
    chunks.push(chunk)
  }
  return JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(Buffer.concat(chunks)))
}

async function connect() {
  const dir = process.env.TOOLBOX_DATA_DIR || join(process.env.APPDATA, 'ToolboxNext', 'plugins', 'todo', 'data')
  // Keep the short-lived token outside the directory included in local backups.
  const instance = join(basename(dir) === 'data' ? dirname(dir) : dir, 'dot-instance.json')
  const { version, port, token } = JSON.parse(await readFile(instance, 'utf8'))
  if (version !== 1 || !Number.isInteger(port) || port < 1 || port > 65535 ||
      typeof token !== 'string' || !/^[a-f0-9]{64}$/.test(token)) throw Error('invalid instance')

  async function post(input) {
    const body = Buffer.from(JSON.stringify(input))
    const response = await new Promise((resolve, reject) => {
      const req = request({
        hostname: '127.0.0.1', port, path: '/dot/v1', method: 'POST',
        agent: false, signal: AbortSignal.timeout(12_000),
        headers: {
          'Content-Type': 'application/json', 'Content-Length': body.length,
          Authorization: 'Bearer ' + token,
        },
      }, resolve)
      req.on('error', reject)
      req.end(body)
    })
    const data = await readJson(response, 4 * 1024 * 1024)
    if (JSON.stringify(data).includes(token)) throw Error('invalid response')
    if (response.statusCode === 200 && data?.ok === true) return data
    if (response.statusCode >= 400 && response.statusCode < 500 && data?.ok === false &&
        typeof data.error === 'string') return failure('rejected', data.error)
    throw Error('unconfirmed')
  }

  // A stale instance file may point to a reused port. Check before sending any user content.
  const status = await post({ action: 'status' })
  if (!status.ok || status.version !== 1) throw Error('incompatible instance')
  return post
}

async function run(args) {
  const input = args.length === 0 ? await readJson(process.stdin, 64 * 1024).catch(() => null)
    : args.length === 1 && args[0] === 'status' ? { action: 'status' } : null
  const write = writes.has(input?.action)
  if (!write && !reads.has(input?.action))
    return failure('invalid', '需要一个有效的 UTF-8 JSON 请求，最多 64 KiB。运行 --help 查看用法。')
  if (write && (typeof input.requestId !== 'string' || !/^[a-zA-Z0-9_.:-]{1,120}$/.test(input.requestId)))
    return failure('invalid', '写入必须指定 requestId，限 1 至 120 位英文字母、数字或 _.:-。')

  const post = await connect().catch(() => null)
  if (!post) return failure('offline', '本次未提交。请打开 Toolbox 桌面端，在「Dot → 本机接口」点击「开启本机接口」后重试。')
  if (input.action === 'status') return { ok: true, version: 1 }
  try {
    const result = await post(input)
    if (write && result.ok && result.requestId !== input.requestId) throw Error('mismatched receipt')
    return result
  } catch {
    return write ? failure('unknown', '写入结果未确认。请用原 requestId 和原内容重试。')
      : failure('unavailable', '未能从 Toolbox 读取结果，请稍后重试。')
  }
}

const args = process.argv.slice(2)
if ((args.length === 0 && process.stdin.isTTY) || (args.length === 1 && ['help', '--help', '-h'].includes(args[0]))) {
  console.log(usage)
} else {
  const result = await run(args)
  console.log(JSON.stringify(result))
  if (!result.ok) process.exitCode = 1
}
