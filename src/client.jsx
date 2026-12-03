import React, { useEffect, useRef, useState } from 'react'
import { CircleCheck, CircleHelp, Clipboard, Download, ImagePlus, KeyRound, Link2, Maximize2, QrCode, RotateCcw, Scan, ScanLine, Smartphone, Sparkles, X } from 'lucide-react'
import { api, copyText, displayDate, formats, Notice, Status, Working } from './ui.jsx'

const modes = [
  { id: 'qr', Icon: QrCode },
  { id: 'wechat', Icon: Smartphone },
  { id: 'wxcode', Icon: Scan },
  { id: 'wxdecode', Icon: ScanLine },
]
const colors = [{ id: 'ink', label: '墨黑' }, { id: 'olive', label: '橄榄绿' }, { id: 'navy', label: '深海蓝' }]
const fileTypes = ['image/png', 'image/jpeg', 'image/webp']
const maxUpload = 2 * 1024 * 1024

function Access({ license, onChange, loading, generating }) {
  const [show, setShow] = useState(false)
  const [code, setCode] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')

  async function redeem(event) {
    event.preventDefault()
    setError('')
    setBusy(true)
    try {
      const result = await api('/client/redeem', { data: { code } })
      onChange(result.license)
      setCode('')
      setShow(false)
    } catch (err) {
      setError(err.message)
    } finally {
      setBusy(false)
    }
  }

  return <section className="panel access-panel" aria-labelledby="access-heading">
    <div className="section-title">
      <span className="section-icon accent-tint"><KeyRound size={19} /></span>
      <div><h2 id="access-heading">授权额度</h2><p>{loading ? '正在查询授权状态…' : license ? '授权码尾号 ' + license.suffix : '输入商家提供的授权码开通'}</p></div>
    </div>
    {license && <div className="balance">
      <div><strong>{license.remaining}</strong><span> / {license.quota} 次</span></div>
      <Status state={license.status} />
    </div>}
    {license && <div className="license-meta"><span>{displayDate(license.expiresAt)}{license.expiresAt ? ' 到期' : ''}</span>
      <button className="text-button" type="button" disabled={busy || generating} onClick={() => { setShow(!show); setError('') }}>
        {show ? '取消更换' : '更换授权码'}
      </button>
    </div>}
    {(!license || show) && <form className="redeem-form" onSubmit={redeem}>
      <label className="sr-only" htmlFor="license-code">授权码</label>
      <input id="license-code" placeholder="BC-XXXXXX-…" value={code} onChange={(event) => setCode(event.target.value)}
        type="text" autoCapitalize="characters" autoComplete="off" maxLength={48} required />
      <button className="button button-dark" disabled={busy || loading || generating || !code.trim()} type="submit">
        {busy ? <Working label="激活中" /> : '激活'}
      </button>
    </form>}
    <Notice text={error} />
  </section>
}

function Hero() {
  return <section className="hero">
    <div className="hero-content">
      <h1>制码工作台<span>.</span></h1>
      <p>生成、下载码图，也可以从葵花码图片中读取内容。</p>
    </div>
    <div className="code-art" aria-hidden="true">
      <div className="art-orbit" /><div className="art-orbit art-orbit-inner" />
      <span className="art-link"><Link2 size={24} /></span>
      <span className="art-card"><QrCode size={50} strokeWidth={1.25} /></span>
      <span className="art-spark"><Sparkles size={25} strokeWidth={1.3} /></span>
    </div>
  </section>
}

function CodeResult({ result, decoding, busy }) {
  const dialog = useRef(null)
  const [dimensions, setDimensions] = useState(null)
  const [copyMessage, setCopyMessage] = useState('')

  useEffect(() => { setCopyMessage('') }, [result])

  async function copyResult() {
    try {
      await copyText(result.text)
      setCopyMessage('已复制。')
    } catch {
      setCopyMessage('剪贴板不可用，可直接选中内容复制。')
    }
  }

  const expand = () => dialog.current?.showModal()
  const downloadName = result && 'blessing-' + result.mode + '.png'
  return <section className="panel result-panel" aria-labelledby="result-heading">
    <div className="section-title">
      <span className="section-icon sage-tint"><Scan size={20} /></span>
      <div><h2 id="result-heading">{decoding ? '解码结果' : '码图预览'}</h2>
        <p>{decoding ? (result?.encoding === 'base64' ? 'Base64 数据' : '可复制从码图中读出的内容')
          : (result ? formats[result.mode].output : '生成后可放大预览和下载')}</p></div>
    </div>
    {decoding && result ? <div className="decode-preview" aria-live="polite">
      <textarea aria-label="解码内容" readOnly value={result.text} />
      <div className="preview-footer"><span role="status">{copyMessage}</span>
        <button type="button" className="button button-outline" onClick={copyResult}><Clipboard size={17} />复制内容</button>
      </div>
    </div> : <>
      <div className={'preview-area' + (result ? ' preview-filled' : '')} aria-busy={busy}>
        {result ? <button className="preview-image-button" type="button" onClick={expand} aria-label="放大码图">
          <img src={result.src} alt={formats[result.mode].title + '预览'} onLoad={(event) => {
            const { naturalWidth, naturalHeight } = event.currentTarget
            setDimensions({ src: result.src, size: naturalWidth + ' × ' + naturalHeight })
          }} />
        </button> : <span className="preview-placeholder"><QrCode size={58} strokeWidth={1.15} />
          <small>{busy ? (decoding ? '正在解码…' : '正在生成…') : (decoding ? '等待解码' : '等待生成')}</small>
        </span>}
      </div>
      {!decoding && <div className="preview-footer">
        <span>{result && dimensions?.src === result.src ? dimensions.size + ' · PNG' : 'PNG'}</span>
        <div className="preview-actions">
          {result && <button type="button" className="button button-outline" onClick={expand}><Maximize2 size={16} />放大预览</button>}
          {result ? <a href={result.src} download={downloadName} className="button button-outline"><Download size={17} />下载图片</a>
            : <button type="button" className="button button-outline" disabled><Download size={17} />下载图片</button>}
        </div>
      </div>}
    </>}
    {result?.src && <dialog className="code-dialog" ref={dialog} aria-label="放大码图预览">
      <div className="code-dialog-header">
        <strong>{formats[result.mode].title}</strong>
        <button type="button" className="icon-button" onClick={() => dialog.current?.close()} aria-label="关闭放大预览"><X size={21} /></button>
      </div>
      <img src={result.src} alt={formats[result.mode].title} />
    </dialog>}
  </section>
}

export default function Client() {
  const [available, setAvailable] = useState({ qr: false, wechat: false, wxcode: false, wxdecode: false })
  const [license, setLicense] = useState(null)
  const [loading, setLoading] = useState(true)
  const [loadError, setLoadError] = useState('')
  const [mode, setMode] = useState('qr')
  const [url, setUrl] = useState('')
  const [page, setPage] = useState('')
  const [scene, setScene] = useState('')
  const [color, setColor] = useState('ink')
  const [logo, setLogo] = useState(null)
  const [codeImage, setCodeImage] = useState(null)
  const [uploadError, setUploadError] = useState('')
  const [readingImage, setReadingImage] = useState(false)
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const [result, setResult] = useState(null)
  const upload = useRef(null)
  const uploadVersion = useRef(0)
  const requestId = useRef(null)
  const decoding = mode === 'wxdecode'
  const activeImage = decoding ? codeImage : logo
  const setActiveImage = decoding ? setCodeImage : setLogo
  const uploadId = decoding ? 'code-upload' : 'logo-upload'

  async function refresh({ initial = false } = {}) {
    if (initial) setLoading(true)
    try {
      const response = await api('/client')
      setLicense(response.license)
      setAvailable(response.modes)
      setLoadError('')
    } catch {
      if (initial) setLoadError('工作台连接失败，请重新加载页面。')
    } finally {
      if (initial) setLoading(false)
    }
  }

  useEffect(() => { void refresh({ initial: true }) }, [])
  useEffect(() => {
    if (!result?.src) return
    return () => URL.revokeObjectURL(result.src)
  }, [result])

  function changed() {
    requestId.current = null
    setResult(null)
    setError('')
  }

  function changeMode(next) {
    if (next === mode) return
    changed()
    setUploadError('')
    setMode(next)
  }

  function clearUpload() {
    uploadVersion.current++
    if (upload.current) upload.current.value = ''
    setActiveImage(null)
    setUploadError('')
    setReadingImage(false)
  }

  function reset() {
    changed()
    clearUpload()
    setUrl('')
    setPage('')
    setScene('')
    setColor('ink')
  }

  function attach(event) {
    const file = event.target.files?.[0]
    if (!file) return
    changed()
    setActiveImage(null)
    const version = ++uploadVersion.current
    if (!fileTypes.includes(file.type) || file.size > maxUpload) {
      event.target.value = ''
      setUploadError('请选择不超过 2 MB 的 PNG、JPEG 或 WebP。')
      setReadingImage(false)
      return
    }
    const reader = new FileReader()
    setReadingImage(true)
    setUploadError('')
    reader.onload = () => {
      if (version !== uploadVersion.current) return
      setActiveImage({ name: file.name, data: String(reader.result) })
      setReadingImage(false)
    }
    reader.onerror = () => {
      if (version !== uploadVersion.current) return
      setUploadError('无法读取图片，请重新选择。')
      setReadingImage(false)
    }
    reader.readAsDataURL(file)
  }

  async function submit(event) {
    event.preventDefault()
    if (busy || !available[mode] || readingImage || result) return
    if (!license) {
      document.getElementById('license-code')?.focus()
      setError('请先激活授权码。')
      return
    }
    if ((mode === 'wxcode' || decoding) && !activeImage) {
      setUploadError(decoding ? '请先上传葵花码图片。' : '请先上传 Logo。')
      upload.current?.focus()
      return
    }
    setBusy(true)
    setError('')
    requestId.current ??= globalThis.crypto.randomUUID()
    const fields = mode === 'wechat' ? { page, scene } : { url, color, logo: logo?.data.split(',')[1] }
    try {
      const output = decoding
        ? await api('/client/decode', { data: { requestId: requestId.current, image: codeImage.data.split(',')[1] } })
        : await api('/client/generate', { data: { requestId: requestId.current, mode, ...fields }, image: true })
      const { remaining } = output
      setResult(decoding ? { text: output.text, encoding: output.encoding, mode }
        : { src: URL.createObjectURL(output.blob), mode })
      setLicense((current) => current && ({ ...current, remaining, used: current.quota - remaining,
        status: remaining === 0 ? 'depleted' : 'active' }))
    } catch (err) {
      setError(err.message)
      if ([401, 403].includes(err.status)) await refresh()
    } finally {
      setBusy(false)
    }
  }

  const canSpend = license && license.status === 'active'
  const canRetry = license?.status === 'depleted' && Boolean(requestId.current) && !result
  const modeInfo = formats[mode]
  const modeUnavailable = !loading && !loadError && !available[mode]
  const unavailableHelp = decoding ? '本站尚未启用葵花码解码服务。' : mode === 'wechat'
    ? '本站尚未配置可生成官方小程序码的微信小程序账号。'
    : '本站尚未接入网址葵花码生成服务。'

  return <>
    <Hero />
    <Notice text={loadError} />
    <div className="client-grid">
      <section className="panel editor-panel" aria-labelledby="create-heading">
        <div className="section-title">
          <span className="section-icon sage-tint"><QrCode size={20} /></span>
          <div><h2 id="create-heading">{decoding ? '读取码图' : '生成码图'}</h2>
            <p>{decoding ? '上传包含一个清晰葵花码的图片' : '选择类型，填写扫码后的目标'}</p></div>
        </div>
        <div className="mode-tabs" aria-label="制码类型">
          {modes.map(({ id, Icon }) => <button key={id} type="button" className={'mode-tab' + (mode === id ? ' selected' : '')}
            aria-pressed={mode === id} disabled={busy || readingImage} onClick={() => changeMode(id)}><Icon size={18} />{formats[id].title}</button>)}
        </div>
        {modeUnavailable ? <div className="mode-unavailable">
          <div className="mode-unavailable-info" role="status">
            <CircleHelp size={21} />
            <div><h3>{modeInfo.title}尚未开通</h3>
              <p>{unavailableHelp}{!decoding && available.qr && '如需扫码打开网页，可以生成带 Logo 的网址二维码。'}</p>
            </div>
          </div>
          {!decoding && available.qr && <button type="button" className="button button-outline" onClick={() => changeMode('qr')}>
            <QrCode size={17} />切换到网址二维码
          </button>}
        </div> : <form className="generator-form" onSubmit={submit}>
          <p className="mode-help">{modeInfo.description}</p>
          <fieldset disabled={busy}>
            {mode === 'wechat' ? <>
              <label className="field" htmlFor="mini-page"><span>小程序页面路径</span>
                <input id="mini-page" placeholder="pages/index/index" required value={page} maxLength={128}
                  onChange={(event) => { changed(); setPage(event.target.value) }} spellCheck={false} />
              </label>
              <label className="field" htmlFor="mini-scene"><span>场景参数</span>
                <input id="mini-scene" placeholder="例如 campaign=store01" value={scene} required maxLength={32}
                  onChange={(event) => { changed(); setScene(event.target.value) }} spellCheck={false} />
                <small>最多 32 个字符。建议使用英文和数字。</small>
              </label>
            </> : <>
              {!decoding && <label className="field" htmlFor="target-url"><span>目标网址</span>
                <span className="input-icon"><Link2 size={17} /><input id="target-url" type="url" inputMode="url"
                  placeholder="https://example.com" required maxLength={mode === 'wxcode' ? 512 : 1600}
                  value={url} onChange={(event) => { changed(); setUrl(event.target.value) }} spellCheck={false} /></span>
              </label>}
              <div className="field">
                <label htmlFor={uploadId}>{decoding ? '葵花码图片' : '中心 Logo'} <span className="field-extra">· {mode === 'qr' ? '选填' : '必填'}</span></label>
                <div className="upload-box">
                  <label className="upload-zone" htmlFor={uploadId}>
                    {activeImage ? <img className="upload-thumb" src={activeImage.data} alt="" /> : <span className="upload-icon"><ImagePlus size={21} /></span>}
                    <span className="upload-description"><strong>{readingImage ? '正在读取图片…' : activeImage?.name || (decoding ? '选择葵花码图片' : '选择 Logo 图片')}</strong>
                      <small>{activeImage ? '点击更换' : 'PNG、JPEG、WebP，最多 2 MB'}</small></span>
                    <input key={uploadId} id={uploadId} ref={upload} className="sr-only" type="file" accept={fileTypes.join(',')} onChange={attach} />
                  </label>
                  {activeImage && <button type="button" className="icon-button" aria-label={decoding ? '移除码图' : '移除 Logo'} onClick={() => { changed(); clearUpload() }}><X size={18} /></button>}
                </div>
                <Notice text={uploadError} />
              </div>
              {mode === 'qr' && <div className="color-field"><span>二维码颜色</span>
                <div className="color-options" aria-label="二维码颜色">{colors.map(({ id, label }) =>
                  <button key={id} type="button" className={'swatch swatch-' + id} aria-pressed={id === color}
                    aria-label={label} title={label} onClick={() => { if (color !== id) { changed(); setColor(id) } }} />)}</div>
              </div>}
            </>}
          </fieldset>
          <Notice text={error} />
          <div className="editor-footer">
            <div className="editor-actions">
              <button type="submit" className="button button-accent"
                disabled={busy || readingImage || loading || !available[mode] || Boolean(license && !canSpend && !canRetry) || Boolean(result)}>
                {busy ? <Working label={decoding ? '正在解码' : '正在制码'} /> : result
                  ? <><CircleCheck size={18} /> {decoding ? '已解码' : '已生成'}</>
                  : decoding ? <><ScanLine size={18} /> 解码葵花码</> : <><QrCode size={18} /> 生成码图</>}
              </button>
              <button className="button button-quiet" type="button" onClick={reset} disabled={busy}><RotateCcw size={16} />清空</button>
            </div>
            <span>{decoding ? '解码成功后扣减 1 次' : '生成成功后扣减 1 次'}</span>
          </div>
        </form>}
      </section>
      <div className="result-stack">
        <Access license={license} loading={loading} generating={busy} onChange={(next) => { changed(); setLicense(next) }} />
        <CodeResult result={result} decoding={decoding} busy={busy} />
      </div>
    </div>
  </>
}
