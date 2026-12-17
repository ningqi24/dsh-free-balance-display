#!/usr/bin/env node
/**
 * Generate the DSH plugin-market index (format 1) for this plugin.
 *
 * The DSH built-in market reads whatever format-1 JSON URLs the user adds on
 * the Plugins → Discover tab. This script produces that document from the
 * local package.json and git state.
 *
 * Usage: node scripts/make-index.mjs [--out plugins.json] [--repo <url>]
 */
import { execFileSync } from 'node:child_process'
import { readFile, writeFile } from 'node:fs/promises'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..')

function commitId() {
  return execFileSync('git', ['rev-parse', 'HEAD'], { cwd: ROOT, encoding: 'utf8' }).trim()
}

function publishTimestamp() {
  const iso = execFileSync('git', ['log', '-1', '--format=%cI'], { cwd: ROOT, encoding: 'utf8' }).trim()
  return Math.floor(Date.parse(iso) / 1000)
}

async function localized() {
  const read = async name => {
    try { return JSON.parse(await readFile(join(ROOT, 'locale', `${name}.json`), 'utf8')) } catch { return undefined }
  }
  const en = await read('en')
  const zh = await read('zh')
  const pick = key => {
    const value = {}
    if (en?.meta?.[key]) value.en = en.meta[key]
    if (zh?.meta?.[key]) value.zh = zh.meta[key]
    return Object.keys(value).length > 0 ? value : undefined
  }
  return { title: pick('title'), description: pick('description') }
}

function args(argv) {
  const out = {}
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i]
    if (!arg.startsWith('--')) continue
    const key = arg.slice(2)
    const next = argv[i + 1]
    if (next !== undefined && !next.startsWith('--')) { out[key] = next; i += 1 } else out[key] = true
  }
  return out
}

async function main() {
  const flags = args(process.argv.slice(2))
  const manifest = JSON.parse(await readFile(join(ROOT, 'package.json'), 'utf8'))
  const { title, description } = await localized()
  const repository = typeof flags.repo === 'string' ? flags.repo : 'https://github.com/ningqi24/dsh-free-balance-display'
  const document = {
    format: 1,
    title: { en: 'Channel balance', zh: '渠道余额' },
    plugins: [
      {
        name: manifest.name,
        ...(title === undefined ? {} : { title }),
        ...(description === undefined ? {} : { description }),
        homepage: manifest.homepage ?? repository,
        repository: { type: 'git', url: repository },
        versions: [
          {
            version: manifest.version,
            publishTimestamp: publishTimestamp(),
            source: { type: 'git', url: repository, commit: commitId() },
            ...(manifest.engines?.dsh === undefined ? {} : { engines: { dsh: manifest.engines.dsh } }),
          },
        ],
      },
    ],
  }
  const out = typeof flags.out === 'string' ? resolve(ROOT, flags.out) : join(ROOT, 'plugins.json')
  await writeFile(out, `${JSON.stringify(document, null, 2)}\n`, 'utf8')
  console.log(`wrote ${out}`)
  console.log(`  ${manifest.name}@${manifest.version} -> ${commitId()}`)
}

await main()
