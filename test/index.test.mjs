import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { apply, name } from '../lib/index.js'

const manifest = JSON.parse(await readFile(new URL('../package.json', import.meta.url), 'utf8'))

// 1. Manifest names the package consistently and declares the dshGo native UI.
assert.equal(name, 'dsh-free-balance-display')
assert.equal(manifest.name, 'dsh-free-balance-display')
assert.equal(manifest.dshGo.v, 1)
assert.equal(manifest.dshGo.contributes['composer.actions'][0].id, 'balance')
assert.equal(manifest.dshGo.contributes.panels[0].id, 'balances')

// 2. apply registers one panel with a view, data and actions once a dshGo service exists.
{
  const panels = new Map()
  const services = new Map([['dshGo', {
    panel(id, def) { panels.set(id, def); return () => {} },
  }]])
  const ctx = {
    get: n => services.get(n),
    inject(deps, fn) { if (deps.every(d => services.has(d))) fn({ get: n => services.get(n), dshGo: services.get('dshGo') }) },
    effect() {},
    on() {},
  }
  apply(ctx)
  assert.equal(panels.size, 1)
  const def = panels.get('balances')
  assert.equal(typeof def.view, 'function')
  assert.equal(typeof def.data, 'function')
  assert.equal(typeof def.actions.refresh, 'function')
  assert.equal(typeof def.actions.claim, 'function')
  const view = def.view({}, { locale: 'zh-CN' })
  assert.equal(view.type, 'stack')
  assert.ok(Array.isArray(view.children))
}

// 2b. Standalone: with only dshGo (no OFM / DeepSeek / credentials services) the
// panel actions must degrade gracefully instead of throwing while building rows.
{
  const panels = new Map()
  const services = new Map([['dshGo', { panel(id, def) { panels.set(id, def); return () => {} } }]])
  const ctx = {
    get: n => services.get(n),
    inject(deps, fn) { if (deps.every(d => services.has(d))) fn({ get: n => services.get(n), dshGo: services.get('dshGo') }) },
    effect() {},
    on() {},
  }
  apply(ctx)
  const def = panels.get('balances')
  let emitted = []
  const stop = def.data({}, d => emitted.push(d), { locale: 'zh-CN' })
  const refresh = await def.actions.refresh({}, { locale: 'zh-CN' }, { locale: 'zh-CN' }).result()
  assert.equal(refresh[0] ? refresh[0].type : refresh.type, 'patch')
  const patchData = refresh[0] ? refresh[0].data : refresh.data
  assert.ok(Array.isArray(patchData.items))
  for (const item of patchData.items) assert.equal(typeof item.title, 'string')
  const claim = await def.actions.claim({}, { locale: 'zh-CN' }, { locale: 'zh-CN' }).result()
  assert.ok(Array.isArray(claim))
  stop()
}

// 2c. QwenWork quota: read the stored credential and render the quota row from the
// account-context + wallets endpoints (fetch is stubbed, no network).
{
  const panels = new Map()
  const grant = {
    kind: 'grant',
    payload: {
      activeAccountId: 'acc-1',
      accounts: [{ id: 'acc-1', credential: { token: 'header.' + Buffer.from(JSON.stringify({ iss: 'https://gateway.qwenwork.cn' })).toString('base64url') + '.sig' } }],
    },
  }
  const credentials = {
    async readRecord(key) { return key === 'llm-qwenwork/cn' ? grant : undefined },
  }
  const services = new Map([
    ['dshGo', { panel(id, def) { panels.set(id, def); return () => {} } }],
    ['credentials', credentials],
  ])
  const ctx = {
    get: n => services.get(n),
    inject(deps, fn) { if (deps.every(d => services.has(d))) fn({ get: n => services.get(n), dshGo: services.get('dshGo') }) },
    effect() {},
    on() {},
  }
  const realFetch = globalThis.fetch
  globalThis.fetch = async (url) => {
    const text = String(url)
    if (text.includes('/account-context')) {
      return new Response(JSON.stringify({ data: { plan: { name: '个人免费版', is_personal_version: true }, quota: { total: 100, used: 40, remaining: 60, used_percentage: 40 } } }), { status: 200, headers: { 'content-type': 'application/json' } })
    }
    if (text.includes('/wallets')) {
      return new Response(JSON.stringify({ data: { daily_credits: { total_balance: 5 }, monthly_credits: { total_balance: 0 }, longterm_credits: { total_balance: 0 } } }), { status: 200, headers: { 'content-type': 'application/json' } })
    }
    throw new Error('unexpected fetch ' + text)
  }
  try {
    apply(ctx)
    const def = panels.get('balances')
    const refresh = await def.actions.refresh({}, { locale: 'zh-CN' }, { locale: 'zh-CN' }).result()
    const patchData = refresh[0] ? refresh[0].data : refresh.data
    const row = patchData.items.find(item => item.title === '千问办公')
    assert.ok(row, 'qwen row present')
    assert.equal(row.trailing, '60 / 100')
    assert.match(row.subtitle, /个人免费版/)
  } finally {
    globalThis.fetch = realFetch
  }
}

// 3. A minimal locale map is present for both languages.
{
  const zh = JSON.parse(await readFile(new URL('../locale/zh.json', import.meta.url), 'utf8'))
  const en = JSON.parse(await readFile(new URL('../locale/en.json', import.meta.url), 'utf8'))
  assert.equal(typeof zh.meta.title, 'string')
  assert.equal(typeof en.meta.title, 'string')
}

console.log('ok')
