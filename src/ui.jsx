import React from 'react'
import { Check, CircleAlert, LoaderCircle } from 'lucide-react'

export const formats = {
  qr: { title: '网址二维码', output: '扫码打开网页', description: '将网页链接生成标准二维码，可添加品牌 Logo。' },
  wechat: { title: '微信小程序码', output: '扫码进入小程序', description: '为已接入的小程序页面生成微信官方小程序码。' },
  wxcode: { title: '网址葵花码', output: '扫码访问目标网址', description: '将网址生成带 Logo 的葵花样式码。' },
  wxdecode: { title: '葵花码解码', description: '上传原始葵花码图片，读取图片中的网址或内容。' },
}

export const stateLabels = {
  ready: '未激活', active: '使用中', depleted: '已用完', expired: '已过期', revoked: '已停用',
}

export async function api(path, { data, image = false } = {}) {
  const response = await fetch('/api' + path, {
    method: data === undefined ? 'GET' : 'POST',
    headers: data === undefined ? {} : { 'Content-Type': 'application/json' },
    body: data === undefined ? undefined : JSON.stringify(data),
  })
  if (!response.ok) {
    const error = await response.json().catch(() => ({}))
    throw Object.assign(new Error(error.error || '服务暂时不可用，请重试。'), { status: response.status })
  }
  if (image) return { blob: await response.blob(), remaining: Number(response.headers.get('X-Remaining-Quota')) }
  return response.json()
}

const chinaDate = { timeZone: 'Asia/Shanghai', month: '2-digit', day: '2-digit', year: 'numeric' }
const dateFormat = new Intl.DateTimeFormat('zh-CN', chinaDate)
const dateTimeFormat = new Intl.DateTimeFormat('zh-CN', {
  ...chinaDate, hour: '2-digit', minute: '2-digit', second: '2-digit', hourCycle: 'h23',
})

export const displayDate = (value) => value ? dateFormat.format(value) : '长期有效'
export const displayDateTime = (value) => value === null ? '未使用' : dateTimeFormat.format(value)

export function Status({ state }) {
  return <span className={'status status-' + state}><span />{stateLabels[state]}</span>
}

export function Notice({ text, tone = 'error' }) {
  if (!text) return null
  const Icon = tone === 'success' ? Check : CircleAlert
  return <p className={'notice notice-' + tone} role={tone === 'error' ? 'alert' : 'status'}><Icon size={17} />{text}</p>
}

export function Working({ label }) {
  return <span className="button-content"><LoaderCircle size={17} className="spin" />{label}</span>
}

export async function copyText(value) {
  await navigator.clipboard.writeText(value)
}

export function downloadFile(blob, filename) {
  const url = URL.createObjectURL(blob)
  const link = document.createElement('a')
  link.href = url
  link.download = filename
  document.body.append(link)
  link.click()
  link.remove()
  setTimeout(() => URL.revokeObjectURL(url), 10_000)
}

export function Brand() {
  return <span className="brand"><span className="brand-mark" aria-hidden="true"><i /><i /><i /><i /></span>
    <span><strong>Blessing Code</strong><small>二维码与小程序码</small></span>
  </span>
}
