// DSH loads browser entries as module factories. All services come from the active client.
window.__ModuleLoader__.load({
  id: 'dsh-handoff',
  factory() {
    const inject = ['workspaces', 'sessions', 'uiWorkspace', 'conversation', 'layout']
    const sleep = ms => new Promise(resolve => setTimeout(resolve, ms))

    async function post(name, signal, body) {
      const url = new URL('api/dsh-handoff/' + name, document.baseURI)
      const send = globalThis.__DSH_TRANSPORT__?.fetch ?? globalThis.fetch.bind(globalThis)
      const response = await send(url.href, {
        method: 'POST', signal, cache: 'no-store',
        ...(body ? { headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) } : {}),
      })
      if (!response.ok) throw new Error('DSH handoff HTTP ' + response.status)
      return response.status === 204 ? undefined : response.json()
    }

    async function openDraft(ctx, job, lifetime) {
      let workspaceId
      let sessionId
      try {
        if (Date.now() >= job.expiresAt) throw new Error('交接请求已过期')
        const signal = AbortSignal.any([
          lifetime, ctx.layout.beginNavigation(), AbortSignal.timeout(Math.max(0, job.expiresAt - Date.now())),
        ])
        const workspace = await ctx.workspaces.create({ path: job.cwd })
        workspaceId = workspace.workspaceId
        signal.throwIfAborted()
        // Without a reuse candidate DSH always creates a fresh Session, even in the same Workspace.
        sessionId = await ctx.sessions.create({ workspaceId })
        signal.throwIfAborted()
        await ctx.sessions.using(sessionId, { source: 'workspaceOperation', signal }, reference => {
          signal.throwIfAborted()
          // A blank prompt only opens the fresh Session: its composer is already empty.
          if (job.prompt.trim()) {
            const result = ctx.conversation.input.requestDraftInitialization(reference.binding, {
              prompt: job.prompt, whenDraftExists: 'keep',
            })
            if (result !== 'applied') throw new Error('输入框未接受草稿（' + result + '）')
          }
          ctx.uiWorkspace.openSession(sessionId)
        })
        return { ok: true, workspaceId, sessionId }
      } catch (error) {
        const createdId = sessionId ?? error?.rpcError?.details?.sessionId
        return { ok: false, error: error?.message || String(error), workspaceId, sessionId: createdId }
      }
    }

    async function receive(ctx, signal) {
      while (!signal.aborted) {
        try {
          if (ctx.workspaces.list.getSnapshot().phase !== 'ready' || ctx.sessions.list.getSnapshot().phase !== 'ready') {
            await sleep(300)
            continue
          }
          const job = await post('next', signal)
          if (!job) continue
          const result = await openDraft(ctx, job, signal)
          // If an acknowledgement is lost, retry only the receipt. Never repeat session creation.
          while (!signal.aborted && Date.now() < job.expiresAt + 5_000) {
            try {
              await post('finish', signal, { id: job.id, result })
              break
            } catch {
              if (!signal.aborted) await sleep(600)
            }
          }
        } catch {
          if (!signal.aborted) await sleep(1_000)
        }
      }
    }

    function apply(ctx) {
      // Only the primary desktop surface may consume a handoff. A web tab on the same Host must leave it queued.
      if (location.protocol !== 'dsh-app:' || location.hostname !== 'app' || window.top !== window) return
      ctx.effect(() => {
        const controller = new AbortController()
        void receive(ctx, controller.signal)
        return () => controller.abort()
      })
    }

    return { inject, apply }
  },
})
