import '@fontsource/eb-garamond/latin-400.css'
import '@fontsource/eb-garamond/latin-ext-400.css'
import '@fontsource/eb-garamond/latin-400-italic.css'
import '@fontsource/eb-garamond/latin-ext-400-italic.css'
import '@fontsource/eb-garamond/latin-500.css'
import '@fontsource/eb-garamond/latin-600.css'
import './styles.css'
import config from 'virtual:reader-config'
import { parseEpub, type Book } from './epub'
import { Paginator } from './paginator'
import { load, save, getFile, putFile } from './store'

type Theme = 'auto' | 'paper' | 'sepia' | 'night'
interface Settings {
  size: number
  font: 'albertina' | 'garamond'
  spacing: 'tight' | 'normal' | 'loose'
  margins: 'narrow' | 'normal' | 'wide'
  justify: boolean
  theme: Theme
}

const DEFAULT_SIZE = Math.min(innerWidth, innerHeight) < 380 ? 17 : Math.min(innerWidth, innerHeight) < 600 ? 18 : 20
const DEFAULTS: Settings = { size: DEFAULT_SIZE, font: 'albertina', spacing: 'normal', margins: 'normal', justify: true, theme: 'auto' }
const LINE_HEIGHT = { tight: 1.4, normal: 1.55, loose: 1.75 }
const MARGIN_SCALE = { narrow: 0.55, normal: 1, wide: 1.7 }
const PICKED = 'picked-epub'

const $ = <T extends HTMLElement = HTMLElement>(id: string) => document.getElementById(id) as T
const settings = load<Settings>('settings', DEFAULTS)
let albertina = false
let paginator: Paginator | null = null

function show(screen: 'splash' | 'install' | 'open' | 'reader') {
  for (const id of ['splash', 'install', 'open', 'reader']) $(id).hidden = id !== screen
}

async function loadAlbertina() {
  const uprights = config.fonts.filter((f) => f.style === 'normal').length
  const faces = config.fonts.map(
    (f) =>
      new FontFace('Albertina', `url(${f.url})`, {
        weight: f.style === 'normal' && uprights === 1 ? '300 600' : String(f.weight),
        style: f.style,
        display: 'swap',
      }),
  )
  const loaded = await Promise.all(faces.map((f) => f.load().catch(() => null)))
  for (const face of loaded) if (face) document.fonts.add(face)
  albertina = loaded.some(Boolean)
}

function applySettings() {
  const root = document.documentElement
  const face = settings.font === 'albertina' && albertina ? '"Albertina", ' : ''
  root.style.setProperty('--reading-font', `${face}"EB Garamond", Georgia, serif`)
  root.style.setProperty('--font-size', `${settings.size}px`)
  root.style.setProperty('--line-height', String(LINE_HEIGHT[settings.spacing]))
  root.style.setProperty('--margin-scale', String(MARGIN_SCALE[settings.margins]))
  root.style.setProperty('--text-align', settings.justify ? 'justify' : 'left')
  root.style.setProperty('--hyphens', settings.justify ? 'auto' : 'manual')
  root.dataset.theme = settings.theme
  const bg = getComputedStyle(document.body).getPropertyValue('--bg').trim()
  document.querySelector('meta[name="theme-color"]')?.setAttribute('content', bg || '#fbfaf6')

  $('size-value').textContent = String(settings.size)
  $('font-setting').hidden = !albertina
  for (const group of document.querySelectorAll<HTMLElement>('.segmented[data-key]')) {
    const value = String(settings[group.dataset.key as keyof Settings])
    for (const btn of group.querySelectorAll<HTMLButtonElement>('button')) btn.setAttribute('aria-pressed', String(btn.dataset.value === value))
  }
  save('settings', settings)
}

async function reflow() {
  await document.fonts.ready
  paginator?.relayout()
}

const isStandalone = () =>
  matchMedia('(display-mode: standalone)').matches || (navigator as Navigator & { standalone?: boolean }).standalone === true
const isIOS = () => /iPad|iPhone|iPod/.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1)
const isAndroid = () => /Android/i.test(navigator.userAgent)

function titleParts(full: string) {
  const parts = full.split(/\s+[-–—]\s+/)
  if (parts.length < 2) return { series: '', title: full }
  return { series: parts[0].replace(/\s*\d+$/, '').trim(), title: parts.slice(1).join(' - ') }
}

function displayAuthor(name: string) {
  const [last, ...rest] = name
    .split(',')
    .map((part) => part.trim())
    .filter(Boolean)
  return rest.length ? `${rest.join(' ')} ${last}` : name
}

function lander(): Promise<void> {
  const standalone = isStandalone()
  const mobile = isIOS() || isAndroid()
  const { series, title } = titleParts(config.hasBook ? config.title : 'Your book')

  const eyebrow = $('install-series')
  eyebrow.textContent = series
  eyebrow.hidden = !series
  $('install-title').textContent = title
  const author = $('install-author')
  author.textContent = config.author ? displayAuthor(config.author) : ''
  author.hidden = !config.author

  if (config.hasCover) {
    const cover = $<HTMLImageElement>('install-cover')
    cover.src = '/cover.jpg'
    cover.hidden = false
  }

  const note = $('install-note')
  note.hidden = standalone
  const steps = note.querySelectorAll<HTMLElement>('.steps')
  for (const list of steps) list.hidden = !mobile || list.dataset.platform !== (isIOS() ? 'ios' : 'android')

  let deferred: (Event & { prompt(): Promise<void> }) | null = null
  window.addEventListener('beforeinstallprompt', (e) => {
    e.preventDefault()
    deferred = e as typeof deferred
    $('install-button').hidden = false
    for (const list of steps) list.hidden = true
  })
  $('install-button').addEventListener('click', () => void deferred?.prompt())

  show('install')
  return new Promise((resolve) => {
    $('install-open').addEventListener('click', () => resolve(), { once: true })
    window.addEventListener('appinstalled', () => resolve(), { once: true })
  })
}

async function bookData(): Promise<ArrayBuffer | null> {
  const picked = await getFile(PICKED)
  if (picked) return picked
  if (!config.hasBook) return null
  try {
    const res = await fetch('/book.epub')
    return res.ok ? await res.arrayBuffer() : null
  } catch {
    return null
  }
}

function pickBook(): Promise<ArrayBuffer> {
  show('open')
  const input = $<HTMLInputElement>('file-input')
  return new Promise((resolve) => {
    input.onchange = async () => {
      const file = input.files?.[0]
      if (!file) return
      const data = await file.arrayBuffer()
      try {
        parseEpub(new Uint8Array(data.slice(0)))
      } catch (err) {
        const error = $('open-error')
        error.textContent = `That file couldn't be opened as an EPUB. ${(err as Error).message}`
        error.hidden = false
        return
      }
      await putFile(PICKED, data)
      resolve(data)
    }
  })
}

function openSheet(id: 'toc' | 'settings' | null) {
  for (const sheet of ['toc', 'settings']) $(sheet).classList.toggle('open', sheet === id)
  $('scrim').classList.toggle('open', !!id)
  if (id === 'toc') $('toc-list').querySelector('.current')?.scrollIntoView({ block: 'center' })
}

function setChrome(visible: boolean) {
  $('reader').classList.toggle('chrome-visible', visible)
}

function startReader(book: Book) {
  const weights = book.spine.map((s) => book.text(s.href)?.length ?? 1)
  const total = weights.reduce((a, b) => a + b, 0)
  const before = weights.map((_, i) => weights.slice(0, i).reduce((a, b) => a + b, 0))
  const posKey = `position:${book.id}`

  document.title = book.title
  $('chrome-title').textContent = book.title
  $('chrome-author').textContent = book.author

  const tocList = $('toc-list')
  const tocLinks: { el: HTMLAnchorElement; label: string; spine: number; fragment: string | null }[] = []
  const renderToc = (items: Book['toc'], depth: number) => {
    for (const item of items) {
      const a = document.createElement('a')
      a.href = '#'
      a.textContent = item.label
      a.className = `depth-${Math.min(depth, 2)}`
      a.onclick = (e) => {
        e.preventDefault()
        openSheet(null)
        setChrome(false)
        void paginator!.goToHref(item.href)
      }
      tocList.append(a)
      const [path, fragment] = item.href.split('#')
      tocLinks.push({ el: a, label: item.label, spine: book.spineIndex(path), fragment: fragment ?? null })
      renderToc(item.children, depth + 1)
    }
  }
  renderToc(book.toc, 0)

  const percentAt = (chapter: number, fraction: number) => (before[chapter] + fraction * weights[chapter]) / total

  paginator = new Paginator($('page'), book, {
    onChange({ chapter, page, pages }) {
      const fraction = pages <= 1 ? 0 : page / pages
      const pct = percentAt(chapter, pages <= 1 ? 0 : (page + 1) / pages)
      let current = -1
      let opensHere = false
      let nextStart = pages
      tocLinks.forEach((t, i) => {
        if (t.spine === -1 || t.spine > chapter) return
        if (t.spine < chapter) return void (current = i)
        const startPage = t.fragment ? paginator!.pageOfFragment(t.fragment) : 0
        if (startPage <= page) {
          current = i
          opensHere = startPage === page
        } else nextStart = Math.min(nextStart, startPage)
      })
      tocLinks.forEach((t, i) => t.el.classList.toggle('current', i === current))
      $('head-label').textContent = opensHere || (page === 0 && current === -1) ? '' : tocLinks[current]?.label ?? book.title
      $('folio').textContent = `${page + 1} · ${pages}`
      const left = nextStart - page - 1
      $('meta-chapter').textContent = left === 0 ? 'Last page of the chapter' : `${left} ${left === 1 ? 'page' : 'pages'} left in chapter`
      $('meta-percent').textContent = `${Math.round(pct * 100)}%`
      const scrub = $<HTMLInputElement>('scrubber')
      scrub.value = String(Math.round(percentAt(chapter, fraction) * 1000))
      scrub.style.setProperty('--pct', `${Number(scrub.value) / 10}%`)
      save(posKey, { chapter, fraction })
    },
    onTap(zone) {
      if ($('reader').classList.contains('chrome-visible')) return setChrome(false)
      if (zone === 'next') void paginator!.next()
      else if (zone === 'prev') void paginator!.prev()
      else setChrome(true)
    },
  })

  const scrubber = $<HTMLInputElement>('scrubber')
  const locate = (value: number) => {
    const target = (value / 1000) * total
    let chapter = before.findLastIndex((b) => b <= target)
    if (chapter < 0) chapter = 0
    return { chapter, fraction: Math.min(0.999, (target - before[chapter]) / weights[chapter]) }
  }
  scrubber.addEventListener('input', () => {
    scrubber.style.setProperty('--pct', `${Number(scrubber.value) / 10}%`)
    const { chapter } = locate(Number(scrubber.value))
    $('meta-chapter').textContent = tocLinks.findLast((t) => t.spine !== -1 && t.spine <= chapter)?.label ?? book.title
    $('meta-percent').textContent = `${Math.round(Number(scrubber.value) / 10)}%`
  })
  scrubber.addEventListener('change', () => {
    const { chapter, fraction } = locate(Number(scrubber.value))
    void paginator!.open(chapter, { fraction })
  })

  $('btn-toc').onclick = () => openSheet('toc')
  $('btn-settings').onclick = () => openSheet('settings')
  $('scrim').onclick = () => openSheet(null)
  for (const btn of document.querySelectorAll<HTMLElement>('[data-close]')) btn.onclick = () => openSheet(null)
  $('btn-open-other').onclick = async () => {
    openSheet(null)
    const data = await pickBook()
    if (data) location.reload()
  }

  for (const group of document.querySelectorAll<HTMLElement>('.segmented[data-key]')) {
    group.addEventListener('click', (e) => {
      const btn = (e.target as HTMLElement).closest('button')
      if (!btn) return
      const key = group.dataset.key as keyof Settings
      const raw = btn.dataset.value!
      ;(settings as unknown as Record<string, unknown>)[key] = key === 'justify' ? raw === 'true' : raw
      applySettings()
      if (key !== 'theme') void reflow()
    })
  }
  document.querySelector('[data-act="size-down"]')!.addEventListener('click', () => {
    settings.size = Math.max(14, settings.size - 1)
    applySettings()
    void reflow()
  })
  document.querySelector('[data-act="size-up"]')!.addEventListener('click', () => {
    settings.size = Math.min(30, settings.size + 1)
    applySettings()
    void reflow()
  })

  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') return openSheet(null)
    if ($('settings').classList.contains('open') || $('toc').classList.contains('open')) return
    if (['ArrowRight', 'PageDown', ' '].includes(e.key)) {
      e.preventDefault()
      void paginator!.next()
    } else if (['ArrowLeft', 'PageUp'].includes(e.key)) {
      e.preventDefault()
      void paginator!.prev()
    }
  })

  let resizeTimer = 0
  const onResize = () => {
    clearTimeout(resizeTimer)
    resizeTimer = window.setTimeout(() => paginator?.relayout(), 150)
  }
  window.addEventListener('resize', onResize)
  matchMedia('(prefers-color-scheme: dark)').addEventListener('change', applySettings)

  show('reader')
  const saved = load<{ chapter: number; fraction: number }>(posKey, { chapter: -1, fraction: 0 })
  const startChapter = saved.chapter >= 0 && saved.chapter < book.spine.length ? saved.chapter : 0
  void paginator.open(startChapter, { fraction: saved.fraction })
}

async function boot() {
  if ('serviceWorker' in navigator && import.meta.env.PROD) navigator.serviceWorker.register('/sw.js').catch(() => {})
  await loadAlbertina()
  applySettings()
  if (config.hasBook) document.title = config.title
  await lander()
  show('splash')
  const data = (await bookData()) ?? (await pickBook())
  try {
    startReader(parseEpub(new Uint8Array(data)))
  } catch (err) {
    await putFile(PICKED, null)
    const error = $('open-error')
    error.textContent = `This book couldn't be opened. ${(err as Error).message}`
    error.hidden = false
    const fresh = await pickBook()
    startReader(parseEpub(new Uint8Array(fresh)))
  }
}

void boot()
