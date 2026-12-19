import { execFile } from 'node:child_process'
import { createHmac, randomBytes, randomUUID, timingSafeEqual } from 'node:crypto'
import { link, mkdir, readFile, rename, rm, writeFile } from 'node:fs/promises'
import { dirname, join, resolve } from 'node:path'
import {
  digest, fromDisk, localEntry, mergeImport, object, parse, read, requireInput as check,
  saveImport, structuredInput, validSource, selection, pruneNotices,
} from './importData.mjs'

// Only this module selects filenames. Nothing in the document is a command, URL
// to fetch, filesystem reference, or argument to a program.
function paths(path, prune = false) {
  // An old client must neither see this request nor accept it as a handbook.
  const dir = join(dirname(dirname(path)), prune ? '.diet-prune-notices-v1' : '.diet-import-v1')
  return {
    prune, kind:prune ? 'prune-notices' : 'import',
    dir, pending: join(dir,'pending.dpapi'), planned: join(dir,'planned.dpapi'),
    receipt: join(dir,'receipt.dpapi'), retry: join(dir,'retry'), lock: join(dir,'transaction.lock'),
    profile: digest((prune ? 'prune-notices\0' : '') + resolve(path).toLowerCase()),
  }
}
const maxBytes = 32 * 1024 * 1024
const hash = /^[0-9a-f]{64}$/
const error = '无法验证本机暂存包'
const busy = '暂存或饮食库正在写入，请稍后重试'

// Windows CurrentUser DPAPI provides confidentiality and integrity across Node
// and Electron. Fixed script, binary pipes only, never interpolate input in a
// script/argument/environment, and never propagate process output on failure.
function dpapi(bytes, protect) {
  check(process.platform === 'win32' && process.env.SystemRoot, '暂存仅支持 Windows 当前用户')
  check(bytes.length > 0 && bytes.length <= maxBytes, '暂存包大小无效')
  const script = [
    "$ErrorActionPreference='Stop'",
    'Add-Type -AssemblyName System.Security',
    '$inputBytes = New-Object System.IO.MemoryStream',
    '[Console]::OpenStandardInput().CopyTo($inputBytes)',
    "$purpose = [Text.Encoding]::UTF8.GetBytes('ToolboxNext.diet.local-import.v1')",
    '$outBytes = [System.Security.Cryptography.ProtectedData]::' + (protect ? 'Protect' : 'Unprotect') +
      '($inputBytes.ToArray(), $purpose, [System.Security.Cryptography.DataProtectionScope]::CurrentUser)',
    '[Console]::OpenStandardOutput().Write($outBytes, 0, $outBytes.Length)',
  ].join('; ')
  return new Promise((accept, reject) => {
    const child = execFile(join(process.env.SystemRoot,'System32','WindowsPowerShell','v1.0','powershell.exe'),
      ['-NoProfile','-NonInteractive','-Command',script],
      { windowsHide:true, timeout:15_000, maxBuffer:maxBytes, encoding:'buffer' },
      (err, stdout) => err || !stdout.length ? reject(Error(error)) : accept(stdout))
    child.stdin.on('error', () => reject(Error(error)))
    child.stdin.end(bytes)
  })
}

// Authenticate the entire frame (including any trailing bytes). The one-use
// authentication key is itself inside the current user's DPAPI envelope.
const tag = (key, bytes) => createHmac('sha256',key).update(bytes).digest()
async function seal(value) {
  const key = randomBytes(32)
  const bytes = await dpapi(Buffer.concat([key,Buffer.from(JSON.stringify(value))]),true)
  return Buffer.concat([tag(key,bytes),bytes])
}
async function unseal(blob, profile, kind) {
  check(blob.length > 32,error)
  const bytes = blob.subarray(32)
  const plain = await dpapi(bytes,false)
  check(plain.length > 32 && timingSafeEqual(blob.subarray(0,32),tag(plain.subarray(0,32),bytes)),error)
  const row = parse(new TextDecoder('utf8',{fatal:true}).decode(plain.subarray(32)))
  check(row?.version === 1 && row.kind === kind && row.profile === profile && hash.test(row.fingerprint),error)
  return row
}
async function bytes(path) {
  const info = await localEntry(path)
  if (!info) return null
  check(info.size <= maxBytes + 32,error)
  return readFile(path)
}

async function atomic(path, data, exclusive = false) {
  const temp = path + '.' + randomUUID()
  try {
    await writeFile(temp,data,{mode:0o600,flag:'wx',flush:true})
    check((await readFile(temp)).equals(data),error)
    // Publishing a new pending package must never replace another package.
    if (exclusive) await link(temp,path)
    else await rename(temp,path)
  } finally { await rm(temp,{force:true}) }
}

// The app already holds Electron's single-instance lock. Coordinate with the
// standalone CLI as well. Recover only abandoned locks created by this module.
async function locked(path, job) {
  const owner = Buffer.from('diet-stage-v1:' + process.pid + ':' + randomUUID())
  try { await atomic(path,owner,true) }
  catch (e) {
    if (e.code !== 'EEXIST') throw e
    const info = await localEntry(path)
    check(info && info.size < 128,busy)
    const existing = await read(path,true)
    const pid = /^diet-stage-v1:(\d+):[a-f0-9-]{36}$/.exec(existing ?? '')?.[1]
    if (!pid) throw Error(busy)
    try { process.kill(Number(pid),0); throw Error(busy) }
    catch (reason) { if (reason.code !== 'ESRCH') throw Error(busy) }
    check(await read(path,true) === existing,busy)
    await rm(path)
    await atomic(path,owner,true)
  }
  try { return await job() }
  finally {
    if ((await readFile(path).catch(() => null))?.equals(owner)) await rm(path,{force:true})
  }
}

function validate(source, input, prune) {
  if (prune) {
    check(source === null,error)
    return { fingerprint:digest(JSON.stringify(selection(input))), totals:{notices:input.length} }
  }
  validSource(source)
  structuredInput(input)
  // A stage must be self-contained. This pass intentionally never opens the
  // live database (including to resolve aliases or references).
  mergeImport(fromDisk(null),input,source)
  return {
    fingerprint: digest(JSON.stringify([source,input])),
    totals: { items:input.items?.length ?? 0, recipes:input.recipes?.length ?? 0,
      notices:input.notices?.length ?? 0, manuals:input.markdown === undefined ? 0 : 1 },
  }
}
async function pending(blob, p) {
  const row = await unseal(blob,p.profile,p.kind)
  object(row,['version','kind','profile','fingerprint','source','input'],'暂存包')
  const {fingerprint, totals} = validate(row.source,row.input,p.prune)
  check(fingerprint === row.fingerprint,error)
  return {...row, totals, ticket:digest(blob)}
}
async function receipt(path, p) {
  const raw = await bytes(path)
  if (!raw) return null
  const r = await unseal(raw,p.profile,'receipt')
  check(hash.test(r.ticket) && hash.test(r.beforeHash) && hash.test(r.afterHash) && Number.isSafeInteger(r.at),error)
  check(r.backup === null || /^diet-\d+-[a-f0-9-]{36}\.json$/.test(r.backup),error)
  const counts = {}
  const fields = p.prune ? ['selected','matched','changed','alreadyDeleted','missing']
    : ['inserted','updated','unchanged','deletedKept','editedKept']
  for (const k of fields) {
    check(Number.isSafeInteger(r.counts?.[k]) && r.counts[k] >= 0,error)
    counts[k] = r.counts[k]
  }
  return { ticket:r.ticket, fingerprint:r.fingerprint, beforeHash:r.beforeHash, afterHash:r.afterHash, at:r.at, backup:r.backup, counts }
}

async function pendingState(p,ticket) {
  if (await localEntry(p.planned) || (await receipt(p.receipt,p))?.ticket === ticket) return 'finishing'
  return (await bytes(p.retry))?.toString() === ticket ? 'retry' : 'staged'
}

export async function stageStatus(path, expected, prune = false) {
  const p = paths(path,prune)
  const wanted = expected && validate(expected.source,expected.input,prune).fingerprint
  function report(fingerprint, data) {
    if (!expected) return {ok:true,...data}
    return {ok:wanted === fingerprint, matches:wanted === fingerprint, ...data}
  }
  if (!(await localEntry(p.dir,true))) return report(null,{state:'empty'})
  const blob = await bytes(p.pending)
  if (blob) {
    try {
      const row = await pending(blob,p)
      const state = await pendingState(p,row.ticket)
      return report(row.fingerprint,{state,ticket:row.ticket,totals:row.totals})
    } catch { return {ok:false,state:'invalid',ticket:digest(blob)} }
  }
  const last = await receipt(p.receipt,p)
  if (!last) return report(null,{state:'empty'})
  const {fingerprint,beforeHash,afterHash,...safe} = last
  const summary = report(fingerprint,{state:'applied',...safe})
  if (expected && summary.ok) {
    await localEntry(path)
    summary.unchangedSinceImport = digest((await read(path,true)) ?? '') === afterHash
  }
  return summary
}

export async function stageDiet(path, source, input, prune = false) {
  const p = paths(path,prune)
  const { fingerprint, totals } = validate(source,input,prune)
  await localEntry(p.dir,true)
  await mkdir(p.dir,{recursive:true,mode:0o700})
  return locked(p.lock,async () => {
    const current = await bytes(p.pending)
    if (current) {
      const row = await pending(current,p)
      check(row.fingerprint === fingerprint,'已有不同暂存，先核验票据或明确撤销')
      return {ok:true,state:await pendingState(p,row.ticket),ticket:row.ticket,totals,written:false}
    }
    const last = await receipt(p.receipt,p)
    if (last?.fingerprint === fingerprint) return {ok:true,state:'applied',ticket:last.ticket,written:false}
    const blob = await seal({version:1,kind:p.kind,profile:p.profile,fingerprint,source,input})
    await atomic(p.pending,blob,true)
    return {ok:true,state:'staged',ticket:digest(blob),totals,written:true}
  })
}

export async function cancelStage(path, ticket, prune = false) {
  const p = paths(path,prune)
  check(hash.test(ticket) && await localEntry(p.dir,true),'请提供待撤销暂存的完整票据')
  return locked(p.lock,async () => {
    const blob = await bytes(p.pending)
    check(blob && digest(blob) === ticket,'待撤销票据不匹配或已接收')
    // A crash can leave pending alongside an already committed library. Never
    // claim that revocation undoes a write or remove its recovery record.
    const committing = '已进入接收，请在新版正常启动后核验回执'
    check((await receipt(p.receipt,p))?.ticket !== ticket,committing)
    const plan = await receipt(p.planned,p)
    if (plan) {
      await localEntry(path)
      check(plan.ticket === ticket && plan.beforeHash === digest((await read(path,true)) ?? ''),committing)
    }
    await rm(p.planned,{force:true})
    await rm(p.retry,{force:true})
    await rm(p.pending)
    return {ok:true,state:'cancelled',ticket}
  })
}

async function receive(path,p,blob) {
  const row = await pending(blob,p)
  const {ticket,fingerprint} = row
  async function authorize() {
    const owner = parse(await read(join(dirname(path),'diet-reader.json')))
    check(owner.format === 1 && (!p.prune || owner.noticePrune === 1) && owner.pid === process.pid && (await bytes(p.pending))?.equals(blob),busy)
  }
  await authorize()
  await localEntry(path)
  const before = await read(path,true)
  const current = fromDisk(before)
  const beforeHash = digest(before ?? '')
  const done = await receipt(p.receipt,p)
  if (done?.ticket !== ticket) {
    const plan = await receipt(p.planned,p)
    if (plan?.ticket !== ticket || plan.afterHash !== beforeHash) {
      const {body,counts} = p.prune ? pruneNotices(before,row.input) : mergeImport(current,row.input,row.source)
      const record = async backup => atomic(p.planned,await seal({
        version:1, kind:'receipt',profile:p.profile,ticket,fingerprint,counts,backup,beforeHash,at:Date.now(),
        afterHash:body === null ? beforeHash : digest(body),
      }))
      // Persist the acknowledgement before the database rename. A crash between
      // that rename and publication can then finish without a second import.
      if (body !== null) await saveImport(path,body,before,authorize,record)
      else await record(null)
    }
    const proof = await receipt(p.planned,p)
    check(proof?.ticket === ticket && proof.afterHash === digest((await read(path,true)) ?? ''),error)
    await authorize()
    await rename(p.planned,p.receipt)
  }
  await rm(p.pending)
  await rm(p.retry,{force:true})
}

export async function receiveStagedDiet(path) {
  await receiveInbox(path,false)
  await receiveInbox(path,true)
}

async function receiveInbox(path,prune) {
  const p = paths(path,prune)
  let blob
  try {
    if (!await localEntry(p.dir,true) || !await localEntry(p.pending)) return
    await locked(p.lock,async () => {
      blob = await bytes(p.pending)
      if (!blob) return
      await locked(path + '.lock',() => receive(path,p,blob))
    })
  } catch {
    // Never block plugin activation or log document/OS errors. A failed stage
    // stays in the private inbox and can be verified, retried or revoked.
    if (blob) await atomic(p.retry,Buffer.from(digest(blob))).catch(() => {})
  }
}
