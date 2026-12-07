import { unzipSync, strFromU8 } from 'fflate'

export interface TocItem {
  label: string
  href: string
  children: TocItem[]
}

export interface SpineItem {
  href: string
  mediaType: string
}

export interface Book {
  id: string
  title: string
  author: string
  language: string
  spine: SpineItem[]
  toc: TocItem[]
  coverUrl: string | null
  text(path: string): string | null
  url(path: string): string | null
  spineIndex(path: string): number
}

const MIME_BY_EXT: Record<string, string> = {
  jpg: 'image/jpeg',
  jpeg: 'image/jpeg',
  png: 'image/png',
  gif: 'image/gif',
  svg: 'image/svg+xml',
  webp: 'image/webp',
  css: 'text/css',
  xhtml: 'application/xhtml+xml',
  html: 'text/html',
}

export function resolvePath(base: string, rel: string): string {
  const [pathPart] = rel.split('#')
  if (!pathPart) return base
  const decoded = safeDecode(pathPart)
  const stack = decoded.startsWith('/') ? [] : base.split('/').slice(0, -1)
  for (const seg of decoded.split('/')) {
    if (seg === '..') stack.pop()
    else if (seg && seg !== '.') stack.push(seg)
  }
  return stack.join('/')
}

export function fragmentOf(href: string): string | null {
  const i = href.indexOf('#')
  return i === -1 ? null : safeDecode(href.slice(i + 1))
}

function safeDecode(s: string): string {
  try {
    return decodeURIComponent(s)
  } catch {
    return s
  }
}

function parseXml(source: string): Document {
  return new DOMParser().parseFromString(source, 'application/xml')
}

function all(root: ParentNode & Element | Document, name: string): Element[] {
  return Array.from(root.getElementsByTagNameNS('*', name))
}

function first(root: Element | Document, name: string): Element | null {
  return root.getElementsByTagNameNS('*', name)[0] ?? null
}

export function parseEpub(data: Uint8Array): Book {
  const files = unzipSync(data)
  const lowerIndex = new Map(Object.keys(files).map((k) => [k.toLowerCase(), k]))
  const raw = (path: string) => files[path] ?? files[lowerIndex.get(path.toLowerCase()) ?? '']
  const text = (path: string) => {
    const bytes = raw(path)
    return bytes ? strFromU8(bytes) : null
  }

  const container = text('META-INF/container.xml')
  if (!container) throw new Error('Not an EPUB: missing container.xml')
  const opfPath = first(parseXml(container), 'rootfile')?.getAttribute('full-path')
  if (!opfPath) throw new Error('Not an EPUB: no package document')
  const opfText = text(opfPath)
  if (!opfText) throw new Error('Not an EPUB: package document missing')
  const opf = parseXml(opfText)

  const manifest = new Map<string, { href: string; mediaType: string; properties: string }>()
  for (const item of all(opf, 'item')) {
    const id = item.getAttribute('id')
    const href = item.getAttribute('href')
    if (!id || !href) continue
    manifest.set(id, {
      href: resolvePath(opfPath, href),
      mediaType: item.getAttribute('media-type') ?? '',
      properties: item.getAttribute('properties') ?? '',
    })
  }
  const mediaTypeByPath = new Map([...manifest.values()].map((m) => [m.href, m.mediaType]))

  const spineEl = first(opf, 'spine')
  const spine: SpineItem[] = all(opf, 'itemref')
    .filter((ref) => ref.getAttribute('linear') !== 'no')
    .map((ref) => manifest.get(ref.getAttribute('idref') ?? ''))
    .filter((m): m is NonNullable<typeof m> => !!m)
    .map((m) => ({ href: m.href, mediaType: m.mediaType }))

  const title = first(opf, 'title')?.textContent?.trim() || 'Untitled'
  const author = first(opf, 'creator')?.textContent?.trim() || ''
  const language = first(opf, 'language')?.textContent?.trim() || 'en'
  const identifier = first(opf, 'identifier')?.textContent?.trim() || `${title}|${author}`

  const blobUrls = new Map<string, string>()
  const url = (path: string) => {
    const cached = blobUrls.get(path)
    if (cached) return cached
    const bytes = raw(path)
    if (!bytes) return null
    const ext = path.split('.').pop()?.toLowerCase() ?? ''
    const type = mediaTypeByPath.get(path) || MIME_BY_EXT[ext] || 'application/octet-stream'
    const made = URL.createObjectURL(new Blob([bytes as Uint8Array<ArrayBuffer>], { type }))
    blobUrls.set(path, made)
    return made
  }

  const coverItem =
    [...manifest.values()].find((m) => m.properties.split(/\s+/).includes('cover-image')) ??
    manifest.get(
      all(opf, 'meta').find((m) => m.getAttribute('name') === 'cover')?.getAttribute('content') ?? '',
    ) ??
    [...manifest.entries()].find(([id, m]) => /cover/i.test(id) && m.mediaType.startsWith('image/'))?.[1]
  const coverUrl = coverItem?.mediaType.startsWith('image/') ? url(coverItem.href) : null

  const navItem = [...manifest.values()].find((m) => m.properties.split(/\s+/).includes('nav'))
  const ncxItem = manifest.get(spineEl?.getAttribute('toc') ?? '') ??
    [...manifest.values()].find((m) => m.mediaType === 'application/x-dtbncx+xml')
  let toc: TocItem[] = []
  if (navItem) toc = parseNav(navItem.href, text(navItem.href))
  if (!toc.length && ncxItem) toc = parseNcx(ncxItem.href, text(ncxItem.href))

  const spineIndexByPath = new Map(spine.map((s, i) => [s.href, i]))

  return {
    id: identifier,
    title,
    author,
    language,
    spine,
    toc,
    coverUrl,
    text,
    url,
    spineIndex: (path) => spineIndexByPath.get(path) ?? -1,
  }
}

function parseNav(navPath: string, source: string | null): TocItem[] {
  if (!source) return []
  const doc = parseXml(source)
  const navs = all(doc, 'nav')
  const tocNav =
    navs.find((n) => (n.getAttributeNS('http://www.idpf.org/2007/ops', 'type') ?? n.getAttribute('epub:type')) === 'toc') ??
    navs[0]
  const ol = tocNav && Array.from(tocNav.children).find((c) => c.localName === 'ol')
  if (!ol) return []
  const walk = (list: Element): TocItem[] =>
    Array.from(list.children)
      .filter((li) => li.localName === 'li')
      .map((li) => {
        const a = Array.from(li.children).find((c) => c.localName === 'a' || c.localName === 'span')
        const sub = Array.from(li.children).find((c) => c.localName === 'ol')
        const href = a?.getAttribute('href')
        return {
          label: a?.textContent?.replace(/\s+/g, ' ').trim() ?? '',
          href: href ? joinHref(navPath, href) : '',
          children: sub ? walk(sub) : [],
        }
      })
      .filter((t) => t.label)
  return walk(ol)
}

function parseNcx(ncxPath: string, source: string | null): TocItem[] {
  if (!source) return []
  const doc = parseXml(source)
  const navMap = first(doc, 'navMap')
  if (!navMap) return []
  const walk = (parent: Element): TocItem[] =>
    Array.from(parent.children)
      .filter((c) => c.localName === 'navPoint')
      .map((point) => {
        const label = first(point, 'text')?.textContent?.replace(/\s+/g, ' ').trim() ?? ''
        const src = first(point, 'content')?.getAttribute('src') ?? ''
        return { label, href: src ? joinHref(ncxPath, src) : '', children: walk(point) }
      })
      .filter((t) => t.label)
  return walk(navMap)
}

function joinHref(base: string, href: string): string {
  const frag = fragmentOf(href)
  const path = resolvePath(base, href)
  return frag ? `${path}#${frag}` : path
}
