import { timingSafeEqual } from 'node:crypto'
import express from 'express'
import { AppError, assertUsable, DAY, digest, openStore, publicLicense } from './store.js'
import { createProviders, normalizeCodeInput, normalizeDecodeInput } from './providers.js'

const CLIENT = 'bc_client'
const MERCHANT = 'bc_merchant'
const REQUEST_ID = /^[a-zA-Z0-9_-]{20,80}$/
const CODE = /^(?:BC-?)?([A-F0-9]{6})-?([A-F0-9]{6})-?([A-F0-9]{6})-?([A-F0-9]{6})$/
const AUTH_WINDOW = 15 * 60_000

function cookie(req, name) {
  const part = req.headers.cookie?.split(';').map((value) => value.trim()).find((value) => value.startsWith(name + '='))
  return part?.slice(name.length + 1) ?? ''
}

function equal(a, b) {
  return timingSafeEqual(Buffer.from(digest(a), 'hex'), Buffer.from(digest(b), 'hex'))
}

function number(value, label, min, max) {
  if (!Number.isSafeInteger(value) || value < min || value > max) {
    throw new AppError(400, label + '须为 ' + min + '–' + max + ' 的整数。')
  }
  return value
}

export function createApp(settings) {
  const { dbPath, merchantPassword = '', dev = false } = settings
  const origin = settings.origin ? new URL(settings.origin).origin : ''
  const app = express()
  const store = openStore(dbPath)
  const providers = createProviders(settings)
  const attempts = new Map()
  let generating = 0
  const cookieOptions = { httpOnly: true, sameSite: 'lax', secure: origin.startsWith('https:'), path: '/' }

  app.disable('x-powered-by')
  if (settings.trustLoopbackProxy) app.set('trust proxy', 'loopback')
  app.use((req, res, next) => {
    res.set('X-Content-Type-Options', 'nosniff')
    res.set('Referrer-Policy', 'strict-origin-when-cross-origin')
    res.set('X-Frame-Options', 'DENY')
    if (!dev) {
      res.set('Content-Security-Policy',
        "default-src 'self'; img-src 'self' blob: data:; style-src 'self'; font-src 'self'; " +
        "object-src 'none'; base-uri 'self'; form-action 'self'; frame-ancestors 'none'")
    }
    next()
  })

  const api = express.Router()
  api.use((req, res, next) => {
    res.set('Cache-Control', 'no-store')
    if (!['GET', 'HEAD'].includes(req.method)) {
      const from = req.get('Origin')
      const expected = origin || (req.protocol + '://' + req.get('Host'))
      if ((from && from !== expected) || req.get('Sec-Fetch-Site') === 'cross-site') {
        return next(new AppError(403, '请求来源无效。'))
      }
      if (!req.is('application/json')) return next(new AppError(415, '请求需要 JSON。'))
    }
    next()
  })
  api.use(express.json({ limit: '3mb' }))

  function throttle(req, scope, max) {
    const key = scope + ':' + req.ip
    const now = Date.now()
    let attempt = attempts.get(key)
    if (!attempt || attempt.until <= now) {
      attempt = { count: 0, until: now + AUTH_WINDOW }
      attempts.set(key, attempt)
    }
    if (++attempt.count > max) throw new AppError(429, '操作过于频繁，请稍后重试。')
    return key
  }

  function clientLicense(req) {
    const session = store.getSession(cookie(req, CLIENT), 'client')
    return session ? store.licenseById(session.license_id) : null
  }

  function merchantSession(req) {
    if (!merchantPassword) return null
    const token = cookie(req, MERCHANT)
    const session = store.getSession(token, 'merchant')
    return session?.auth_tag && equal(session.auth_tag, digest(token + '\0' + merchantPassword)) ? session : null
  }

  function requireMerchant(req, res, next) {
    if (!merchantSession(req)) throw new AppError(401, '请先登录商家端。')
    next()
  }

  api.get('/client', (req, res) => {
    const license = clientLicense(req)
    res.json({ license: license ? publicLicense(license) : null, modes: providers.modes })
  })
  api.post('/client/redeem', (req, res) => {
    const key = throttle(req, 'redeem', 24)
    const value = req.body?.code
    const parsed = typeof value === 'string' && value.length < 80 ? CODE.exec(value.trim().toUpperCase()) : null
    if (!parsed) throw new AppError(400, '请填写商家提供的完整授权码。')
    const { token, ttl, license } = store.redeem(parsed.slice(1).join(''), cookie(req, CLIENT))
    attempts.delete(key)
    res.cookie(CLIENT, token, { ...cookieOptions, maxAge: ttl }).json({ license })
  })
  api.post('/client/logout', (req, res) => {
    store.deleteSession(cookie(req, CLIENT), 'client')
    res.clearCookie(CLIENT, cookieOptions).json({ ok: true })
  })
  async function paidOperation(req, normalize, run) {
    const license = clientLicense(req)
    assertUsable(license, { allowUsed: true })
    const requestId = req.body?.requestId
    if (typeof requestId !== 'string' || !REQUEST_ID.test(requestId)) throw new AppError(400, '处理请求无效。')
    const input = normalize(req.body)
    const inputHash = digest(JSON.stringify(input))
    let result = store.replay(license.id, requestId, inputHash)
    let status = publicLicense(license)
    if (!result) {
      assertUsable(license)
      if (generating >= 4) throw new AppError(503, '码图服务正忙，请稍后重试。')
      generating++
      try {
        const output = await run(input)
        const charged = store.charge(license.id, requestId, inputHash, input.mode, output)
        result = charged.result
        status = charged.license
      } finally {
        generating--
      }
    }
    return { result, remaining: status.remaining }
  }

  api.post('/client/generate', async (req, res) => {
    const { result, remaining } = await paidOperation(req, normalizeCodeInput, providers.generate)
    res.set({
      'Content-Disposition': 'attachment; filename="blessing-code.png"',
      'X-Remaining-Quota': String(remaining),
    }).type('png').send(result)
  })
  api.post('/client/decode', async (req, res) => {
    const { result, remaining } = await paidOperation(req, normalizeDecodeInput, providers.decode)
    res.json({ ...JSON.parse(result.toString('utf8')), remaining })
  })

  api.get('/merchant/session', (req, res) => {
    res.json({ signedIn: Boolean(merchantSession(req)), configured: Boolean(merchantPassword) })
  })
  api.post('/merchant/login', (req, res) => {
    if (!merchantPassword) throw new AppError(503, '商家入口尚未配置。')
    const key = throttle(req, 'merchant', 8)
    const password = req.body?.password
    if (typeof password !== 'string' || password.length > 512 || !equal(password, merchantPassword)) {
      throw new AppError(401, '商家口令不正确。')
    }
    attempts.delete(key)
    store.deleteSession(cookie(req, MERCHANT), 'merchant')
    const ttl = DAY / 2
    const token = store.newSession('merchant', null, Date.now() + ttl, merchantPassword)
    res.cookie(MERCHANT, token, { ...cookieOptions, maxAge: ttl }).json({ signedIn: true })
  })
  api.post('/merchant/logout', (req, res) => {
    store.deleteSession(cookie(req, MERCHANT), 'merchant')
    res.clearCookie(MERCHANT, cookieOptions).json({ signedIn: false })
  })
  api.get('/merchant/licenses', requireMerchant, (req, res) => {
    const query = typeof req.query.q === 'string' ? req.query.q.trim().slice(0, 80) : ''
    const status = typeof req.query.status === 'string' ? req.query.status : 'all'
    res.json(store.list({ query, status }))
  })
  api.post('/merchant/licenses', requireMerchant, (req, res) => {
    const values = req.body ?? {}
    const count = number(values.count, '发码数量', 1, 50)
    const quota = number(values.quota, '每码次数', 1, 10000)
    const days = number(values.days, '有效天数', 0, 3650)
    const note = typeof values.note === 'string' ? values.note.trim() : ''
    if (note.length > 80) throw new AppError(400, '订单备注不能超过 80 字。')
    res.status(201).json({ codes: store.issue({ count, quota, days, note }) })
  })
  api.post('/merchant/licenses/:id/revoke', requireMerchant, (req, res) => {
    const id = number(Number(req.params.id), '授权码编号', 1, Number.MAX_SAFE_INTEGER)
    store.revoke(id)
    res.json({ ok: true })
  })

  api.use((req, res) => res.status(404).json({ error: '找不到接口。' }))
  api.use((error, req, res, next) => {
    if (res.headersSent) return next(error)
    if (error instanceof AppError) return res.status(error.status).json({ error: error.message })
    if (error.type === 'entity.too.large') return res.status(413).json({ error: '提交内容过大。' })
    if (error.type === 'entity.parse.failed') return res.status(400).json({ error: '提交内容格式无效。' })
    console.error('API request failed:', error.name, error.code ?? '')
    res.status(500).json({ error: '服务发生错误，请稍后重试。' })
  })
  app.use('/api', api)

  function cleanup() {
    const now = Date.now()
    for (const [key, entry] of attempts) {
      if (entry.until <= now) attempts.delete(key)
    }
    store.cleanup()
  }

  cleanup()
  const timer = setInterval(cleanup, AUTH_WINDOW).unref()
  return { app, close: () => { clearInterval(timer); store.close() } }
}
