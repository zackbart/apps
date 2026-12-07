import type { Book } from './epub'
import { renderChapter } from './chapter'
import { fragmentOf } from './epub'

export interface PaginatorEvents {
  onChange(state: { chapter: number; page: number; pages: number }): void
  onTap(zone: 'prev' | 'next' | 'center'): void
}

type Target = number | 'end' | { fraction: number } | { fragment: string }

const SHADOW_CSS = `
:host {
  display: block;
  position: relative;
  overflow: hidden;
  touch-action: none;
  -webkit-user-select: none;
  user-select: none;
  -webkit-touch-callout: none;
}
.content {
  box-sizing: border-box !important;
  height: var(--page-h) !important;
  width: var(--content-w) !important;
  max-width: none !important;
  margin: 0 0 0 var(--page-m) !important;
  padding: 0 !important;
  border: 0 !important;
  background: transparent !important;
  column-count: var(--cols) !important;
  column-gap: var(--gap) !important;
  column-fill: auto !important;
  font-family: var(--reading-font);
  font-size: var(--font-size);
  line-height: var(--line-height);
  color: var(--ink);
  text-align: var(--text-align);
  hyphens: var(--hyphens);
  -webkit-hyphens: var(--hyphens);
  hyphenate-limit-chars: 6 3 3;
  font-variant-ligatures: common-ligatures;
  font-kerning: normal;
  text-rendering: optimizeLegibility;
  overflow-wrap: break-word;
  orphans: 2;
  widows: 2;
  will-change: transform;
  transition: opacity 220ms ease;
}
.content.animate {
  transition: transform 300ms cubic-bezier(.25,.8,.25,1), opacity 220ms ease;
}
.content * {
  font-family: inherit !important;
  color: inherit !important;
  background-color: transparent !important;
  line-height: inherit !important;
  max-width: 100%;
}
.content p { margin-top: 0; margin-bottom: 0; text-wrap: pretty; }
.content p + p { text-indent: 1.3em; }
.content :is(h1, h2, h3, h4, h5, h6, hr, blockquote, figure, img) + p { text-indent: 0; }
.content h1, .content h2, .content h3, .content h4 {
  font-weight: 500;
  text-align: center;
  text-indent: 0;
  hyphens: manual;
  -webkit-hyphens: manual;
  text-wrap: balance;
  break-after: avoid;
  letter-spacing: .01em;
  margin: 1.4em 0 1.1em;
}
.content h1 { font-size: 1.5em; line-height: 1.25 !important; }
.content h2 { font-size: 1.3em; line-height: 1.3 !important; }
.content h3 { font-size: 1.12em; line-height: 1.35 !important; }
.content .sink { margin-top: calc(var(--page-h) * .12) !important; }
.content img, .content svg {
  display: block;
  mix-blend-mode: var(--img-blend, normal);
  max-width: 100%;
  max-height: calc(var(--page-h) - 2em);
  height: auto;
  margin: 0 auto;
  object-fit: contain;
  break-inside: avoid;
}
.content a { color: var(--accent) !important; text-decoration: none; }
.content blockquote { margin: 1em 1.2em; }
.content hr { border: 0; text-align: center; margin: 1.3em 0; }
.content hr::after { content: '⁂'; color: var(--muted); }
.content sup { line-height: 0 !important; }
.content table { border-collapse: collapse; }
.content.plate * { margin: 0 !important; padding: 0 !important; text-indent: 0 !important; }
.content.plate img, .content.plate svg {
  width: 100% !important;
  height: calc(var(--page-h) - 4px) !important;
  max-height: none !important;
  object-fit: contain;
}
.end { display: block; height: 0; }
`

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms))

export class Paginator {
  private shadow: ShadowRoot
  private publisherStyle: HTMLStyleElement
  private content!: HTMLElement
  private end!: HTMLElement
  private step = 0
  chapter = -1
  page = 0
  pages = 1
  private busy = false
  private drag: { id: number; x: number; y: number; t: number; dx: number; horizontal: boolean | null } | null = null

  constructor(
    private host: HTMLElement,
    private book: Book,
    private events: PaginatorEvents,
  ) {
    this.shadow = host.attachShadow({ mode: 'open' })
    const base = document.createElement('style')
    base.textContent = SHADOW_CSS
    this.publisherStyle = document.createElement('style')
    this.shadow.append(this.publisherStyle, base)
    this.newContent()
    host.addEventListener('pointerdown', this.onDown)
    host.addEventListener('pointermove', this.onMove)
    host.addEventListener('pointerup', this.onUp)
    host.addEventListener('pointercancel', this.onCancel)
    host.addEventListener('click', (e) => e.preventDefault())
    host.addEventListener('contextmenu', (e) => e.preventDefault())
  }

  private newContent() {
    const content = document.createElement('div')
    content.className = 'content'
    content.lang = this.book.language
    if (this.content) this.content.replaceWith(content)
    else this.shadow.append(content)
    this.content = content
  }

  private measure() {
    const { width: vw, height: vh } = this.host.getBoundingClientRect()
    const rootStyle = getComputedStyle(document.documentElement)
    const fontPx = parseFloat(rootStyle.getPropertyValue('--font-size')) || 18
    const marginScale = parseFloat(rootStyle.getPropertyValue('--margin-scale')) || 1
    const cols = vw >= 640 && vw > vh * 1.2 ? 2 : 1
    const minMargin = Math.round(Math.max(18, Math.min(vw, vh) * 0.055) * marginScale)
    const colW = Math.floor(Math.min(fontPx * 32, vw / cols - minMargin * 2))
    const gap = vw / cols - colW
    this.step = vw
    this.host.style.setProperty('--page-h', `${vh}px`)
    this.host.style.setProperty('--cols', String(cols))
    this.host.style.setProperty('--gap', `${gap}px`)
    this.host.style.setProperty('--content-w', `${cols * colW + (cols - 1) * gap}px`)
    this.host.style.setProperty('--page-m', `${gap / 2}px`)
  }

  private countPages() {
    const offset = this.end.getBoundingClientRect().left - this.content.getBoundingClientRect().left
    this.pages = Math.max(1, Math.floor((offset + 1) / this.step) + 1)
  }

  private place(animate: boolean, offset = 0) {
    this.content.classList.toggle('animate', animate)
    this.content.style.transform = `translate3d(${-this.page * this.step + offset}px,0,0)`
  }

  private emit() {
    this.events.onChange({ chapter: this.chapter, page: this.page, pages: this.pages })
  }

  private markLayout() {
    const pictures = this.content.querySelectorAll('img, svg')
    if (pictures.length === 1 && (this.content.textContent ?? '').trim().length < 30) {
      this.content.classList.add('plate')
      return
    }
    const heading = this.content.querySelector('h1, h2, h3')
    if (!heading) return
    const range = document.createRange()
    range.setStart(this.content, 0)
    range.setEndBefore(heading)
    const leadingText = range.toString().trim().length
    const leadingImages = range.cloneContents().querySelectorAll('img, svg').length
    if (leadingText < 40 && leadingImages === 0) heading.classList.add('sink')
  }

  async open(chapter: number, at: Target = 0) {
    if (this.busy) return
    this.busy = true
    try {
      const { fragment, css, bodyClass } = renderChapter(this.book, chapter)
      if (this.chapter !== -1 && this.chapter !== chapter) {
        this.content.style.opacity = '0'
        await sleep(170)
      }
      this.newContent()
      this.content.style.opacity = '0'
      if (bodyClass) this.content.classList.add(...bodyClass.split(/\s+/).filter(Boolean))
      this.publisherStyle.textContent = `@layer publisher { ${css} }`
      this.end = document.createElement('span')
      this.end.className = 'end'
      this.content.append(fragment, this.end)
      this.chapter = chapter
      this.markLayout()

      await Promise.all([
        document.fonts.ready,
        ...Array.from(this.content.querySelectorAll('img')).map((img) => img.decode().catch(() => {})),
      ])
      this.measure()
      this.page = 0
      this.place(false)
      this.countPages()
      this.page = this.resolve(at)
      this.place(false)
      requestAnimationFrame(() => (this.content.style.opacity = '1'))
      this.emit()
    } finally {
      this.busy = false
    }
  }

  private resolve(at: Target): number {
    if (at === 'end') return this.pages - 1
    if (typeof at === 'number') return Math.min(at, this.pages - 1)
    if ('fraction' in at) return Math.min(this.pages - 1, Math.round(at.fraction * this.pages))
    return this.pageOfFragment(at.fragment)
  }

  pageOfFragment(id: string): number {
    const el = this.shadow.getElementById(id) ?? this.content.querySelector(`[name="${CSS.escape(id)}"]`)
    if (!el) return 0
    const offset = el.getBoundingClientRect().left - this.content.getBoundingClientRect().left
    return Math.max(0, Math.min(this.pages - 1, Math.floor((offset + 1) / this.step)))
  }

  relayout() {
    if (this.chapter < 0 || this.busy) return
    const fraction = this.pages <= 1 ? 0 : this.page / this.pages
    this.measure()
    this.page = 0
    this.place(false)
    this.countPages()
    this.page = Math.min(this.pages - 1, Math.round(fraction * this.pages))
    this.place(false)
    this.emit()
  }

  async next() {
    if (this.busy) return
    if (this.page < this.pages - 1) {
      this.page++
      this.place(true)
      this.emit()
    } else if (this.chapter < this.book.spine.length - 1) {
      await this.open(this.chapter + 1, 0)
    } else {
      this.place(true)
    }
  }

  async prev() {
    if (this.busy) return
    if (this.page > 0) {
      this.page--
      this.place(true)
      this.emit()
    } else if (this.chapter > 0) {
      await this.open(this.chapter - 1, 'end')
    } else {
      this.place(true)
    }
  }

  async goToHref(href: string) {
    const index = this.book.spineIndex(href.split('#')[0])
    if (index < 0) return
    const frag = fragmentOf(href)
    if (index === this.chapter && frag) {
      this.page = this.pageOfFragment(frag)
      this.place(false)
      this.emit()
      return
    }
    await this.open(index, frag ? { fragment: frag } : 0)
  }

  private onDown = (e: PointerEvent) => {
    if (!e.isPrimary || (e.pointerType === 'mouse' && e.button !== 0)) return
    this.drag = { id: e.pointerId, x: e.clientX, y: e.clientY, t: performance.now(), dx: 0, horizontal: null }
  }

  private onMove = (e: PointerEvent) => {
    const d = this.drag
    if (!d || e.pointerId !== d.id || this.busy) return
    const dx = e.clientX - d.x
    const dy = e.clientY - d.y
    if (d.horizontal === null && Math.hypot(dx, dy) > 10) {
      d.horizontal = Math.abs(dx) > Math.abs(dy) * 1.2
      if (d.horizontal) {
        try {
          this.host.setPointerCapture(e.pointerId)
        } catch {}
      }
    }
    if (!d.horizontal) return
    const atStart = this.page === 0 && this.chapter === 0
    const atEnd = this.page === this.pages - 1 && this.chapter === this.book.spine.length - 1
    d.dx = (dx > 0 && atStart) || (dx < 0 && atEnd) ? dx * 0.2 : dx
    this.place(false, d.dx)
  }

  private onCancel = () => {
    if (this.drag?.horizontal) this.place(true)
    this.drag = null
  }

  private onUp = (e: PointerEvent) => {
    const d = this.drag
    this.drag = null
    if (!d || e.pointerId !== d.id) return
    if (d.horizontal) {
      const velocity = Math.abs(d.dx) / Math.max(1, performance.now() - d.t)
      const passed = Math.abs(d.dx) > this.step * 0.15 || (velocity > 0.35 && Math.abs(d.dx) > 24)
      if (passed && d.dx < 0) void this.next()
      else if (passed && d.dx > 0) void this.prev()
      else this.place(true)
      return
    }
    if (d.horizontal === false) return
    const link = e.composedPath().find((n): n is HTMLAnchorElement => n instanceof HTMLAnchorElement)
    if (link) {
      const target = link.getAttribute('data-href')
      if (target) void this.goToHref(target)
      else if (link.target === '_blank') window.open(link.href, '_blank', 'noopener')
      return
    }
    const x = e.clientX / window.innerWidth
    this.events.onTap(x < 0.3 ? 'prev' : x > 0.7 ? 'next' : 'center')
  }
}
