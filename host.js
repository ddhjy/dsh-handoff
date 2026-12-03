import { execFile } from 'node:child_process'
import { EventEmitter, once } from 'node:events'
import { watch } from 'node:fs'
import { dirname } from 'node:path'
import { fileURLToPath } from 'node:url'
import { promisify } from 'node:util'
import { finish, mailbox, take } from './mailbox.js'

export const inject = ['connection']

export async function apply(ctx) {
  const dir = await mailbox()
  if (process.platform === 'darwin') {
    const native = fileURLToPath(new URL('./macos/DSH Handoff.app/Contents/MacOS/DSHHandoff', import.meta.url))
    try {
      await promisify(execFile)(native, ['--register', dirname(dir)], { timeout: 10_000 })
    } catch (error) {
      ctx.logger.warn('dsh-handoff: macOS DeepLink 注册失败：' + error.message)
    }
  }
  const events = new EventEmitter()
  const lifetime = new AbortController()
  ctx.effect(() => {
    const watcher = watch(dir, (_event, name) => {
      if (!name || name.endsWith('.ready')) events.emit('ready')
    })
    // The bounded wait also discovers requests if the filesystem drops a notification.
    watcher.on('error', () => events.emit('ready'))
    return () => { lifetime.abort(); watcher.close() }
  })

  const route = (name, handle) => ctx.connection.fetch.register({
    path: '/api/dsh-handoff/' + name,
    methods: ['POST'],
    requestBody: 'buffered',
    fetch: handle,
  })

  route('next', async request => {
    const signal = AbortSignal.any([lifetime.signal, request.signal])
    const listening = new AbortController()
    const until = AbortSignal.any([signal, listening.signal, AbortSignal.timeout(20_000)])
    // Subscribe before scanning so that publication between scan and wait also wakes us.
    const changed = once(events, 'ready', { signal: until }).catch(() => {})
    try {
      let job = await take(dir, signal)
      if (!job && !signal.aborted) {
        await changed
        job = await take(dir, signal)
      }
      return job ? Response.json(job, { headers: { 'cache-control': 'no-store' } }) : new Response(null, { status: 204 })
    } finally {
      listening.abort()
    }
  })

  route('finish', async request => {
    const { id, result } = await request.json()
    if (!result || typeof result.ok !== 'boolean' ||
        (result.ok && (typeof result.workspaceId !== 'string' || typeof result.sessionId !== 'string')) ||
        (!result.ok && typeof result.error !== 'string')) {
      return new Response('Invalid receipt', { status: 400 })
    }
    await finish(dir, id, result)
    return new Response(null, { status: 204 })
  })
}
