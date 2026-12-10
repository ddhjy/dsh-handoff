import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { mkdtemp, readFile, readdir, rm, stat } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import { cancelPending, deadlineMs, enqueue, finish, newId, receipt, take, validateDraft } from '../mailbox.js'

async function fixture(t) {
  const dir = await mkdtemp(join(tmpdir(), 'dsh-handoff-test-'))
  t.after(() => rm(dir, { recursive: true, force: true }))
  const draft = await validateDraft({ cwd: dir, prompt: '第一行\n\n第二行 👋\n' })
  return { dir, draft, id: newId(), signal: new AbortController().signal }
}

test('multiple consumers claim a request once, successful acknowledgement can be retried', async t => {
  const { dir, draft, id, signal } = await fixture(t)
  await enqueue(dir, id, draft)
  assert.equal((await stat(join(dir, id + '.ready'))).mode & 0o777, 0o600)
  const claimed = (await Promise.all([take(dir, signal), take(dir, signal)])).filter(Boolean)
  assert.equal(claimed.length, 1)
  assert.equal(claimed[0].id, id)
  assert.equal(claimed[0].prompt, draft.prompt)
  assert.equal(await readFile(join(dir, id + '.claimed'), 'utf8'), '')
  assert.equal(await cancelPending(dir, id), false)
  const result = { ok: true, workspaceId: 'workspace-1', sessionId: 'session-1' }
  await finish(dir, id, result)
  assert.deepEqual(await receipt(dir, id), result)
  await finish(dir, id, result)
  assert.deepEqual(await readdir(dir), [])
})

test('a cancelled or expired request never reaches the composer', async t => {
  const { dir, draft, id, signal } = await fixture(t)
  await enqueue(dir, id, draft)
  assert.equal(await cancelPending(dir, id), true)
  const expired = (Date.now() - deadlineMs - 1_000) + '-' + randomUUID()
  await enqueue(dir, expired, draft)
  assert.equal(await take(dir, signal), undefined)
  assert.deepEqual(await receipt(dir, expired), { ok: false, error: '交接请求已过期' })
  assert.deepEqual(await readdir(dir), [])
})

test('an invalid request produces an error receipt without blocking the next one', async t => {
  const { dir, draft, id, signal } = await fixture(t)
  const earlier = (Date.now() - 1_000) + '-' + randomUUID()
  await enqueue(dir, earlier, { ...draft, prompt: 1 })
  await enqueue(dir, id, draft)
  assert.equal((await take(dir, signal)).id, id)
  assert.deepEqual(await receipt(dir, earlier), { ok: false, error: '提示词必须是字符串' })
})

test('a blank prompt is delivered as written, for a session that opens with an empty composer', async t => {
  const { dir, signal } = await fixture(t)
  for (const prompt of ['', ' \n']) {
    const id = newId()
    await enqueue(dir, id, await validateDraft({ cwd: dir, prompt }))
    const job = await take(dir, signal)
    assert.equal(job.id, id)
    assert.equal(job.prompt, prompt)
    await finish(dir, id, { ok: true, workspaceId: 'workspace-1', sessionId: 'session-1' })
    assert.deepEqual(await receipt(dir, id), { ok: true, workspaceId: 'workspace-1', sessionId: 'session-1' })
  }
  assert.deepEqual(await readdir(dir), [])
})
