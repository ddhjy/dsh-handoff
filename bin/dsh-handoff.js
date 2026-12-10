#!/usr/bin/env node
import { execFile } from 'node:child_process'
import { resolve } from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'
import { parseArgs, promisify } from 'node:util'
import { cancelPending, enqueue, expiresAt, mailbox, newId, promptLimit, receipt, validateDraft } from '../mailbox.js'

const usage = `用法
  dsh-handoff [--cwd 目录] --prompt '提示词'
  dsh-handoff [--cwd 目录] < 提示词.txt

默认使用调用方的工作目录。--no-open 可交给已打开的桌面端，不切换应用。
提示词为空（--prompt ''）时只打开新会话，输入框留空。
成功后输出工作区和会话 ID 的 JSON，失败时退出码为 1。`

async function readPrompt() {
  if (process.stdin.isTTY) throw new Error(usage)
  const chunks = []
  let bytes = 0
  for await (const chunk of process.stdin) {
    bytes += chunk.length
    if (bytes > promptLimit) throw new Error('提示词超过 256 KiB')
    chunks.push(chunk)
  }
  return new TextDecoder('utf-8', { fatal: true }).decode(Buffer.concat(chunks))
}

async function main() {
  const { values } = parseArgs({ options: {
    cwd: { type: 'string' }, prompt: { type: 'string' },
    'no-open': { type: 'boolean' }, help: { type: 'boolean', short: 'h' },
  } })
  if (values.help) { console.log(usage); return }
  const draft = await validateDraft({
    cwd: resolve(values.cwd ?? process.cwd()),
    prompt: values.prompt ?? await readPrompt(),
  })
  const dir = await mailbox()
  if (!values['no-open']) {
    await promisify(execFile)('/usr/bin/open', ['-b', 'com.deepseek.dsh', 'dsh://open'])
  }
  const id = newId()
  const controller = new AbortController()
  const stop = () => controller.abort()
  process.once('SIGINT', stop)
  process.once('SIGTERM', stop)
  try {
    await enqueue(dir, id, draft)
    while (!controller.signal.aborted && Date.now() < expiresAt(id)) {
      const result = await receipt(dir, id)
      if (result) return report(id, result)
      try {
        await delay(150, undefined, { signal: controller.signal })
      } catch (error) {
        if (!controller.signal.aborted) throw error
      }
    }
    if (await cancelPending(dir, id)) {
      if (controller.signal.aborted) throw new Error('已撤回交接请求。')
      throw new Error('DSH 尚未领取交接，已撤回。请确认桌面端已打开并已启用 dsh-handoff。')
    }
    const last = await receipt(dir, id)
    if (last) return report(id, last)
    return report(id, { ok: false, error: 'DSH 已领取交接，但未返回结果。请先查看桌面端草稿，避免重复创建会话。' })
  } finally {
    process.off('SIGINT', stop)
    process.off('SIGTERM', stop)
    await cancelPending(dir, id)
  }
}

function report(id, result) {
  const output = JSON.stringify({ requestId: id, ...result })
  if (!result.ok) throw new Error(output)
  console.log(output)
}

try {
  await main()
} catch (error) {
  console.error(error.message)
  process.exitCode = 1
}
