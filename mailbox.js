import { randomUUID } from 'node:crypto'
import { lstat, mkdir, readFile, readdir, realpath, rename, rm, stat, truncate, writeFile } from 'node:fs/promises'
import { homedir } from 'node:os'
import { isAbsolute, join, resolve } from 'node:path'

export const promptLimit = 256 * 1024
export const deadlineMs = 90_000
const idPattern = /^\d{13}-[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/

export function newId() {
  return Date.now() + '-' + randomUUID()
}

export function expiresAt(id) {
  return Number(id.slice(0, 13)) + deadlineMs
}

export async function mailbox() {
  const home = process.env.DSH_HOME?.trim() || join(homedir(), '.dsh')
  const dir = resolve(home, 'handoff')
  await mkdir(dir, { recursive: true, mode: 0o700 })
  const info = await lstat(dir)
  if (!info.isDirectory() || info.uid !== process.getuid() || (info.mode & 0o077)) {
    throw new Error('交接目录须为当前用户独占的目录（权限 700）：' + dir)
  }
  return dir
}

function entry(dir, id, extension) {
  if (typeof id !== 'string' || !idPattern.test(id)) throw new Error('无效的交接编号')
  return join(dir, id + extension)
}

export async function validateDraft({ cwd, prompt }) {
  if (typeof cwd !== 'string' || !isAbsolute(cwd)) throw new Error('工作目录必须是绝对路径')
  // A blank prompt is a request to open the session with an empty composer.
  if (typeof prompt !== 'string') throw new Error('提示词必须是字符串')
  if (Buffer.byteLength(prompt) > promptLimit) throw new Error('提示词超过 256 KiB')
  const directory = await realpath(cwd).catch(error => {
    if (error.code === 'ENOENT') throw new Error('工作目录不存在：' + cwd)
    throw error
  })
  if (!(await stat(directory)).isDirectory()) throw new Error('工作目录不是文件夹：' + cwd)
  return { cwd: directory, prompt }
}

async function publish(dir, id, extension, data) {
  const temporary = entry(dir, id, '.' + randomUUID() + '.tmp')
  try {
    await writeFile(temporary, JSON.stringify(data), { flag: 'wx', mode: 0o600 })
    await rename(temporary, entry(dir, id, extension))
  } finally {
    await rm(temporary, { force: true })
  }
}

export function enqueue(dir, id, draft) {
  return publish(dir, id, '.ready', draft)
}

// Unlink and claim race on a single name. Only the winning operation can proceed.
export async function cancelPending(dir, id) {
  try {
    await rm(entry(dir, id, '.ready'))
    return true
  } catch (error) {
    if (error.code === 'ENOENT') return false
    throw error
  }
}

export async function receipt(dir, id) {
  const path = entry(dir, id, '.result')
  try {
    const result = JSON.parse(await readFile(path, 'utf8'))
    await rm(path, { force: true })
    return result
  } catch (error) {
    if (error.code === 'ENOENT') return undefined
    throw error
  }
}

export async function finish(dir, id, result) {
  const claimed = entry(dir, id, '.claimed')
  try {
    await lstat(claimed)
  } catch (error) {
    if (error.code === 'ENOENT') return // A previous acknowledgement was committed.
    throw error
  }
  await publish(dir, id, '.result', result)
  await rm(claimed, { force: true })
}

export async function take(dir, signal) {
  for (const file of (await readdir(dir)).sort()) {
    signal.throwIfAborted()
    const dot = file.indexOf('.')
    const id = file.slice(0, dot)
    if (!idPattern.test(id)) continue
    const suffix = file.slice(dot)
    const expiry = expiresAt(id)
    if (Date.now() > expiry + 300_000 && (/^\.(?:claimed|result|ready)$/.test(suffix) || /^\.[0-9a-f-]{36}\.tmp$/.test(suffix))) {
      await rm(join(dir, file), { force: true })
      continue
    }
    if (suffix !== '.ready') continue
    const claimed = entry(dir, id, '.claimed')
    try {
      await rename(entry(dir, id, '.ready'), claimed)
    } catch (error) {
      if (error.code === 'ENOENT') continue // Cancelled or taken by another window.
      throw error
    }
    try {
      if (Date.now() >= expiry) throw new Error('交接请求已过期')
      const info = await lstat(claimed)
      if (!info.isFile() || info.size > 6 * promptLimit + 32_768) throw new Error('交接文件无效')
      const draft = await validateDraft(JSON.parse(await readFile(claimed, 'utf8')))
      await truncate(claimed, 0) // Only the claim marker is needed while the UI prepares the draft.
      signal.throwIfAborted()
      return { id, expiresAt: expiry, ...draft }
    } catch (error) {
      await finish(dir, id, { ok: false, error: error.message })
    }
  }
}
