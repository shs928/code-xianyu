import { existsSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { createServer } from 'node:http'
import { resolve } from 'node:path'
import express from 'express'
import { createApp } from './app.js'

const root = fileURLToPath(new URL('../', import.meta.url))
const dev = process.argv.includes('--dev')
const host = process.env.HOST || '127.0.0.1'
const port = Number(process.env.PORT || 4173)
const merchantPassword = process.env.MERCHANT_PASSWORD ?? ''
const origin = process.env.APP_ORIGIN || ''
if (merchantPassword && (merchantPassword.length < 14 || merchantPassword.length > 512)) {
  throw new Error('MERCHANT_PASSWORD needs 14–512 characters.')
}
if (origin && (new URL(origin).protocol !== 'https:' && !dev)) {
  throw new Error('APP_ORIGIN needs to use HTTPS in production.')
}

const dist = resolve(root, 'dist')
if (!dev && !existsSync(resolve(dist, 'index.html'))) throw new Error('Run npm run build before npm start.')
const { app, close } = createApp({
  dbPath: resolve(root, process.env.DB_PATH || 'data/blessing-code.sqlite'),
  merchantPassword,
  origin,
  dev,
  trustLoopbackProxy: process.env.TRUST_LOOPBACK_PROXY === '1',
  wechatId: process.env.WECHAT_APP_ID,
  wechatSecret: process.env.WECHAT_APP_SECRET,
  wxcodeOrigin: process.env.WXCODE_STUDIO_URL,
  wxcodeDecode: process.env.WXCODE_DECODE_ENABLED === '1',
})
const server = createServer(app)

if (dev) {
  const { createServer: createVite } = await import('vite')
  const vite = await createVite({
    root,
    server: {
      middlewareMode: true, hmr: { server },
      fs: { deny: ['.env', '.env.*', '*.{crt,pem}', '**/.git/**', '**/data/**', '**/server/**', '**/test/**', '**/*.sqlite*'] },
    },
    appType: 'spa',
  })
  app.use(vite.middlewares)
} else {
  app.use(express.static(dist, { index: false, etag: true }))
  app.get(['/', '/merchant'], (req, res) => res.sendFile(resolve(dist, 'index.html')))
}

server.listen(port, host, () => console.log('Blessing Code http://' + host + ':' + port))
server.on('close', close)
