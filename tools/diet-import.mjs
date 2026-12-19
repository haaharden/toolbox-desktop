import { execFileSync } from 'node:child_process'
import { mkdir, open, rm, writeFile } from 'node:fs/promises'
import { dirname, extname, join, resolve } from 'node:path'
import {
  digest, parse, read, withoutBom, fromDisk, localEntry, mergeImport, saveImport, structuredInput,
  validSource, requireInput as check, selection, pruneNotices,
} from '../plugins/todo/src/diet/main/importData.mjs'
import { stageDiet, stageStatus, cancelStage } from '../plugins/todo/src/diet/main/staged.mjs'
import { parseMarkdown } from './diet-markdown.mjs'

async function ensureOffline(path, prune) {
  const dir = dirname(path)
  const marker = await read(join(dir, 'diet-reader.json'), true)
  const info = marker && parse(marker)
  const standard = join(process.env.APPDATA || '', 'ToolboxNext', 'plugins', 'todo', 'data', 'diet', 'diet-guide.json')
  if (resolve(path).toLowerCase() === resolve(standard).toLowerCase()) {
    check(process.env.APPDATA && info?.format === 1, '安装版须先升级至 0.1.35 或更高版本，启动并完全退出一次')
    if (prune) check(info.noticePrune === 1, '请用 --stage 暂存，或待 0.1.36 或更高版本正常启动并退出后执行')
    const running = execFileSync('tasklist.exe', ['/FI', 'IMAGENAME eq ToolboxNext.exe', '/NH', '/FO', 'CSV'], { windowsHide: true })
    check(!/ToolboxNext\.exe/i.test(running.toString()), '请先完全退出 ToolboxNext，包括托盘')
  }
  check(!info?.pid, '应用正在使用数据，或上次异常退出，请正常启动并完全退出后重试')
}

function args(rest) {
  const out = {}
  for (let i = 0; i < rest.length; i++) {
    const name = rest[i]
    check(!Object.hasOwn(out, name), '参数重复')
    if (['--apply', '--preview', '--stage'].includes(name)) out[name] = true
    else {
      check(['--file', '--source', '--supplement', '--report'].includes(name) && rest[i+1] && !rest[i+1].startsWith('--'), '参数错误')
      out[name] = rest[++i]
    }
  }
  check(['--apply','--preview','--stage'].filter(k => out[k]).length <= 1 && out['--file'], '请提供 --file，--preview、--apply 与 --stage 不可同时使用')
  return out
}

export async function runDietImport(command, rest, path) {
  const prune = command.startsWith('prune-')
  if (prune) command = command.slice(6)
  if (['status','unstage','verify'].includes(command) || rest.includes('--stage')) {
    check((process.env.TOOLBOX_DATA_DIR || process.env.APPDATA) && /^[A-Za-z]:\\/.test(resolve(path)), '暂存需要本机 Windows 配置目录')
  }
  if (command === 'status' || command === 'unstage') {
    if (command === 'status') check(!rest.length, 'diet status 不接受参数')
    else check(rest.length === 2 && rest[0] === '--ticket', '撤销需要 --ticket')
    const status = command === 'status' ? await stageStatus(path,undefined,prune) : await cancelStage(path,rest[1],prune)
    console.log(JSON.stringify(status))
    if (!status.ok) process.exitCode = 2
    return
  }
  const options = args(rest)
  const staging = !!options['--stage']
  if (prune) {
    const flags = command === 'verify' ? ['--file'] : ['--file','--preview','--apply','--stage']
    check((command === 'notices' || command === 'verify') && Object.keys(options).every(k => flags.includes(k)) &&
      extname(options['--file']).toLowerCase() === '.json' && /^[A-Za-z]:\\/.test(resolve(options['--file'])),
      '仅支持本机独立 JSON 文件及明确的清理操作')
  } else if (staging || command === 'verify') {
    check((command === 'import' || command === 'verify' && !staging) &&
      Object.keys(options).every(k => ['--file','--source','--stage'].includes(k)) &&
      extname(options['--file']).toLowerCase() === '.json' && /^[A-Za-z]:\\/.test(resolve(options['--file'])),
      '暂存和核验仅支持 --source 与本机独立 --file JSON')
  }
  const apply = !!options['--apply'], reportFile = options['--report']
  const file = options['--file'], source = options['--source'], supplement = options['--supplement']
  const restoring = command === 'restore'
  check(!reportFile || (!apply && !restoring), '仅导入预览时可生成逐条明细')
  check(!reportFile || resolve(reportFile).toLowerCase() !== resolve(path).toLowerCase(), '明细文件不可覆盖本机数据')
  check(![file, supplement].some(f => f && resolve(f).toLowerCase() === resolve(path).toLowerCase()), '输入与本机数据不能相同')
  if (prune || staging || command === 'verify') {
    const info = await localEntry(file)
    check(info && info.size <= 32 * 1024 * 1024, '请检查本机 JSON 文件及大小')
  }
  const raw = await read(file)
  const input = withoutBom(raw)
  let parsed, backup
  if (prune) {
    parsed = selection(parse(input))
    if (staging || command === 'verify') {
      const result = staging ? await stageDiet(path,null,parsed,true) : await stageStatus(path,{source:null,input:parsed},true)
      console.log(JSON.stringify(result))
      if (!result.ok) process.exitCode = 2
      return
    }
  } else if (restoring) {
    check(!source && !supplement, '回退仅需备份路径')
    backup = parse(input)
    check(backup.version === 1 && (backup.before === null || typeof backup.before === 'string') &&
      digest(backup.before ?? '') === backup.beforeHash, '备份校验失败')
    fromDisk(backup.before)
  } else {
    validSource(source)
    if (extname(file).toLowerCase() === '.json') {
      check(!supplement, 'JSON 文件不需要补充文件')
      parsed = structuredInput(parse(input))
      if (staging || command === 'verify') {
        const result = staging ? await stageDiet(path, source, parsed) : await stageStatus(path, { source, input:parsed })
        console.log(JSON.stringify(result))
        if (!result.ok) process.exitCode = 2
        return
      }
    } else parsed = parseMarkdown(input, supplement ? parse(withoutBom(await read(supplement))) : {})
    if (reportFile) {
      // The explicit, exclusive private report contains source excerpts. Never echo them to stdout.
      const { markdown, ...preview } = parsed
      if (markdown && preview.issues) {
        const lines = markdown.split(/\r\n?|\n/)
        preview.issues = preview.issues.map(i => ({ ...i, original: lines[i.line - 1] }))
      }
      await writeFile(reportFile, JSON.stringify(preview, null, 2), { mode:0o600, flag:'wx', flush:true })
    }
    if (parsed.issues?.length) {
      console.log(JSON.stringify({ ok: false, written: false, issues: parsed.issues }, null, 2))
      process.exitCode = 2
      return
    }
  }
  const dir = dirname(path)
  if (prune) { await localEntry(dir,true); await localEntry(path) }
  let lock
  if (apply) {
    await ensureOffline(path,prune)
    await mkdir(dir, { recursive: true })
    lock = await open(path + '.lock', 'wx').catch(() => { throw Error('已有写入锁，请先核实其他写入进程') })
  }
  try {
    const before = await read(path, true)
    const current = fromDisk(before)
    if (restoring) check(digest(before ?? '') === backup.afterHash, '备份后有新改动，拒绝覆盖')
    const { body, counts, warnings } = restoring ? { body: backup.before }
      : prune ? pruneNotices(before,parsed) : mergeImport(current, parsed, source)
    const report = { ok: true, mode: apply ? 'apply' : 'preview', written: false, counts, warnings }
    if (apply && (restoring || body !== null) && body !== before) {
      report.backup = await saveImport(path, body, before, () => ensureOffline(path,prune))
      report.written = true
    }
    console.log(JSON.stringify(report, null, 2))
  } finally {
    if (lock) { await lock.close(); await rm(path + '.lock', { force: true }) }
  }
}
