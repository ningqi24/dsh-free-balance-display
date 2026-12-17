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

// 3. A minimal locale map is present for both languages.
{
  const zh = JSON.parse(await readFile(new URL('../locale/zh.json', import.meta.url), 'utf8'))
  const en = JSON.parse(await readFile(new URL('../locale/en.json', import.meta.url), 'utf8'))
  assert.equal(typeof zh.meta.title, 'string')
  assert.equal(typeof en.meta.title, 'string')
}

console.log('ok')
