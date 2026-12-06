import { renderSVG } from 'uqr'
import './styles.css'

interface InstallPrompt extends Event { prompt(): Promise<unknown> }

const element = (id: string) => document.getElementById(id)!
const show = (id: string) => { element(id).hidden = false }

const agent = navigator.userAgent
const iPad = agent.includes('Macintosh') && navigator.maxTouchPoints > 1
if (matchMedia('(display-mode: standalone)').matches) location.replace('/app')

if (/iPhone|iPad|iPod/.test(agent) || iPad) {
  show('ios')
  if (/FBAN|FBAV|Instagram|GSA\//.test(agent)) show('in-safari')
} else if (agent.includes('Android')) {
  show('android')
} else {
  show('desktop')
  element('qr').innerHTML = renderSVG(location.origin, { border: 1 })
}

addEventListener('beforeinstallprompt', (event) => {
  event.preventDefault()
  show('install')
  element('android-menu').hidden = true
  element('install').addEventListener('click', () => void (event as InstallPrompt).prompt())
})
void navigator.serviceWorker?.register('/sw.js')
