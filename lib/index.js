// dsh-free-balance-display: show Our Free Model channel balances and the official
// DeepSeek account / API key balance in the dsh-go native UI.
// Host half: ask the running OFM channel-pack RPC for credits.balances, query the
// DeepSeek account service or the official /user/balance endpoint, then emit a
// composer action capsule (next to the app's 插件 capsule) and a panel view. Zero dependencies beyond Node built-ins.

export const name = 'dsh-free-balance-display'

const CHANNEL_PACK_PATH = '/api/channel-pack'
const CHANNEL_PACK_METHOD = 'channel-pack'
const DEEPSEEK_BALANCE_URL = 'https://api.deepseek.com/user/balance'
const CHANNELS = [
  { id: 'codearts', zh: 'CodeArts', en: 'CodeArts', unit: 'credits' },
  { id: 'buddy', zh: 'WorkBuddy 国内', en: 'WorkBuddy CN', unit: 'credits' },
  { id: 'workbuddy', zh: 'WorkBuddy 国际', en: 'WorkBuddy Intl', unit: 'credits' },
  { id: 'lobsterai', zh: 'LobsterAI', en: 'LobsterAI', unit: 'credits' },
  { id: 'qoder', zh: 'Qoder', en: 'Qoder', unit: 'credits' },
  { id: 'qodercn', zh: 'Qoder 中国', en: 'Qoder CN', unit: 'credits' },
  { id: 'trae', zh: 'TRAE', en: 'TRAE', unit: 'credits' },
  { id: 'cline', zh: 'Cline', en: 'Cline', unit: 'dollars' },
  { id: 'loomy', zh: 'Loomy', en: 'Loomy', unit: 'credits' },
  { id: 'raccoon', zh: 'Raccoon', en: 'Raccoon', unit: 'credits' },
  { id: 'minimax', zh: 'MiniMax Code', en: 'MiniMax Code', unit: 'credits' },
  { id: 'zcode', zh: 'ZCode', en: 'ZCode', unit: 'tokens' },
  { id: 'gemini', zh: 'Gemini', en: 'Gemini', unit: 'quota' },
]
const CHANNEL_IDS = CHANNELS.map(c => c.id)
const CLAIMABLE = new Set(['codearts', 'buddy', 'workbuddy', 'lobsterai', 'qoder', 'qodercn', 'trae', 'loomy', 'minimax', 'zcode'])
const CACHE_MS = 120_000
const PER_CHANNEL_TIMEOUT_MS = 20_000
const CLAIM_EACH_TIMEOUT_MS = 20_000
const CLAIM_BUDGET_MS = 50_000

function rpcId() {
  return 'ofm-balance-' + Date.now().toString(36) + '-' + Math.random().toString(36).slice(2, 8)
}

function makeRpc(readConnection) {
  return async function call(method, payload, signal) {
    const connection = readConnection()
    if (connection === null || connection === undefined) throw new Error('connection unavailable')
    const handler = typeof connection.createSharedFetchHandler === 'function'
      ? connection.createSharedFetchHandler('/api') : undefined
    if (handler === undefined || typeof handler.fetch !== 'function') throw new Error('connection fetch handler unavailable')
    const peer = connection.browserPeer ?? connection.operator
    if (peer === undefined || peer === null) throw new Error('connection owner peer unavailable')
    const envelope = {
      type: 'client-request',
      rpcId: rpcId(),
      method: CHANNEL_PACK_METHOD,
      payload: { method, payload },
    }
    const request = new Request('http://127.0.0.1' + CHANNEL_PACK_PATH, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(envelope),
      signal,
    })
    const response = await handler.fetch(request, peer)
    if (!response.ok) throw new Error('channel-pack refused (HTTP ' + response.status + ')')
    let body
    try { body = JSON.parse(await response.text()) } catch { throw new Error('channel-pack answered non-JSON') }
    const result = body && body.result !== undefined ? body.result : body
    if (result && result.ok === false) throw new Error((result.error && (result.error.message || result.error.code)) || 'channel-pack refused')
    if (!result || result.ok !== true) throw new Error('channel-pack answered an unexpected envelope')
    return result.value
  }
}

function balanceTotal(balance) {
  if (typeof balance === 'number' && Number.isFinite(balance)) return balance
  if (balance && typeof balance === 'object' && Number.isFinite(balance.total)) return balance.total
  return null
}

function kilo(value) {
  const n = Math.round(Number(value) || 0)
  if (n >= 1_000_000) return (n / 1_000_000).toFixed(n >= 10_000_000 ? 0 : 1) + 'M'
  if (n >= 1000) return (n / 1000).toFixed(n >= 10_000 ? 0 : 1) + 'K'
  return String(n)
}

function moneySymbol(currency) {
  return currency === 'USD' ? '$' : '¥'
}

function fmtMoney(currency, amount) {
  const n = Number(amount)
  if (!Number.isFinite(n)) return ''
  return moneySymbol(currency) + n.toFixed(2)
}

function unitLabel(unit, en) {
  if (unit === 'tokens') return en ? 'tokens' : 'Token'
  if (unit === 'dollars') return 'USD'
  if (unit === 'quota') return en ? 'quota' : '配额'
  return en ? 'credits' : '积分'
}

function formatBalance(balance, unit, en) {
  if (unit === 'quota') {
    const packages = balance && Array.isArray(balance.packages) ? balance.packages : []
    if (packages.length > 0) return packages.map(p => (p.name || '') + ' ' + p.remaining + '%').join(' · ')
  }
  const total = balanceTotal(balance)
  if (total === null) return ''
  if (unit === 'dollars') return '$' + Number(total).toFixed(2)
  return kilo(total)
}

// ---- official DeepSeek account (platform sign-in) ----

async function fetchDeepSeekAccount(readService, en) {
  const account = readService('deepseekAccount')
  if (account === undefined || account === null || typeof account.getBalance !== 'function') {
    return { id: 'deepseek-account', kind: 'money', name: en ? 'DeepSeek account' : 'DeepSeek 账号', value: null, display: '', subtitle: en ? 'Account service unavailable' : '账号服务不可用', tone: 'muted', error: true }
  }
  try {
    const client = {
      version: '0.3.0-rc.2',
      locale: en ? 'en-US' : 'zh-CN',
      timezoneOffsetSeconds: -new Date().getTimezoneOffset() * 60,
    }
    const result = await account.getBalance(client)
    if (result === null || result === undefined) {
      return { id: 'deepseek-account', kind: 'money', name: en ? 'DeepSeek account' : 'DeepSeek 账号', value: null, display: '', subtitle: en ? 'Not signed in' : '未登录', tone: 'muted', error: false }
    }
    if (result.status !== 'ready') {
      return { id: 'deepseek-account', kind: 'money', name: en ? 'DeepSeek account' : 'DeepSeek 账号', value: null, display: '', subtitle: en ? 'Balance query failed' : '余额查询失败', tone: 'warn', error: false }
    }
    const normal = Array.isArray(result.value) ? result.value : []
    const bonus = Array.isArray(result.bonusWallets) ? result.bonusWallets : []
    const normalParts = normal.filter(w => Number(w.balance) > 0 || normal.length === 1).map(w => fmtMoney(w.currency, w.balance))
    const bonusParts = bonus.filter(w => Number(w.balance) > 0).map(w => fmtMoney(w.currency, w.balance))
    let totalValue = 0
    for (const w of normal) totalValue += Number(w.balance) || 0
    for (const w of bonus) totalValue += Number(w.balance) || 0
    const display = normalParts.join(' + ') || '¥0.00'
    const subtitleParts = []
    if (bonusParts.length > 0) subtitleParts.push((en ? 'Bonus ' : '赠送 ') + bonusParts.join(' + '))
    return {
      id: 'deepseek-account', kind: 'money', name: en ? 'DeepSeek account' : 'DeepSeek 账号',
      value: totalValue, display,
      subtitle: subtitleParts.join(' · '),
      tone: totalValue > 0 ? 'good' : 'bad', error: false,
    }
  } catch (error) {
    return { id: 'deepseek-account', kind: 'money', name: en ? 'DeepSeek account' : 'DeepSeek 账号', value: null, display: '', subtitle: error instanceof Error ? error.message : String(error), tone: 'warn', error: true }
  }
}

// ---- official DeepSeek API key (/user/balance) ----

async function resolveApiKeyHeaders(readService) {
  const auth = readService('deepseekAuth')
  if (auth !== undefined && auth !== null && typeof auth.candidates === 'function') {
    try {
      const [candidate] = auth.candidates({
        consumer: 'dsh-free-balance-display',
        accepts: ['api-key'],
        billing: 'api-key',
        destination: { url: DEEPSEEK_BALANCE_URL },
      })
      if (candidate && !('unresolved' in candidate) && typeof candidate.resolve === 'function') {
        const authorization = await candidate.resolve(AbortSignal.timeout(PER_CHANNEL_TIMEOUT_MS))
        if (authorization && authorization.headers) return { headers: authorization.headers }
      }
    } catch { /* fall through to direct credential */ }
  }
  const credentials = readService('credentials')
  if (credentials !== undefined && credentials !== null && typeof credentials.resolve === 'function') {
    try {
      const hit = await credentials.resolve('DEEPSEEK_API_KEY')
      const key = hit && typeof hit.value === 'string' ? hit.value.trim() : ''
      if (key) return { headers: { authorization: 'Bearer ' + key } }
    } catch { /* ignore */ }
  }
  return undefined
}

async function fetchDeepSeekApiKey(readService, en) {
  const name = en ? 'DeepSeek API' : 'DeepSeek API'
  try {
    const resolved = await resolveApiKeyHeaders(readService)
    if (resolved === undefined) {
      return { id: 'deepseek-api', kind: 'money', name, value: null, display: '', subtitle: en ? 'No API key' : '未配置 API Key', tone: 'muted', error: false }
    }
    const response = await fetch(DEEPSEEK_BALANCE_URL, {
      method: 'GET',
      headers: { accept: 'application/json', ...resolved.headers },
      signal: AbortSignal.timeout(PER_CHANNEL_TIMEOUT_MS),
    })
    if (!response.ok) {
      const message = response.status === 401 ? (en ? 'API key rejected' : 'API Key 无效') : 'HTTP ' + response.status
      return { id: 'deepseek-api', kind: 'money', name, value: null, display: '', subtitle: message, tone: 'warn', error: false }
    }
    const body = await response.json()
    const infos = Array.isArray(body && body.balance_infos) ? body.balance_infos : []
    if (infos.length === 0) {
      return { id: 'deepseek-api', kind: 'money', name, value: null, display: '', subtitle: en ? 'No balance data' : '未返回余额数据', tone: 'muted', error: false }
    }
    let totalValue = 0
    for (const info of infos) totalValue += Number(info.total_balance) || 0
    const display = infos.map(info => fmtMoney(info.currency, info.total_balance)).join(' + ')
    const subtitleParts = []
    for (const info of infos) {
      const granted = Number(info.granted_balance) || 0
      if (granted > 0) subtitleParts.push((en ? 'Granted ' : '赠送 ') + fmtMoney(info.currency, info.granted_balance))
    }
    if (body.is_available === false) subtitleParts.unshift(en ? 'Insufficient balance' : '余额不足')
    return {
      id: 'deepseek-api', kind: 'money', name,
      value: totalValue, display,
      subtitle: subtitleParts.join(' · '),
      tone: totalValue > 0 ? 'good' : 'bad', error: false,
    }
  } catch (error) {
    return { id: 'deepseek-api', kind: 'money', name, value: null, display: '', subtitle: error instanceof Error ? error.message : String(error), tone: 'warn', error: true }
  }
}

// ---- Our Free Model channels ----

async function fetchOfmChannels(rpc, en) {
  const statuses = await rpc('provider.status', { providers: CHANNEL_IDS }, AbortSignal.timeout(PER_CHANNEL_TIMEOUT_MS))
  const statusMap = (statuses && statuses.statuses) || {}
  const loggedIn = CHANNEL_IDS.filter(id => {
    const total = statusMap[id] && statusMap[id].accounts && statusMap[id].accounts.total
    return typeof total === 'number' && total > 0
  })
  const rows = await Promise.all(loggedIn.map(async id => {
    const channel = CHANNELS.find(c => c.id === id)
    const name = en ? channel.en : channel.zh
    try {
      const value = await rpc('credits.balances', { provider: id }, AbortSignal.timeout(PER_CHANNEL_TIMEOUT_MS))
      const accounts = Array.isArray(value && value.accounts) ? value.accounts : []
      let sum = 0
      let known = 0
      let failed = 0
      let firstError = ''
      for (const account of accounts) {
        const total = balanceTotal(account && account.balance)
        if (total !== null) { sum += total; known++ }
        else { failed++; if (!firstError && account && account.error) firstError = String(account.error) }
      }
      const quotaPackages = accounts.flatMap(a => (a && a.balance && Array.isArray(a.balance.packages)) ? a.balance.packages : [])
      const raw = accounts.length > 0 ? accounts[0].balance : null
      const unit = unitLabel(channel.unit, en)
      let display = ''
      let subtitleParts = []
      if (channel.unit === 'quota' && quotaPackages.length > 0) {
        display = quotaPackages.map(p => (p.name || '') + ' ' + p.remaining + '%').join(' · ')
      } else if (known > 0) {
        display = formatBalance(raw, channel.unit, en) + ' ' + unit
      }
      if (accounts.length > 0) subtitleParts.push(en ? accounts.length + ' account(s)' : accounts.length + ' 个账号')
      if (failed > 0 && firstError) subtitleParts.push(firstError)
      const ok = known > 0 || (channel.unit === 'quota' && quotaPackages.length > 0)
      return {
        id, kind: 'ofm', name,
        value: ok ? sum : null,
        display: ok ? display : '',
        subtitle: ok ? subtitleParts.join(' · ') : (firstError || (en ? 'unavailable' : '查询失败')),
        tone: ok ? (sum <= 0 && !(channel.unit === 'quota' && quotaPackages.some(p => Number(p.remaining) > 0)) ? 'bad' : 'good') : 'muted',
        error: !ok,
      }
    } catch (error) {
      return { id, kind: 'ofm', name, value: null, display: '', subtitle: error instanceof Error ? error.message : String(error), tone: 'muted', error: true }
    }
  }))
  return rows
}

async function fetchCheckinState(rpc) {
  try {
    const value = await rpc('usage.autoCheckin', {}, AbortSignal.timeout(PER_CHANNEL_TIMEOUT_MS))
    const state = value && value.autoCheckin ? value.autoCheckin : value
    if (!state || typeof state !== 'object') return null
    return {
      enabled: state.enabled !== false,
      lastDate: typeof state.lastDate === 'string' ? state.lastDate : '',
      ranToday: state.ranToday === true,
      lastResult: typeof state.lastResult === 'string' ? state.lastResult : '',
      lastAt: Number(state.lastAt) || 0,
      channels: Array.isArray(state.channels) ? state.channels : [],
    }
  } catch {
    return null
  }
}

function checkinText(snapshot, en) {
  const c = snapshot && snapshot.checkin
  if (!c) return en ? 'Auto check-in: unavailable' : '自动签到：状态不可用'
  let line = (en ? 'Auto check-in: ' : '自动签到：') + (c.enabled ? (en ? 'on' : '已开启') : (en ? 'off' : '已关闭'))
  if (c.ranToday && c.lastResult) line += ' · ' + (en ? 'today ' : '今日：') + c.lastResult
  else if (c.lastDate) line += ' · ' + (en ? 'last ' : '上次：') + c.lastDate + (c.lastResult ? ' ' + c.lastResult : '')
  return line
}

function claimOutcomeText(outcomes, en) {
  let claimed = 0, credit = 0, token = 0, already = 0, failed = 0, inactive = 0
  for (const outcome of outcomes) {
    if (!outcome.ok) { failed += 1; continue }
    const s = outcome.summary
    if (!s) continue
    claimed += Number(s.claimed) || 0
    already += Number(s.alreadyClaimed) || 0
    failed += Number(s.failed) || 0
    inactive += Number(s.inactive) || 0
    const bu = s.totalByUnit || {}
    credit += Number(bu.credit) || 0
    token += Number(bu.token) || 0
  }
  const parts = []
  if (claimed > 0) {
    let gain = ''
    if (credit > 0) gain += '+' + credit + (en ? ' credits' : ' 积分')
    if (token > 0) gain += (gain ? ' ' : '') + '+' + token + ' Token'
    parts.push(en ? claimed + ' checked in' + (gain ? ' (' + gain + ')' : '') : claimed + ' 个账号成功' + (gain ? '（' + gain + '）' : ''))
  }
  if (already > 0) parts.push(en ? already + ' already checked in' : already + ' 个今日已签')
  if (inactive > 0) parts.push(en ? inactive + ' no activity' : inactive + ' 个未开启')
  if (failed > 0) parts.push(en ? failed + ' failed' : failed + ' 个失败')
  if (parts.length === 0) return en ? 'Nothing to claim today' : '今天没有可领取的积分'
  return parts.join(en ? ' · ' : '，')
}

function lastClaimLine(lastClaim, en) {
  if (!lastClaim) return ''
  const at = new Date(lastClaim.at).toLocaleTimeString('zh-CN', { hour: '2-digit', minute: '2-digit' })
  return (en ? 'Last check-in ' : '上次签到 ') + at + ' · ' + lastClaim.text
}

function shortToast(text) {
  const chars = [...text]
  return chars.length > 40 ? chars.slice(0, 40).join('') : text
}

// ---- QwenWork (千问办公) account quota ----

const QWEN_SITES = [
  { id: 'cn', recordKey: 'llm-qwenwork/cn', name: '千问办公', enName: 'QwenWork', gateway: 'https://gateway.qwenwork.cn' },
  { id: 'intl', recordKey: 'llm-qwenwork/intl', name: '千问办公 国际', enName: 'QwenWork Global', gateway: 'https://gateway.qwenwork.ai' },
]
const QWEN_APP_VERSION = '2.9.2'
const QWEN_APP_BUILD = '26122405'

function finiteNumber(value) {
  return typeof value === 'number' && Number.isFinite(value) ? value : null
}

function qwenNumber(value) {
  const n = finiteNumber(value)
  if (n === null) return ''
  return Number.isInteger(n) ? String(n) : n.toFixed(2)
}

function qwenEndpoint(credential, site) {
  if (typeof credential.gatewayOrigin === 'string' && credential.gatewayOrigin.trim() !== '') {
    return credential.gatewayOrigin.trim().replace(/\/+$/, '')
  }
  try {
    const claims = JSON.parse(Buffer.from(String(credential.token).split('.')[1], 'base64url').toString('utf8'))
    const iss = claims && typeof claims.iss === 'string' ? claims.iss : ''
    if (iss) {
      const parsed = new URL(iss)
      if (parsed.protocol === 'https:') return parsed.origin
    }
  } catch { /* fall through */ }
  return site.gateway
}

async function readQwenCredential(readService, site) {
  const svc = readService('credentials')
  if (!svc || typeof svc.readRecord !== 'function') return null
  let record
  try { record = await svc.readRecord(site.recordKey) } catch { return null }
  if (!record || record.kind !== 'grant' || record.payload === undefined || record.payload === null) return null
  let vault = record.payload
  if (typeof vault === 'string') { try { vault = JSON.parse(vault) } catch { return null } }
  if (!vault || typeof vault !== 'object') return null
  const accounts = Array.isArray(vault.accounts) ? vault.accounts : []
  if (accounts.length === 0) return null
  const account = accounts.find(a => a && a.id === vault.activeAccountId) || accounts[0]
  const credential = account && account.credential
  if (!credential || typeof credential.token !== 'string' || credential.token === '') return null
  return credential
}

function parseQwenWallets(body) {
  const data = body && typeof body === 'object' && body.data && typeof body.data === 'object' ? body.data : (body || {})
  const bucket = key => {
    const b = data[key]
    if (!b || typeof b !== 'object') return null
    return finiteNumber(b.total_balance) ?? finiteNumber(b.totalBalance)
  }
  return { daily: bucket('daily_credits'), monthly: bucket('monthly_credits'), longterm: bucket('longterm_credits') }
}

async function fetchQwenSite(readService, site, en) {
  const credential = await readQwenCredential(readService, site)
  if (!credential) return null
  const name = en ? site.enName : site.name
  const endpoint = qwenEndpoint(credential, site)
  const headers = {
    Accept: 'application/json',
    'User-Agent': 'qwenwork/' + QWEN_APP_VERSION,
    'X-QwenWork-Version': QWEN_APP_VERSION,
    'X-QwenWork-Release-Version': QWEN_APP_VERSION + '-' + QWEN_APP_BUILD,
    'X-QwenWork-Build': QWEN_APP_BUILD,
    'X-QwenWork-Platform': process.platform,
    'X-QwenWork-Arch': process.arch,
    'X-QwenWork-Channel': 'stable',
    'X-QwenWork-App-Mode': 'general',
    Authorization: 'Bearer ' + credential.token,
  }
  try {
    const base = endpoint + '/api/v1/adapter/user'
    const signal = AbortSignal.timeout(PER_CHANNEL_TIMEOUT_MS)
    const [contextResponse, walletsResponse] = await Promise.all([
      fetch(base + '/account-context?include=user,plan,quota,page,data_sharing', { headers, signal }),
      fetch(base + '/wallets', { headers, signal }),
    ])
    if (contextResponse.status === 401 || contextResponse.status === 403) {
      return { id: 'qwen-' + site.id, kind: 'qwen', name, value: null, display: '', subtitle: en ? 'Sign in expired' : '登录已过期', tone: 'warn', error: true }
    }
    if (!contextResponse.ok) throw new Error('HTTP ' + contextResponse.status)
    const contextBody = await contextResponse.json()
    const wallets = walletsResponse.ok ? parseQwenWallets(await walletsResponse.json()) : { daily: null, monthly: null, longterm: null }
    const data = contextBody && typeof contextBody === 'object' && contextBody.data && typeof contextBody.data === 'object' ? contextBody.data : (contextBody || {})
    const plan = data.plan && typeof data.plan === 'object' ? data.plan : {}
    const quota = data.quota && typeof data.quota === 'object' ? data.quota : {}
    let remaining = finiteNumber(quota.remaining)
    const total = finiteNumber(quota.total)
    const walletSum = [wallets.daily, wallets.monthly, wallets.longterm].reduce((sum, value) => sum + (value ?? 0), 0)
    if (remaining === null && (wallets.daily !== null || wallets.monthly !== null || wallets.longterm !== null)) remaining = walletSum
    let usedPercentage = finiteNumber(quota.used_percentage) ?? finiteNumber(quota.usedPercentage)
    const used = finiteNumber(quota.used)
    if (usedPercentage === null && total !== null && total > 0 && used !== null) usedPercentage = Number((used / total * 100).toFixed(2))
    const exceeded = quota.exceeded === true
    const nextResetAt = typeof quota.next_reset_at === 'string' ? quota.next_reset_at : (typeof quota.nextResetAt === 'string' ? quota.nextResetAt : null)
    let display = '—'
    if (remaining !== null && total !== null) display = qwenNumber(remaining) + ' / ' + qwenNumber(total)
    else if (remaining !== null) display = qwenNumber(remaining)
    const subtitleParts = []
    if (typeof plan.name === 'string' && plan.name) subtitleParts.push(plan.name)
    if (exceeded) subtitleParts.push(en ? 'exceeded' : '已超额')
    else if (usedPercentage !== null) subtitleParts.push(en ? usedPercentage + '% used' : '已用 ' + usedPercentage + '%')
    const walletParts = []
    if (wallets.daily !== null && wallets.daily > 0) walletParts.push((en ? 'daily ' : '日 ') + qwenNumber(wallets.daily))
    if (wallets.monthly !== null && wallets.monthly > 0) walletParts.push((en ? 'monthly ' : '月 ') + qwenNumber(wallets.monthly))
    if (wallets.longterm !== null && wallets.longterm > 0) walletParts.push((en ? 'longterm ' : '长期 ') + qwenNumber(wallets.longterm))
    if (walletParts.length > 0) subtitleParts.push((en ? 'wallet ' : '钱包 ') + walletParts.join(' · '))
    if (nextResetAt) {
      const date = new Date(nextResetAt)
      if (!Number.isNaN(date.getTime())) subtitleParts.push((en ? 'resets ' : '重置于 ') + date.toLocaleDateString())
    }
    const readable = remaining !== null
    return {
      id: 'qwen-' + site.id,
      kind: 'qwen',
      name,
      value: remaining,
      display: readable ? display : '—',
      subtitle: subtitleParts.join(' · '),
      tone: !readable ? 'muted' : (exceeded || (remaining !== null && remaining <= 0) ? 'bad' : 'good'),
      error: !readable,
    }
  } catch (error) {
    return { id: 'qwen-' + site.id, kind: 'qwen', name, value: null, display: '', subtitle: error instanceof Error ? error.message : String(error), tone: 'muted', error: true }
  }
}

async function fetchQwenQuota(readService, en) {
  const results = await Promise.allSettled(QWEN_SITES.map(site => fetchQwenSite(readService, site, en)))
  const rows = []
  for (const result of results) if (result.status === 'fulfilled' && result.value) rows.push(result.value)
  return rows
}

async function fetchAll(rpc, readService, en) {
  const results = await Promise.allSettled([
    fetchDeepSeekAccount(readService, en),
    fetchDeepSeekApiKey(readService, en),
    fetchOfmChannels(rpc, en),
    fetchQwenQuota(readService, en),
    fetchCheckinState(rpc),
  ])
  const rows = []
  const failed = []
  for (let i = 0; i < results.length; i++) {
    if (i === 4) continue // daily check-in state is handled separately below
    const r = results[i]
    if (r.status === 'fulfilled') {
      if (Array.isArray(r.value)) {
        for (const row of r.value) if (row && typeof row === 'object') rows.push(row)
      } else if (r.value && typeof r.value === 'object') {
        rows.push(r.value)
      }
    } else {
      const msg = r.reason instanceof Error ? r.reason.message : String(r.reason)
      if (i === 2) {
        rows.push({ id: 'ofm-error', kind: 'ofm', name: 'Our Free Model', value: null, display: '', subtitle: en ? 'Channel query failed: ' + msg : '渠道查询失败：' + msg, tone: 'warn', error: true })
      } else {
        failed.push(msg)
      }
    }
  }
  const checkin = results[4] && results[4].status === 'fulfilled' ? results[4].value : null
  return { at: Date.now(), rows, checkin }
}

function rowReadable(row) {
  if (!row || typeof row !== 'object') return false
  return !row.error && row.value !== null && row.value !== undefined
}

function buildData(snapshot, en, loading, error, claimText) {
  if (loading && !snapshot) return { summary: en ? 'Loading balances…' : '正在查询余额…', items: [], checkin: '', claim: '' }
  if (error && !snapshot) return { summary: (en ? 'Query failed: ' : '查询失败：') + error, items: [], checkin: '', claim: '' }
  if (!snapshot) return { summary: en ? 'No balance data yet' : '暂无余额数据', items: [], checkin: '', claim: '' }
  const rows = Array.isArray(snapshot.rows) ? snapshot.rows.filter(row => row && typeof row === 'object') : []
  const items = rows.map(row => ({
    title: row.name,
    subtitle: rowReadable(row) ? (row.subtitle || '') : (row.subtitle || (en ? 'unavailable' : '查询失败')),
    trailing: rowReadable(row) ? row.display : '—',
    tone: rowReadable(row) ? row.tone : 'muted',
  }))
  const readable = rows.filter(rowReadable).length
  const summary = (en
    ? readable + '/' + rows.length + ' channels readable'
    : readable + '/' + rows.length + ' 个渠道可读')
    + ' · ' + new Date(snapshot.at).toLocaleTimeString('zh-CN', { hour: '2-digit', minute: '2-digit' })
  return {
    summary, items,
    checkin: checkinText(snapshot, en),
    claim: claimText || '',
  }
}


export function apply(ctx) {
  ctx.inject(['dshGo'], (ctx) => {
    if (!ctx.dshGo || typeof ctx.dshGo.panel !== 'function') return
    const readService = (name) => {
      try {
        const viaGet = typeof ctx.get === 'function' ? ctx.get(name) : undefined
        if (viaGet !== undefined && viaGet !== null) return viaGet
      } catch { /* fall through */ }
      try { return ctx[name] } catch { return undefined }
    }
    const readConnection = () => readService('connection')
    const rpc = makeRpc(readConnection)
    let snapshot = null
    let snapshotLocale = ''
    let lastAt = 0
    let inflight = null
    let lastError = ''
    let claimTask = null
    let lastClaim = null
    const panelPushers = new Set()
    const pushAll = () => { for (const fn of panelPushers) { try { fn() } catch { /* ignore */ } } }

    async function runClaimAll(en) {
      const targets = (snapshot ? snapshot.rows.filter(row => row && typeof row === 'object' && row.kind === 'ofm' && !row.error) : [])
        .map(row => row.id)
        .filter(id => CLAIMABLE.has(id))
      const outcomes = []
      const deadline = Date.now() + CLAIM_BUDGET_MS
      for (const provider of targets) {
        const left = deadline - Date.now()
        if (left <= 0) { outcomes.push({ provider, ok: false, message: en ? 'timed out' : '超时' }); continue }
        try {
          const value = await rpc('credits.claimAll', { provider }, AbortSignal.timeout(Math.min(CLAIM_EACH_TIMEOUT_MS, left)))
          outcomes.push({ provider, ok: true, summary: value && value.summary ? value.summary : value })
        } catch (error) {
          outcomes.push({ provider, ok: false, message: error instanceof Error ? error.message : String(error) })
        }
      }
      return outcomes
    }

    function startClaim(en) {
      if (claimTask) return claimTask
      claimTask = (async () => {
        let outcomes = []
        try {
          outcomes = await runClaimAll(en)
        } catch (error) {
          outcomes = [{ provider: '', ok: false, message: error instanceof Error ? error.message : String(error) }]
        }
        lastClaim = { at: Date.now(), text: claimOutcomeText(outcomes, en) }
        claimTask = null
        try { await refresh(true, en) } catch { /* keep last snapshot */ }
        pushAll()
        return lastClaim
      })()
      return claimTask
    }

    function claimLine(en) {
      if (claimTask) return en ? 'Checking in…' : '正在签到…'
      return lastClaimLine(lastClaim, en)
    }

    function refresh(force, en) {
      const now = Date.now()
      if (!force && snapshot && snapshotLocale === en && now - lastAt < CACHE_MS) return Promise.resolve(snapshot)
      if (inflight) return inflight
      inflight = fetchAll(rpc, readService, en).then(value => {
        snapshot = value
        snapshotLocale = en
        lastAt = Date.now()
        lastError = ''
        return snapshot
      }).catch(error => {
        lastError = error instanceof Error ? error.message : String(error)
        throw error
      }).finally(() => { inflight = null })
      return inflight
    }

    const isEn = (locale) => String(locale || '').toLowerCase().startsWith('en')

    const panelData = (scope, emit, caps) => {
      const en = isEn(caps.locale)
      let stopped = false
      const push = () => {
        if (stopped) return
        emit(buildData(snapshot, en, inflight !== null && !snapshot, lastError, claimLine(en)))
      }
      panelPushers.add(push)
      push()
      const load = () => {
        refresh(false, en).then(() => push(), () => push())
      }
      load()
      const timer = setInterval(() => {
        if (Date.now() - lastAt >= CACHE_MS) load()
        else push()
      }, 60_000)
      return () => { stopped = true; panelPushers.delete(push); clearInterval(timer) }
    }

    ctx.dshGo.panel('balances', {
      view: (scope, caps) => {
        const en = isEn(caps.locale)
        return {
          type: 'stack',
          title: en ? 'Channel balance' : '渠道余额',
          children: [
            { type: 'text', text: { $: 'data.summary' }, tone: 'muted' },
            { type: 'text', text: { $: 'data.checkin' }, tone: 'muted' },
            { type: 'list', items: { $: 'data.items' } },
            { type: 'text', text: { $: 'data.claim' }, tone: 'muted' },
            { type: 'actions', items: [
              { label: en ? 'Check in' : '签到领积分', action: 'claim', icon: 'check', style: 'primary' },
              { label: en ? 'Refresh' : '刷新', action: 'refresh', icon: 'refresh', style: 'plain' },
            ] },
          ],
        }
      },
      data: panelData,
      actions: {
        refresh: (scope, event, caps) => {
          const en = isEn((event && event.locale) || (caps && caps.locale))
          return {
            pending: { label: en ? 'Refreshing' : '正在刷新', timeoutMs: 60_000 },
            result: async () => {
              try { await refresh(true, en) } catch { /* keep last snapshot */ }
              return { type: 'patch', id: 'balances', data: buildData(snapshot, en, false, lastError, claimLine(en)) }
            },
          }
        },
        claim: (scope, event, caps) => {
          const en = isEn((event && event.locale) || (caps && caps.locale))
          return {
            pending: { label: en ? 'Checking in' : '正在签到', timeoutMs: 60_000 },
            result: async () => {
              const done = await startClaim(en)
              const text = done && done.text ? done.text : (en ? 'Check-in finished' : '签到完成')
              return [
                { type: 'patch', id: 'balances', data: buildData(snapshot, en, false, lastError, claimLine(en)) },
                { toast: shortToast(text) },
              ]
            },
          }
        },
      },
    })

  })
}
