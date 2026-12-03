import React from 'react'
import { createRoot } from 'react-dom/client'
import { ChevronRight, Globe, LayoutGrid, Store } from 'lucide-react'
import { Brand } from './ui.jsx'
import Client from './client.jsx'
import Merchant from './merchant.jsx'
import './styles.css'

const isMerchant = /^\/merchant\/?$/.test(window.location.pathname)
const section = isMerchant ? '商家管理' : '制码工作台'
document.title = section + ' · Blessing Code'

function App() {
  return <div className="shell">
    <a className="skip-link" href="#workspace">跳转到主要内容</a>
    <aside className="rail">
      <a className="brand-link" href="/" aria-label="Blessing Code 首页"><Brand /></a>
      <nav className="rail-nav" aria-label="主要导航">
        <a href="/" aria-current={!isMerchant ? 'page' : undefined}><LayoutGrid size={19} />制码工作台</a>
        <a href="/merchant" aria-current={isMerchant ? 'page' : undefined}><Store size={19} />商家管理</a>
      </nav>
      <a href="https://www.blessingshs.top/" className="hub-link" target="_blank" rel="noreferrer"><Globe size={17} />Blessing Hub 主站</a>
    </aside>
    <main id="workspace" className="workspace">
      <header className="topbar">
        <span className="breadcrumb"><a href="/">Blessing Code</a><ChevronRight size={15} /><strong>{section}</strong></span>
        <a className="mobile-hub" href="https://www.blessingshs.top/" target="_blank" rel="noreferrer">主站 <Globe size={16} /></a>
      </header>
      <div className="workspace-content">{isMerchant ? <Merchant /> : <Client />}</div>
    </main>
  </div>
}

createRoot(document.getElementById('root')).render(<App />)
