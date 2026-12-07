import type { Book } from './epub'
import { renderChapter } from './chapter'
import { fragmentOf } from './epub'

export interface Position {
  chapter: number
  fraction: number
}

export interface PaginatorEvents {
  onChange(state: { chapter: number; page: number; pages: number }): void
  onTap(zone: 'prev' | 'next' | 'center'): void
}

const SHADOW_CSS = `
:host { display: block; position: relative; overflow: hidden; touch-action: none; }
.content {
  box-sizing: border-box;
  height: var(--page-h);
  width: var(--col-w);
  margin-left: var(--page-m);
  column-width: var(--col-w);
  column-gap: calc(var(--page-m) * 2);
  column-fill: auto;
  font-family: var(--reading-font);
  font-size: var(--font-size);
  line-height: var(--line-height);
  color: var(--ink);
  text-align: var(--text-align);
  hyphens: var(--hyphens);
  -webkit-hyphens: var(--hyphens);
  font-variant-ligatures: common-ligatures;
  font-kerning: normal;
  text-rendering: optimizeLegibility;
  overflow-wrap: break-word;
  orphans: 2;
  widows: 2;
  will-change: transform;
}
.content.animate { transition: transform 320ms cubic-bezier(.2,.7,.2,1); }
.content.fade { transition: opacity 180ms ease; opacity: 0; }
.content * {
  font-family: inherit !important;
  color: inherit !important;
  background-color: transparent !important;
  line-height: inherit !important;
  max-width: 100%;
}
.content p { margin-top: 0; margin-bottom: 0; }
.content p + p { text-indent: 1.4em; }
.content h1, .content h2, .content h3, .content h4 {
  font-weight: 500;
  text-align: center;
  text-indent: 0;
  hyphens: manual;
  break-after: avoid;
  letter-spacing: .01em;
  margin: 1.6em 0 1.2em;
}
.content h1 { font-size: 1.6em; line-height: 1.25 !important; }
.content h2 { font-size: 1.35em; line-height: 1.3 !important; }
.content h3 { font-size: 1.15em; }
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
.content blockquote { margin: 1em 1.4em; font-style: italic; }
.content hr { border: 0; text-align: center; margin: 1.4em 0; }
.content hr::after { content: '⁂'; color: var(--muted); }
.content sup { line-height: 0 !important; }
.content table { border-collapse: collapse; }
.end { display: block; height: 0; }
`

export class Paginator {
  private shadow: ShadowRoot
  private publisherStyle: HTMLStyleElement
  private content!: HTMLElement
  private end!: HTMLElement
  private step = 0
  chapter = -1
  page = 0
  pages = 1
  private drag: { x: number; y: number; t: number; dx: number; horizontal: boolean | null } | null = null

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
    host.addEventListener('pointercancel', () => this.snap())
    host.addEventListener('click', (e) => e.preventDefault())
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
    const rect = this.host.getBoundingClientRect()
    const vw = rect.width
    const vh = rect.height
    const fontPx = parseFloat(getComputedStyle(document.documentElement).getPropertyValue('--font-size')) || 19
    const marginScale = parseFloat(getComputedStyle(document.documentElement).getPropertyValue('--margin-scale')) || 1
    const measure = fontPx * 34
    const minMargin = Math.round(Math.max(20, vw * 0.06) * marginScale)
    const colW = Math.min(measure, vw - minMargin * 2)
    const margin = (vw - colW) / 2
    this.step = vw
    this.host.style.setProperty('--page-h', `${vh}px`)
    this.host.style.setProperty('--col-w', `${colW}px`)
    this.host.style.setProperty('--page-m', `${margin}px`)
  }

  private countPages() {
    const contentLeft = this.content.getBoundingClientRect().left
    const endLeft = this.end.getBoundingClientRect().left
    this.pages = Math.max(1, Math.floor((endLeft - contentLeft + 1) / this.step) + 1)
  }

  private place(animate: boolean, offset = 0) {
    this.content.classList.toggle('animate', animate)
    this.content.style.transform = `translate3d(${-this.page * this.step + offset}px,0,0)`
  }

  private emit() {
    this.events.onChange({ chapter: this.chapter, page: this.page, pages: this.pages })
  }

  async open(chapter: number, at: number | 'end' | { fraction: number } | { fragment: string } = 0) {
    const { fragment, css, bodyClass } = renderChapter(this.book, chapter)
    const fading = this.chapter !== -1 && this.chapter !== chapter
    if (fading) {
      this.content.classList.add('fade')
      await new Promise((r) => setTimeout(r, 140))
    }
    this.newContent()
    if (bodyClass) this.content.classList.add(...bodyClass.split(/\s+/).filter(Boolean))
    this.publisherStyle.textContent = `@layer publisher { ${css} }`
    this.end = document.createElement('span')
    this.end.className = 'end'
    this.content.append(fragment, this.end)
    this.chapter = chapter
    this.content.style.opacity = '0'

    await Promise.all([
      document.fonts.ready,
      ...Array.from(this.content.querySelectorAll('img')).map((img) => img.decode().catch(() => {})),
    ])
    this.measure()
    this.page = 0
    this.place(false)
    this.countPages()

    if (at === 'end') this.page = this.pages - 1
    else if (typeof at === 'number') this.page = Math.min(at, this.pages - 1)
    else if ('fraction' in at) this.page = Math.min(this.pages - 1, Math.round(at.fraction * this.pages))
    else this.page = this.pageOfFragment(at.fragment)
    this.place(false)
    requestAnimationFrame(() => {
      this.content.style.transition = 'opacity 200ms ease'
      this.content.style.opacity = '1'
    })
    this.emit()
  }

  pageOfFragment(id: string): number {
    const el = this.shadow.getElementById(id) ?? this.content.querySelector(`[name="${CSS.escape(id)}"]`)
    if (!el) return 0
    const offset = el.getBoundingClientRect().left - this.content.getBoundingClientRect().left
    return Math.max(0, Math.min(this.pages - 1, Math.floor((offset + 1) / this.step)))
  }

  get fraction(): number {
    return this.pages <= 1 ? 0 : this.page / this.pages
  }

  async relayout() {
    if (this.chapter < 0) return
    const fraction = this.fraction
    this.measure()
    this.page = 0
    this.place(false)
    this.countPages()
    this.page = Math.min(this.pages - 1, Math.round(fraction * this.pages))
    this.place(false)
    this.emit()
  }

  async next() {
    if (this.page < this.pages - 1) {
      this.page++
      this.place(true)
      this.emit()
    } else if (this.chapter < this.book.spine.length - 1) {
      await this.open(this.chapter + 1, 0)
    } else {
      this.snap()
    }
  }

  async prev() {
    if (this.page > 0) {
      this.page--
      this.place(true)
      this.emit()
    } else if (this.chapter > 0) {
      await this.open(this.chapter - 1, 'end')
    } else {
      this.snap()
    }
  }

  async goToHref(href: string) {
    const path = href.split('#')[0]
    const index = this.book.spineIndex(path)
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

  private snap() {
    this.drag = null
    this.place(true)
  }

  private onDown = (e: PointerEvent) => {
    if (e.pointerType === 'mouse' && e.button !== 0) return
    this.drag = { x: e.clientX, y: e.clientY, t: performance.now(), dx: 0, horizontal: null }
  }

  private onMove = (e: PointerEvent) => {
    const d = this.drag
    if (!d) return
    const dx = e.clientX - d.x
    const dy = e.clientY - d.y
    if (d.horizontal === null && Math.hypot(dx, dy) > 8) {
      d.horizontal = Math.abs(dx) > Math.abs(dy)
      if (d.horizontal) this.host.setPointerCapture(e.pointerId)
    }
    if (!d.horizontal) return
    const atStart = this.page === 0 && this.chapter === 0
    const atEnd = this.page === this.pages - 1 && this.chapter === this.book.spine.length - 1
    const resist = (dx > 0 && atStart) || (dx < 0 && atEnd) ? 0.25 : 1
    d.dx = dx * resist
    this.place(false, d.dx)
  }

  private onUp = (e: PointerEvent) => {
    const d = this.drag
    this.drag = null
    if (!d) return
    if (d.horizontal) {
      const velocity = Math.abs(d.dx) / Math.max(1, performance.now() - d.t)
      const passed = Math.abs(d.dx) > this.step * 0.18 || velocity > 0.45
      if (passed && d.dx < 0) void this.next()
      else if (passed && d.dx > 0) void this.prev()
      else this.place(true)
      return
    }
    if (d.horizontal === false) return
    const selection = this.shadow.getSelection?.() ?? document.getSelection()
    if (selection && !selection.isCollapsed) return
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

declare global {
  interface ShadowRoot {
    getSelection?(): Selection | null
  }
}
