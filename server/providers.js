import QRCode from 'qrcode'
import jsQR from 'jsqr'
import sharp from 'sharp'
import { AppError } from './store.js'

const MAX_LOGO = 2 * 1024 * 1024
const MAX_RESPONSE = 3 * 1024 * 1024
const URL_LIMIT = 1600
const QR_COLORS = { ink: '#242b25', olive: '#35493c', navy: '#24364c' }
const unavailable = () => new AppError(503, '制码服务暂时不可用，未扣次数。')

function validImagePayload(value) {
  return typeof value === 'string' && value.length <= Math.ceil(MAX_LOGO / 3) * 4 &&
    value.length % 4 === 0 && !/[^A-Za-z0-9+/]/.test(value.replace(/={1,2}$/, ''))
}

export function normalizeDecodeInput(input) {
  if (!input?.image || !validImagePayload(input.image) ||
    Buffer.byteLength(input.image, 'base64') > MAX_LOGO) {
    throw new AppError(400, '请上传不超过 2 MB 的 PNG、JPEG 或 WebP 码图。')
  }
  return { mode: 'wxdecode', image: input.image }
}

export function normalizeCodeInput(input) {
  const { mode, logo } = input
  if (mode === 'wechat') {
    const page = typeof input.page === 'string' ? input.page.trim().replace(/^\//, '') : ''
    const scene = typeof input.scene === 'string' ? input.scene.trim() : ''
    if (!/^[a-zA-Z0-9_-]+(?:\/[a-zA-Z0-9_-]+)+$/.test(page) || page.length > 128) {
      throw new AppError(400, '请输入小程序页面路径，例如 pages/index/index。')
    }
    const validScene = /^[a-zA-Z0-9!#$&'()*+,/:;=?@._~-]{1,32}$/
    if (!validScene.test(scene)) throw new AppError(400, '场景参数需要 1–32 个英文、数字或支持的符号。')
    return { mode, page, scene }
  }
  if (mode !== 'qr' && mode !== 'wxcode') throw new AppError(400, '请选择制码类型。')
  const max = mode === 'wxcode' ? 512 : URL_LIMIT
  if (typeof input.url !== 'string' || input.url.length > max) throw new AppError(400, '请填写有效且长度合适的网址。')
  let parsed
  try {
    const value = input.url.trim()
    if (!/^https?:\/\//i.test(value) || /[\x00-\x20\x7f\\]/.test(value)) throw new Error()
    parsed = new URL(value)
    if (parsed.username || parsed.password || !parsed.hostname || parsed.href.length > max) throw new Error()
  } catch {
    throw new AppError(400, '请填写完整的 HTTP 或 HTTPS 网址。')
  }

  if (logo !== undefined && !validImagePayload(logo)) throw new AppError(400, 'Logo 格式无效或超过 2 MB。')
  if (mode === 'wxcode' && !logo) throw new AppError(400, '网址葵花码需要上传 Logo。')
  const color = input.color ?? 'ink'
  if (mode === 'qr' && (typeof color !== 'string' || !Object.hasOwn(QR_COLORS, color))) {
    throw new AppError(400, '请选择有效的二维码颜色。')
  }
  return { mode, url: parsed.href, logo: logo || '', ...(mode === 'qr' && { color }) }
}

async function prepareLogo(encoded) {
  const raw = Buffer.from(encoded, 'base64')
  if (raw.length > MAX_LOGO) throw new AppError(400, 'Logo 最大为 2 MB。')
  try {
    const pipeline = sharp(raw, { limitInputPixels: 4096 * 4096, failOn: 'warning' })
    const { format, pages, width, height } = await pipeline.metadata()
    if (!['png', 'jpeg', 'webp'].includes(format) || pages > 1 || width > 4096 || height > 4096) throw new Error()
    return await pipeline.autoOrient().resize(108, 108, {
      fit: 'contain', background: '#ffffff',
    }).flatten({ background: '#ffffff' }).png().toBuffer()
  } catch {
    throw new AppError(400, '请使用有效的静态 PNG、JPEG 或 WebP 图片，且每边不超过 4096 像素。')
  }
}

async function makeQr(input) {
  let png
  try {
    png = await QRCode.toBuffer(input.url, {
      width: 680, margin: 4, errorCorrectionLevel: input.logo ? 'H' : 'M',
      color: { dark: QR_COLORS[input.color], light: '#ffffff' },
    })
  } catch {
    throw new AppError(422, '网址太长，当前样式无法生成二维码。')
  }
  if (!input.logo) return png
  const logo = await prepareLogo(input.logo)
  const plate = await sharp(logo).extend({
    top: 8, bottom: 8, left: 8, right: 8, background: '#ffffff',
  }).png().toBuffer()
  const output = await sharp(png).composite([{ input: plate, gravity: 'centre' }]).png().toBuffer()
  const { data, info } = await sharp(output).ensureAlpha().raw().toBuffer({ resolveWithObject: true })
  const decoded = jsQR(new Uint8ClampedArray(data.buffer, data.byteOffset, data.length),
    info.width, info.height, { inversionAttempts: 'dontInvert' })
  if (decoded?.data !== input.url) throw new AppError(422, '加上 Logo 后未通过扫码校验，请缩短网址或移除 Logo。')
  return output
}

async function request(url, options, timeout = 25_000) {
  try {
    return await fetch(url, { ...options, signal: AbortSignal.timeout(timeout), redirect: 'error' })
  } catch {
    throw unavailable()
  }
}

async function limitedBody(response) {
  const chunks = []
  let length = 0
  try {
    for await (const chunk of response.body ?? []) {
      length += chunk.length
      if (length > MAX_RESPONSE) throw unavailable()
      chunks.push(chunk)
    }
    return Buffer.concat(chunks)
  } catch {
    throw unavailable()
  }
}

function parseJson(buffer) {
  try {
    return JSON.parse(buffer.toString('utf8'))
  } catch {
    return null
  }
}

async function readPng(response) {
  const type = response.headers.get('content-type') ?? ''
  if (!response.ok || !/^image\/(?:png|jpeg)(?:[;\s]|$)/i.test(type)) throw unavailable()
  const image = await limitedBody(response)
  try {
    const pipeline = sharp(image, { limitInputPixels: 2000 * 2000 })
    const { format } = await pipeline.metadata()
    if (!['png', 'jpeg'].includes(format)) throw new Error()
    return await pipeline.png().toBuffer()
  } catch {
    throw unavailable()
  }
}

export function createProviders({ wechatId, wechatSecret, wxcodeOrigin, wxcodeDecode = false }) {
  let token
  let tokenJob
  const modes = {
    qr: true, wechat: Boolean(wechatId && wechatSecret),
    wxcode: Boolean(wxcodeOrigin), wxdecode: Boolean(wxcodeOrigin && wxcodeDecode),
  }
  const wxcodeUrl = wxcodeOrigin ? new URL('/api/generate', wxcodeOrigin) : null
  if (wxcodeUrl && !['http:', 'https:'].includes(wxcodeUrl.protocol)) throw new Error('Invalid WXCODE_STUDIO_URL')

  async function getWechatToken() {
    if (token && token.expires > Date.now()) return token.value
    tokenJob ??= (async () => {
      const response = await request('https://api.weixin.qq.com/cgi-bin/stable_token', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ grant_type: 'client_credential', appid: wechatId, secret: wechatSecret }),
      })
      const result = parseJson(await limitedBody(response))
      if (!response.ok || typeof result?.access_token !== 'string' || !result.access_token ||
        !Number.isFinite(result.expires_in) || result.expires_in <= 0) throw unavailable()
      token = { value: result.access_token, expires: Date.now() + Math.max(1, result.expires_in - 120) * 1000 }
      return token.value
    })().finally(() => { tokenJob = null })
    return tokenJob
  }

  async function makeWechat({ page, scene }) {
    for (let attempt = 0; attempt < 2; attempt++) {
      const accessToken = await getWechatToken()
      const endpoint = new URL('https://api.weixin.qq.com/wxa/getwxacodeunlimit')
      endpoint.searchParams.set('access_token', accessToken)
      const response = await request(endpoint, {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ page, scene, check_path: true, env_version: 'release', width: 680 }),
      })
      if (response.ok && response.headers.get('content-type')?.startsWith('image/')) return readPng(response)
      const result = parseJson(await limitedBody(response))
      if ([40001, 40014, 42001].includes(result?.errcode) && attempt === 0) {
        if (token?.value === accessToken) token = null
        continue
      }
      if (result?.errcode === 41030) throw new AppError(422, '该页面不存在或未发布，未扣次数。')
      if (result?.errcode === 40169) throw new AppError(422, '微信拒绝了该场景参数，未扣次数。')
      throw unavailable()
    }
  }

  async function makeWxcode({ url, logo }) {
    const form = new FormData()
    form.set('url', url)
    form.set('logo', new Blob([await prepareLogo(logo)], { type: 'image/png' }), 'logo.png')
    const response = await request(wxcodeUrl, { method: 'POST', body: form }, 90_000)
    if (!response.ok) {
      const result = parseJson(await limitedBody(response))
      if (result?.error?.code === 'CAPACITY_EXCEEDED') throw new AppError(422, '网址超出葵花码的容量，请缩短网址。')
      if (result?.error?.code === 'BUSY') throw new AppError(503, '葵花码服务繁忙，请稍后重试。')
      throw unavailable()
    }
    const payload = response.headers.get('X-Payload-Base64')
    if (response.headers.get('X-Code-Type') !== 'WX_CODE' ||
      response.headers.get('X-Verification') !== 'native-roundtrip' ||
      !payload || Buffer.from(payload, 'base64').toString('utf8') !== url) throw unavailable()
    return readPng(response)
  }

  return {
    modes,
    async generate(input) {
      if (!modes[input.mode]) throw new AppError(503, '该制码服务尚未开通。')
      if (input.mode === 'qr') return makeQr(input)
      if (input.mode === 'wechat') return makeWechat(input)
      return makeWxcode(input)
    },
    async decode({ image }) {
      if (!modes.wxdecode) throw new AppError(503, '葵花码解码尚未开通。')
      const form = new FormData()
      form.set('image', new Blob([Buffer.from(image, 'base64')]), 'code-image')
      const response = await request(new URL('/api/decode', wxcodeUrl), { method: 'POST', body: form }, 90_000)
      const result = parseJson(await limitedBody(response))
      if (!response.ok) {
        if (result?.error?.code === 'INVALID_IMAGE') throw new AppError(400, '请上传有效的静态 PNG、JPEG 或 WebP 码图。')
        if (result?.error?.code === 'NO_WX_CODE') throw new AppError(422, '无法识别葵花码，请上传原图或裁剪到码图区域。')
        if (result?.error?.code === 'BUSY') throw new AppError(503, '葵花码服务繁忙，请稍后重试。')
        throw new AppError(503, '解码服务暂时不可用，未扣次数。')
      }
      if (typeof result?.text !== 'string' || !result.text || result.text.length > 8192 ||
        !['utf-8', 'base64'].includes(result.encoding)) throw unavailable()
      return Buffer.from(JSON.stringify({ text: result.text, encoding: result.encoding }), 'utf8')
    },
  }
}
