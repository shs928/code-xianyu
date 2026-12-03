import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { createServer } from 'node:http'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { test } from 'node:test'
import jsQR from 'jsqr'
import sharp from 'sharp'
import { createApp } from '../server/app.js'
import { DAY, digest, openStore } from '../server/store.js'

const password = 'test-only-merchant-password'
const target = 'https://example.com/shop?campaign=store01'
const fixtureLogo = await sharp({
  create: { width: 48, height: 38, channels: 3, background: '#e37c4d' },
}).png().toBuffer()

async function serve(t, handler) {
  const server = createServer(handler)
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve))
  t.after(() => new Promise((resolve) => server.close(resolve)))
  return 'http://127.0.0.1:' + server.address().port
}

async function fixture(t, settings = {}) {
  const { app, close } = createApp({ dbPath: ':memory:', merchantPassword: password, ...settings })
  const origin = await serve(t, app)
  t.after(close)
  return (path, data, session, requestOrigin = origin) => fetch(origin + '/api' + path, {
    method: data === undefined ? 'GET' : 'POST',
    headers: { ...(data !== undefined && { 'Content-Type': 'application/json', Origin: requestOrigin }),
      ...(session && { Cookie: session }) },
    body: data === undefined ? undefined : JSON.stringify(data),
  })
}

async function json(response, status = 200) {
  const data = await response.json()
  assert.equal(response.status, status, JSON.stringify(data))
  return data
}

async function login(api) {
  const response = await api('/merchant/login', { password })
  await json(response)
  return response.headers.get('set-cookie').split(';')[0]
}

async function issue(api, merchant, quota = 2, count = 1) {
  return (await json(await api('/merchant/licenses', { count, quota, days: 30, note: '闲鱼订单 001' }, merchant), 201)).codes
}

async function redeem(api, code) {
  const response = await api('/client/redeem', { code })
  const data = await json(response)
  assert.equal(data.license.status, 'active')
  return { cookie: response.headers.get('set-cookie').split(';')[0], license: data.license }
}

async function decodePng(image) {
  const { data, info } = await sharp(image).ensureAlpha().raw().toBuffer({ resolveWithObject: true })
  return jsQR(new Uint8ClampedArray(data.buffer, data.byteOffset, data.length), info.width, info.height)?.data
}

test('商家发码、客户端兑换、成功扣次、同请求重试与停用', async (t) => {
  const api = await fixture(t)
  assert.equal((await api('/merchant/licenses')).status, 401)
  assert.equal((await api('/merchant/login', { password }, null, 'https://example.com')).status, 403)
  const merchant = await login(api)
  const [code, spare] = await issue(api, merchant, 2, 2)
  assert.match(code, /^BC-(?:[A-F0-9]{6}-){3}[A-F0-9]{6}$/)
  assert.notEqual(code, spare)
  let inventory = await json(await api('/merchant/licenses?status=ready&q=001', undefined, merchant))
  assert.equal(inventory.total, 2)
  assert.equal(inventory.records.find((record) => record.code === code).lastUsedAt, null)
  const byFullCode = await json(await api('/merchant/licenses?q=' + encodeURIComponent(code), undefined, merchant))
  assert.deepEqual(byFullCode.records.map((record) => record.code), [code])
  const { cookie } = await redeem(api, code)
  assert.equal((await api('/merchant/licenses', undefined, cookie)).status, 401)
  assert.ok(!JSON.stringify(await json(await api('/client', undefined, cookie))).includes(code))
  const request = { requestId: randomUUID(), mode: 'qr', url: target, logo: fixtureLogo.toString('base64') }
  assert.equal((await api('/client/generate', { ...request, logo: 'YWJj' }, cookie)).status, 400)
  assert.equal((await json(await api('/client', undefined, cookie))).license.remaining, 2)
  const first = await api('/client/generate', request, cookie)
  assert.equal(first.status, 200)
  assert.equal(first.headers.get('x-remaining-quota'), '1')
  const png = Buffer.from(await first.arrayBuffer())
  assert.equal(await decodePng(png), target)
  const retry = await api('/client/generate', request, cookie)
  assert.equal(retry.headers.get('x-remaining-quota'), '1')
  assert.deepEqual(Buffer.from(await retry.arrayBuffer()), png)
  assert.equal((await api('/client/generate', { ...request, url: 'https://example.org/' }, cookie)).status, 409)

  inventory = await json(await api('/merchant/licenses?status=active', undefined, merchant))
  assert.equal(inventory.total, 1)
  assert.equal(inventory.records[0].used, 1)
  assert.equal(inventory.records[0].code, code)
  assert.ok(Number.isSafeInteger(inventory.records[0].lastUsedAt))
  assert.equal(inventory.stats.used, 1)
  await json(await api('/merchant/licenses/' + inventory.records[0].id + '/revoke', {}, merchant))
  assert.equal((await api('/client/generate', { ...request, requestId: randomUUID() }, cookie)).status, 403)
  assert.equal((await json(await api('/client', undefined, cookie))).license.status, 'revoked')
  assert.equal((await api('/client/redeem', { code })).status, 403)
  await json(await api('/merchant/logout', {}, merchant))
  assert.equal((await api('/merchant/licenses', undefined, merchant)).status, 401)
})

test('同一授权码在多个浏览器共享额度，并发只能扣掉最后一次', async (t) => {
  const api = await fixture(t)
  const [code] = await issue(api, await login(api), 1)
  const first = await redeem(api, code)
  const second = await redeem(api, code)
  const clients = [first, second]
  const requests = clients.map(() => ({ requestId: randomUUID(), mode: 'qr', url: target }))
  const responses = await Promise.all(clients.map(({ cookie }, index) => api('/client/generate', requests[index], cookie)))
  assert.deepEqual(responses.map((response) => response.status).sort(), [200, 403])
  const winner = responses.findIndex((response) => response.ok)
  const retry = await api('/client/generate', requests[winner], clients[winner].cookie)
  assert.equal(retry.status, 200)
  assert.equal(retry.headers.get('x-remaining-quota'), '0')
  assert.equal((await json(await api('/client', undefined, second.cookie))).license.status, 'depleted')
})

test('上游适配器透传网址和 Logo，拒绝上游结果时不扣次', async (t) => {
  let requests = 0
  const upstream = await serve(t, async (req, res) => {
    const chunks = []
    for await (const chunk of req) chunks.push(chunk)
    const body = Buffer.concat(chunks).toString('latin1')
    assert.equal(req.url, '/api/generate')
    assert.match(body, /name="url"/)
    assert.ok(body.includes(target))
    assert.match(body, /name="logo"; filename="logo.png"/)
    requests++
    if (requests === 1) {
      res.writeHead(422, { 'Content-Type': 'application/json' })
      res.end(JSON.stringify({ error: { code: 'CAPACITY_EXCEEDED' } }))
    } else if (requests === 2) {
      res.writeHead(200, { 'Content-Type': 'image/png' })
      res.end(fixtureLogo)
    } else {
      res.writeHead(200, {
        'Content-Type': 'image/png', 'X-Code-Type': 'WX_CODE', 'X-Verification': 'native-roundtrip',
        'X-Payload-Base64': Buffer.from(target).toString('base64'),
      })
      res.end(fixtureLogo)
    }
  })
  const api = await fixture(t, { wxcodeOrigin: upstream })
  const [code] = await issue(api, await login(api), 1)
  const { cookie } = await redeem(api, code)
  const request = { requestId: randomUUID(), mode: 'wxcode', url: target, logo: fixtureLogo.toString('base64') }
  await json(await api('/client/generate', request, cookie), 422)
  await json(await api('/client/generate', request, cookie), 503)
  assert.equal((await json(await api('/client', undefined, cookie))).license.remaining, 1)
  const response = await api('/client/generate', request, cookie)
  assert.equal(response.status, 200)
  assert.equal(response.headers.get('x-remaining-quota'), '0')
  assert.equal((await sharp(Buffer.from(await response.arrayBuffer())).metadata()).format, 'png')
})

test('葵花码解码成功扣一次，失败和重试保留额度', async (t) => {
  let calls = 0
  const upstream = await serve(t, async (req, res) => {
    const chunks = []
    for await (const chunk of req) chunks.push(chunk)
    assert.equal(req.url, '/api/decode')
    assert.match(Buffer.concat(chunks).toString('latin1'), /name="image"/)
    calls++
    res.setHeader('Content-Type', 'application/json')
    if (calls === 1) {
      res.statusCode = 422
      res.end(JSON.stringify({ error: { code: 'NO_WX_CODE' } }))
    } else {
      res.end(JSON.stringify({ text: target, encoding: 'utf-8' }))
    }
  })
  const api = await fixture(t, { wxcodeOrigin: upstream, wxcodeDecode: true })
  const [code] = await issue(api, await login(api), 1)
  const { cookie } = await redeem(api, code)
  const request = { requestId: randomUUID(), image: fixtureLogo.toString('base64') }

  assert.equal((await json(await api('/client', undefined, cookie))).modes.wxdecode, true)
  await json(await api('/client/decode', request), 401)
  await json(await api('/client/decode', request, cookie), 422)
  assert.equal((await json(await api('/client', undefined, cookie))).license.remaining, 1)
  const expected = { text: target, encoding: 'utf-8', remaining: 0 }
  assert.deepEqual(await json(await api('/client/decode', request, cookie)), expected)
  assert.deepEqual(await json(await api('/client/decode', request, cookie)), expected)
  await json(await api('/client/decode', { ...request, image: 'YWJj' }, cookie), 409)
  assert.equal(calls, 2)
})

test('已过期的码无法兑换，停用不覆盖已有使用记录', (t) => {
  const originalMillis = 1_800_000_000_000
  const now = t.mock.method(Date, 'now', () => originalMillis)
  const store = openStore(':memory:')
  t.after(() => store.close())
  const [code] = store.issue({ count: 1, quota: 2, days: 1, note: '' })
  const raw = code.slice(3).replaceAll('-', '')
  store.redeem(raw, '')
  const item = store.list({ query: '', status: 'active' }).records[0]
  store.charge(item.id, randomUUID(), 'hash', 'qr', fixtureLogo)
  now.mock.mockImplementation(() => originalMillis + DAY)
  assert.throws(() => store.redeem(raw, ''), { status: 403 })
  assert.equal(store.list({ query: '', status: 'expired' }).total, 1)
  store.revoke(item.id)
  const records = store.list({ query: '', status: 'revoked' }).records
  assert.equal(records[0].used, 1)
  assert.equal(records[0].lastUsedAt, originalMillis)
})

test('迁移旧库并显示完整记录，已校验的旧码可补录', () => {
  const dir = mkdtempSync(join(tmpdir(), 'blessing-store-test-'))
  const path = join(dir, 'legacy.sqlite')
  const legacy = new DatabaseSync(path)
  const raw = 'ABC123ABC456ABC789ABC000'
  const createdAt = Date.now() - DAY
  try {
    legacy.exec('CREATE TABLE licenses (id INTEGER PRIMARY KEY, code_hash TEXT UNIQUE NOT NULL, suffix TEXT NOT NULL, note TEXT NOT NULL,' +
      'quota INTEGER NOT NULL, used INTEGER NOT NULL DEFAULT 0, created_at INTEGER NOT NULL,' +
      'expires_at INTEGER, activated_at INTEGER, revoked_at INTEGER) STRICT')
    legacy.prepare('INSERT INTO licenses (code_hash, suffix, note, quota, used, created_at) VALUES (?, ?, ?, ?, ?, ?)')
      .run(digest(raw), 'ABC000', '旧订单', 4, 2, createdAt)
  } finally {
    legacy.close()
  }
  const store = openStore(path)
  try {
    const old = store.list({ query: 'ABC000', status: 'all' }).records[0]
    assert.equal(old.code, null)
    assert.equal(old.used, 2)
    assert.equal(old.createdAt, createdAt)
    store.redeem(raw, '')
    assert.equal(store.list({ query: 'BC-ABC123', status: 'all' }).records[0].code, 'BC-ABC123-ABC456-ABC789-ABC000')
    store.issue({ count: 22, quota: 3, note: '', days: 30 })
    assert.equal(store.list({ query: '', status: 'all' }).records.length, 23)
  } finally {
    store.close()
    rmSync(dir, { recursive: true, force: true })
  }
})

test('官方小程序码仅在取得图片后扣次，微信拒绝页面时保留额度', async (t) => {
  const originalFetch = globalThis.fetch
  const requests = []
  t.mock.method(globalThis, 'fetch', async (url, options) => {
    const endpoint = new URL(url)
    if (endpoint.hostname !== 'api.weixin.qq.com') return originalFetch(url, options)
    requests.push(endpoint.pathname)
    const body = JSON.parse(options.body)
    if (endpoint.pathname === '/cgi-bin/stable_token') {
      assert.equal(body.appid, 'wx-test-id')
      return Response.json({ access_token: 'test-token', expires_in: 7200 })
    }
    assert.equal(endpoint.searchParams.get('access_token'), 'test-token')
    assert.equal(body.check_path, true)
    assert.equal(body.env_version, 'release')
    return body.page === 'pages/valid/index'
      ? new Response(fixtureLogo, { headers: { 'Content-Type': 'image/png' } })
      : Response.json({ errcode: 41030 })
  })
  const api = await fixture(t, { wechatId: 'wx-test-id', wechatSecret: 'fixture-secret' })
  const [code] = await issue(api, await login(api), 1)
  const { cookie } = await redeem(api, code)
  const request = { requestId: randomUUID(), mode: 'wechat', page: 'pages/invalid/index', scene: 'shop=1' }
  await json(await api('/client/generate', request, cookie), 422)
  assert.equal((await json(await api('/client', undefined, cookie))).license.remaining, 1)
  const generated = await api('/client/generate', { ...request, page: 'pages/valid/index' }, cookie)
  assert.equal(generated.status, 200)
  assert.equal(generated.headers.get('x-remaining-quota'), '0')
  assert.deepEqual(requests, ['/cgi-bin/stable_token', '/wxa/getwxacodeunlimit', '/wxa/getwxacodeunlimit'])
})
