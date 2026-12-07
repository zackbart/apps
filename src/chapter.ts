import DOMPurify from 'dompurify'
import { type Book, resolvePath, fragmentOf } from './epub'

export interface RenderedChapter {
  fragment: DocumentFragment
  css: string
  bodyClass: string
}

const FORBID_TAGS = ['script', 'style', 'link', 'iframe', 'form', 'input', 'button', 'object', 'embed', 'audio', 'video', 'meta', 'base']

function parseChapter(source: string): Document {
  const xhtml = new DOMParser().parseFromString(source, 'application/xhtml+xml')
  if (!xhtml.getElementsByTagName('parsererror').length) return xhtml
  return new DOMParser().parseFromString(source, 'text/html')
}

function cleanCss(css: string): string {
  return css
    .replace(/\/\*[\s\S]*?\*\//g, '')
    .replace(/@import[^;]*;/gi, '')
    .replace(/@font-face\s*{[^}]*}/gi, '')
    .replace(/url\([^)]*\)/gi, 'none')
    .replace(/(^|[\s,}>+~])(html|body)(?=[\s,{.#:[>+~])/gi, '$1.content')
}

export function renderChapter(book: Book, index: number): RenderedChapter {
  const path = book.spine[index].href
  const doc = parseChapter(book.text(path) ?? '')

  const css = Array.from(doc.querySelectorAll('link, style'))
    .map((el) => {
      if (el.localName === 'style') return el.textContent ?? ''
      if (!/stylesheet/i.test(el.getAttribute('rel') ?? '')) return ''
      const href = el.getAttribute('href')
      return href ? book.text(resolvePath(path, href)) ?? '' : ''
    })
    .map(cleanCss)
    .join('\n')

  const body = doc.querySelector('body') ?? doc.documentElement
  const fragment =
    DOMPurify.sanitize(body.innerHTML, { RETURN_DOM_FRAGMENT: true, FORBID_TAGS }) ?? document.createDocumentFragment()

  for (const img of fragment.querySelectorAll('img[src]')) {
    img.setAttribute('src', book.url(resolvePath(path, img.getAttribute('src')!)) ?? '')
    img.setAttribute('decoding', 'async')
  }
  for (const image of fragment.querySelectorAll('image')) {
    const href = image.getAttribute('href') ?? image.getAttributeNS('http://www.w3.org/1999/xlink', 'href')
    if (href) image.setAttribute('href', book.url(resolvePath(path, href)) ?? '')
  }
  for (const a of fragment.querySelectorAll('a[href]')) {
    const href = a.getAttribute('href')!
    if (/^[a-z][a-z0-9+.-]*:/i.test(href)) {
      a.setAttribute('target', '_blank')
      a.setAttribute('rel', 'noopener noreferrer')
      continue
    }
    const frag = fragmentOf(href)
    const target = href.startsWith('#') ? path : resolvePath(path, href)
    a.setAttribute('data-href', frag ? `${target}#${frag}` : target)
    a.setAttribute('href', '#')
  }

  return { fragment, css, bodyClass: body.getAttribute('class') ?? '' }
}
