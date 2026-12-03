import React, { useEffect, useState } from 'react'
import { Activity, Clipboard, Download, KeyRound, ListFilter, LockKeyhole, LogOut, Plus, Search, TicketCheck } from 'lucide-react'
import { api, copyText, displayDate, displayDateTime, downloadFile, Notice, stateLabels, Status, Working } from './ui.jsx'

function Login({ configured, onLogin }) {
  const [password, setPassword] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')

  async function login(event) {
    event.preventDefault()
    setBusy(true)
    setError('')
    try {
      await api('/merchant/login', { data: { password } })
      onLogin()
    } catch (err) {
      setError(err.message)
    } finally {
      setBusy(false)
    }
  }

  return <section className="panel login-panel" aria-labelledby="login-heading">
    <div className="section-title">
      <span className="section-icon accent-tint"><LockKeyhole size={21} /></span>
      <div><h2 id="login-heading">商家登录</h2><p>登录后可发放和管理授权码</p></div>
    </div>
    <form onSubmit={login}>
      <label className="field" htmlFor="merchant-password"><span>商家口令</span>
        <input id="merchant-password" type="password" autoComplete="current-password" maxLength={512} required
          placeholder="输入商家口令" value={password} onChange={(event) => setPassword(event.target.value)} />
      </label>
      <Notice text={configured ? error : '商家入口尚未配置，请联系站点管理员。'} />
      <button className="button button-accent" type="submit" disabled={busy || !configured}>
        {busy ? <Working label="正在登录" /> : '登录商家端'}
      </button>
    </form>
  </section>
}

function Issue({ onIssued, onSignedOut }) {
  const [count, setCount] = useState('1')
  const [quota, setQuota] = useState('10')
  const [days, setDays] = useState('30')
  const [note, setNote] = useState('')
  const [codes, setCodes] = useState([])
  const [feedback, setFeedback] = useState('')
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)

  async function issue(event) {
    event.preventDefault()
    if (busy) return
    setBusy(true)
    setError('')
    setFeedback('')
    try {
      const result = await api('/merchant/licenses', {
        data: { count: Number(count), quota: Number(quota), days: Number(days), note },
      })
      setCodes(result.codes)
      onIssued()
    } catch (err) {
      if (err.status === 401) onSignedOut()
      else setError(err.message)
    } finally {
      setBusy(false)
    }
  }

  async function copy() {
    setError('')
    try {
      await copyText(codes.join('\n'))
      setFeedback('已复制全部授权码。')
    } catch {
      setError('无法访问剪贴板，可以下载文本或手动复制。')
    }
  }

  return <section className="panel issue-panel" aria-labelledby="issue-heading">
    <div className="section-title">
      <span className="section-icon accent-tint"><KeyRound size={20} /></span>
      <div><h2 id="issue-heading">发放授权码</h2><p>设置每个授权码的制码额度和有效期</p></div>
    </div>
    <form onSubmit={issue}>
      <div className="issue-fields">
        <label className="field" htmlFor="issue-count"><span>发码数量</span><input id="issue-count" type="number" min="1" max="50"
          required value={count} onChange={(event) => setCount(event.target.value)} /></label>
        <label className="field" htmlFor="issue-quota"><span>每码次数</span><input id="issue-quota" type="number" min="1" max="10000"
          required value={quota} onChange={(event) => setQuota(event.target.value)} /></label>
        <label className="field" htmlFor="issue-days"><span>有效天数</span><input id="issue-days" type="number" min="0" max="3650"
          required value={days} onChange={(event) => setDays(event.target.value)} /></label>
        <label className="field note-field" htmlFor="issue-note"><span>订单备注 <span className="field-extra">· 选填</span></span>
          <input id="issue-note" maxLength={80} placeholder="例如闲鱼订单编号" value={note} onChange={(event) => setNote(event.target.value)} />
        </label>
      </div>
      <div className="issue-footer"><button type="submit" className="button button-accent" disabled={busy}>
        {busy ? <Working label="正在发码" /> : <><Plus size={18} />生成授权码</>}</button>
        <span>从发放时起算，填 0 为长期有效。</span>
      </div>
    </form>
    {codes.length > 0 && <div className="issued-box" aria-live="polite">
      <div className="issued-title"><h3>已生成 {codes.length} 个授权码</h3></div>
      <pre tabIndex={0}>{codes.join('\n')}</pre>
      <div className="issued-actions">
        <button type="button" className="button button-outline" onClick={copy}><Clipboard size={16} />复制全部</button>
        <button type="button" className="button button-outline" onClick={() => downloadFile(
          new Blob([codes.join('\r\n') + '\r\n'], { type: 'text/plain;charset=utf-8' }), 'blessing-keys.txt')}><Download size={16} />下载文本</button>
        <button type="button" className="button button-quiet" onClick={() => {
          setCodes([]); setFeedback(''); setError('')
        }}>关闭</button>
      </div>
    </div>}
    <Notice text={error} />
    <Notice text={feedback} tone="success" />
  </section>
}

function Stats({ stats = {} }) {
  const cards = [
    { title: '累计发码', value: stats.issued, icon: KeyRound, tone: 'accent-tint' },
    { title: '可用授权码', value: stats.available, icon: TicketCheck, tone: 'sage-tint' },
    { title: '成功处理次数', value: stats.used, icon: Activity, tone: 'blue-tint' },
  ]
  return <div className="stats">{cards.map(({ title, value, icon: Icon, tone }) => <div className="panel stat-card" key={title}>
    <span className={'section-icon ' + tone}><Icon size={20} /></span>
    <div><span>{title}</span><strong>{value ?? '—'}</strong></div>
  </div>)}</div>
}

function Inventory({ snapshot, pending, onFilter, onRefresh, onSignedOut, filter }) {
  const [query, setQuery] = useState('')
  const [confirming, setConfirming] = useState(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [feedback, setFeedback] = useState('')

  async function revoke(item) {
    setBusy(true)
    setError('')
    setFeedback('')
    try {
      await api('/merchant/licenses/' + item.id + '/revoke', { data: {} })
      setConfirming(null)
      setFeedback('尾号 ' + item.suffix + ' 的授权码已停用。')
      onRefresh()
    } catch (err) {
      if (err.status === 401) onSignedOut()
      else setError(err.message)
    } finally {
      setBusy(false)
    }
  }

  return <section className="panel inventory" aria-labelledby="inventory-heading">
    <div className="section-title">
      <span className="section-icon sage-tint"><ListFilter size={21} /></span>
      <div><h2 id="inventory-heading">授权码记录</h2><p>查看完整授权码、额度和使用时间</p></div>
    </div>
    <form className="inventory-controls" onSubmit={(event) => {
      event.preventDefault()
      onFilter({ ...filter, query: query.trim() })
    }}>
      <label className="sr-only" htmlFor="search-license">搜索订单备注或授权码</label>
      <span className="input-icon"><Search size={17} /><input id="search-license" placeholder="订单备注或授权码"
        value={query} maxLength={80} onChange={(event) => {
          setQuery(event.target.value)
          if (!event.target.value && filter.query) onFilter({ ...filter, query: '' })
        }} /></span>
      <button className="button button-outline" type="submit">搜索</button>
      <label className="sr-only" htmlFor="status-filter">筛选授权码状态</label>
      <select id="status-filter" value={filter.status} onChange={(event) => onFilter({ ...filter, status: event.target.value })}>
        <option value="all">全部状态</option>
        {Object.entries(stateLabels).map(([id, label]) => <option key={id} value={id}>{label}</option>)}
      </select>
    </form>
    <Notice text={error} />
    <Notice text={feedback} tone="success" />
    {confirming && <div className="revoke-confirm" role="group" aria-label="确认停用授权码">
      <p>停用尾号 <strong>{confirming.suffix}</strong> 的授权码？剩余额度会立即失效。</p>
      <button className="button button-danger" type="button" disabled={busy} onClick={() => revoke(confirming)}>
        {busy ? <Working label="停用中" /> : '确认停用'}</button>
      <button className="button button-quiet" type="button" disabled={busy} onClick={() => setConfirming(null)}>取消</button>
    </div>}
    <div className="table-wrap" aria-busy={pending} tabIndex={0} role="region" aria-label="授权码记录表格">
      <table>
        <thead><tr><th>授权码</th><th>状态</th><th>已用 / 次数</th><th>上次使用时间</th><th>到期日期</th><th>订单备注</th><th>操作</th></tr></thead>
        <tbody>{snapshot?.records.length ? snapshot.records.map((item) => <tr key={item.id}>
          <th scope="row">{item.code ? <code>{item.code}</code> : <span>原码待补录 · {item.suffix}</span>}<small>{displayDate(item.createdAt)} 发放</small></th>
          <td><Status state={item.status} /></td><td className="table-number">{item.used} / {item.quota}</td>
          <td className="table-number">{displayDateTime(item.lastUsedAt)}</td>
          <td>{displayDate(item.expiresAt)}</td><td className="table-note">{item.note || '—'}</td>
          <td>{['ready', 'active'].includes(item.status) ? <button type="button" className="text-button danger-text"
            disabled={busy} aria-label={'停用 ' + item.suffix} onClick={() => { setConfirming(item); setFeedback(''); setError('') }}>停用</button> : '—'}</td>
        </tr>) : <tr><td colSpan={7} className="empty-table">{pending ? '正在加载…' : '暂无符合条件的授权码'}</td></tr>}</tbody>
      </table>
    </div>
    <p className="record-count">共 {snapshot?.total ?? 0} 条</p>
  </section>
}

export default function Merchant() {
  const [session, setSession] = useState(null)
  const [error, setError] = useState('')
  const [filter, setFilter] = useState({ query: '', status: 'all' })
  const [revision, setRevision] = useState(0)
  const [snapshot, setSnapshot] = useState(null)
  const [pending, setPending] = useState(false)
  const refresh = () => setRevision((value) => value + 1)
  const signedOut = () => { setSession({ signedIn: false, configured: true }); setSnapshot(null); setError('') }

  useEffect(() => {
    api('/merchant/session').then(setSession).catch((err) => setError(err.message))
  }, [])

  useEffect(() => {
    if (!session?.signedIn) return
    const params = new URLSearchParams({ q: filter.query, status: filter.status })
    let current = true
    setPending(true)
    setError('')
    api('/merchant/licenses?' + params).then((newData) => {
      if (current) setSnapshot(newData)
    }).catch((err) => {
      if (!current) return
      if (err.status === 401) signedOut()
      else setError(err.message)
    }).finally(() => {
      if (current) setPending(false)
    })
    return () => { current = false }
  }, [session?.signedIn, filter, revision])

  async function logout() {
    try {
      await api('/merchant/logout', { data: {} })
      signedOut()
    } catch (err) {
      setError(err.message)
    }
  }

  return <>
    <section className="hero merchant-hero">
      <div className="hero-content"><h1>商家管理<span>.</span></h1><p>发放授权码，查看用量，并处理停用。</p></div>
      {session?.signedIn && <button className="button button-outline" type="button" onClick={logout}><LogOut size={17} />退出登录</button>}
    </section>
    <Notice text={error} />
    {!session && !error && <p className="standalone-loading"><Working label="正在连接商家端…" /></p>}
    {session && !session.signedIn && <Login configured={session.configured} onLogin={() => {
      setError('')
      setSession({ signedIn: true, configured: true })
    }} />}
    {session?.signedIn && <>
      <Stats stats={snapshot?.stats} />
      <Issue onIssued={() => { setFilter({ query: '', status: 'all' }); refresh() }} onSignedOut={signedOut} />
      <Inventory snapshot={snapshot} pending={pending} filter={filter} onFilter={setFilter} onRefresh={refresh} onSignedOut={signedOut} />
    </>}
  </>
}
