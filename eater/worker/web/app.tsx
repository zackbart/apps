import { render } from 'preact'
import { useEffect, useState } from 'preact/hooks'
import { api, signIn, startAuth, type Account } from './api'
import { Meals } from './meals'
import { SettingsPage } from './settings'
import './styles.css'
import { Table } from './table'
import { Today } from './today'
import { dataChanged, Icon, Toaster, toast, useLoad, useTask } from './ui'
import { WeightPage } from './weight'

const TABS = [['today', 'Today'], ['meals', 'Meals'], ['weight', 'Weight'], ['table', 'Table'], ['settings', 'Settings']] as const
type Tab = typeof TABS[number][0]
const INVITE = 'eater-invite'

const fromLink = new URLSearchParams(location.search).get('invite')
if (fromLink) {
  sessionStorage.setItem(INVITE, fromLink)
  history.replaceState(null, '', '/app')
}

function App() {
  const [account, setAccount] = useState<Account | null | undefined>(undefined)
  const [failed, setFailed] = useState(false)
  useEffect(() => {
    startAuth(setAccount).catch(() => {
      setAccount((current) => current ?? null)
      setFailed(true)
    })
  }, [])
  return <>
    {account === undefined ? <div class="empty"><span class="spinner" role="status" aria-label="Loading" /></div>
      : account ? <Main key={account.uid} account={account} /> : <SignIn failed={failed} />}
    <Toaster />
  </>
}

function SignIn({ failed }: { failed: boolean }) {
  const [busy, run] = useTask()
  return (
    <main class="sign-in">
      <img src="/icon-512.png" alt="" width="140" height="140" />
      <h1>Eat well. Know enough.</h1>
      <p>A photo or a few words becomes useful nutrition.</p>
      {failed && <p class="notice">Sign-in didn’t finish. Check your connection, then reload.</p>}
      {failed
        ? <button class="primary" onClick={() => location.reload()}>Reload</button>
        : <button class="primary" disabled={busy} onClick={() => run(signIn)}>Continue with Google</button>}
    </main>
  )
}

function Main({ account }: { account: Account }) {
  const [invite, setInvite] = useState(() => sessionStorage.getItem(INVITE))
  const [tab, setTab] = useState<Tab>(invite ? 'table' : 'today')
  const { data: settings, ...status } = useLoad(api.settings)
  useEffect(() => {
    const refresh = () => { if (document.visibilityState === 'visible') dataChanged() }
    document.addEventListener('visibilitychange', refresh)
    return () => document.removeEventListener('visibilitychange', refresh)
  }, [])
  const go = (next: Tab) => { setTab(next); scrollTo(0, 0) }
  return <>
    <main>
      <Today hidden={tab !== 'today'} settings={settings} onWeight={() => go('weight')} />
      {tab === 'meals' && <Meals />}
      {tab === 'weight' && <WeightPage settings={settings} />}
      {tab === 'table' && <Table settings={settings} invite={invite} onInviteDone={() => { sessionStorage.removeItem(INVITE); setInvite(null) }} />}
      {tab === 'settings' && <SettingsPage settings={settings} account={account} status={status} />}
    </main>
    <nav class="tabs">{TABS.map(([key, label]) => (
      <button key={key} aria-current={tab === key ? 'page' : undefined} onClick={() => go(key)}><Icon name={key} />{label}</button>
    ))}</nav>
  </>
}

const viewport = window.visualViewport
const TYPELESS = new Set(['checkbox', 'radio', 'file', 'button', 'submit', 'range', 'color'])
const typing = () => {
  const active = document.activeElement
  return active instanceof HTMLTextAreaElement || (active instanceof HTMLInputElement && !TYPELESS.has(active.type))
}
const keyboardHeight = () => {
  if (!viewport || viewport.scale !== 1 || viewport.height < innerHeight / 4) return 0
  return Math.max(0, Math.round(innerHeight - viewport.height - viewport.offsetTop))
}
const trackKeyboard = (reveal: boolean) => {
  const active = document.activeElement
  const open = typing() ? keyboardHeight() : 0
  document.documentElement.style.setProperty('--keyboard', `${open}px`)
  if (reveal && open && active?.closest('dialog')) active.scrollIntoView({ block: 'nearest' })
}
const settle = (reveal: boolean) => () => requestAnimationFrame(() => trackKeyboard(reveal))
viewport?.addEventListener('resize', settle(true))
viewport?.addEventListener('scroll', settle(false))
addEventListener('resize', settle(false))
addEventListener('focusin', settle(true))
addEventListener('focusout', settle(false))

render(<App />, document.getElementById('root')!)
addEventListener('unhandledrejection', () => toast('Something went wrong. Try again.'))
void navigator.serviceWorker?.register('/sw.js')
