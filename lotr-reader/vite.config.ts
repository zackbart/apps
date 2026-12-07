import { defineConfig, type Plugin } from 'vite'
import { readdirSync, readFileSync, existsSync } from 'node:fs'
import { join, extname } from 'node:path'
import { createHash } from 'node:crypto'
import { unzipSync, strFromU8 } from 'fflate'
import sharp from 'sharp'
import { cloudflare } from '@cloudflare/vite-plugin'

const PAPER = '#fbfaf6'
const HOME_LABEL = 'LOTR 1'
const ROOT = import.meta.dirname

interface Asset {
  source: Buffer | string
  type: string
}

interface FontFile {
  url: string
  weight: number
  style: 'normal' | 'italic'
}

interface Config {
  hasBook: boolean
  title: string
  author: string
  hasCover: boolean
  fonts: FontFile[]
}

const attr = (tag: string, name: string) => tag.match(new RegExp(`\\s${name}\\s*=\\s*["']([^"']*)["']`, 'i'))?.[1]

function decodeEntities(s: string) {
  return s
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;|&apos;/g, "'")
    .replace(/&#(\d+);/g, (_, n) => String.fromCodePoint(Number(n)))
}

function readBookMeta(epub: Buffer) {
  const files = unzipSync(new Uint8Array(epub))
  const container = strFromU8(files['META-INF/container.xml'])
  const opfPath = attr(container.match(/<rootfile\b[^>]*>/i)?.[0] ?? '', 'full-path') ?? ''
  const opf = strFromU8(files[opfPath])
  const dir = opfPath.includes('/') ? opfPath.slice(0, opfPath.lastIndexOf('/') + 1) : ''
  const title = decodeEntities(opf.match(/<dc:title[^>]*>([\s\S]*?)<\/dc:title>/i)?.[1]?.trim() ?? 'Untitled')
  const author = decodeEntities(opf.match(/<dc:creator[^>]*>([\s\S]*?)<\/dc:creator>/i)?.[1]?.trim() ?? '')
  const items = [...opf.matchAll(/<item\b[^>]*>/gi)].map((m) => ({
    id: attr(m[0], 'id') ?? '',
    href: attr(m[0], 'href') ?? '',
    type: attr(m[0], 'media-type') ?? '',
    props: attr(m[0], 'properties') ?? '',
  }))
  const coverMeta = [...opf.matchAll(/<meta\b[^>]*>/gi)].map((m) => m[0]).find((t) => attr(t, 'name') === 'cover')
  const coverId = coverMeta ? attr(coverMeta, 'content') : undefined
  const coverItem =
    items.find((i) => i.props.split(/\s+/).includes('cover-image')) ??
    items.find((i) => i.id === coverId) ??
    items.find((i) => /cover/i.test(i.id) && i.type.startsWith('image/'))
  const coverPath = coverItem && decodeURIComponent(dir + coverItem.href).replace(/[^/]+\/\.\.\//g, '')
  const cover = coverPath && files[coverPath] ? Buffer.from(files[coverPath]) : null
  return { title, author, cover: coverItem?.type.startsWith('image/') ? cover : null }
}

const FALLBACK_ICON = Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 512 512">
  <rect width="512" height="512" fill="${PAPER}"/>
  <path d="M256 170c-40-26-92-34-140-30v210c48-4 100 4 140 30 40-26 92-34 140-30V140c-48-4-100 4-140 30z" fill="none" stroke="#7a5c2e" stroke-width="14" stroke-linejoin="round"/>
  <path d="M256 170v210" stroke="#7a5c2e" stroke-width="14"/>
</svg>`)

async function icon(cover: Buffer | null, size: number): Promise<Buffer> {
  if (!cover) return sharp(FALLBACK_ICON).resize(size, size).png().toBuffer()
  const inner = Math.round(size * 0.78)
  const art = await sharp(cover).resize(inner, inner, { fit: 'inside' }).png().toBuffer()
  return sharp({ create: { width: size, height: size, channels: 4, background: PAPER } })
    .composite([{ input: art, gravity: 'centre' }])
    .png()
    .toBuffer()
}

function fontInfo(name: string): Omit<FontFile, 'url'> {
  const n = name.toLowerCase()
  const weight = /black|heavy/.test(n) ? 900 : /extrabold/.test(n) ? 800 : /semibold|demi/.test(n) ? 600 : /bold/.test(n) ? 700 : /medium/.test(n) ? 500 : /light/.test(n) ? 300 : 400
  return { weight, style: /italic|oblique/.test(n) ? 'italic' : 'normal' }
}

const FONT_TYPES: Record<string, string> = { '.woff2': 'font/woff2', '.woff': 'font/woff', '.otf': 'font/otf', '.ttf': 'font/ttf' }

async function collect(): Promise<{ config: Config; assets: Map<string, Asset> }> {
  const assets = new Map<string, Asset>()
  const bookDir = join(ROOT, 'book')
  const epubName = existsSync(bookDir) ? readdirSync(bookDir).find((f) => f.toLowerCase().endsWith('.epub')) : undefined
  const config: Config = { hasBook: false, title: 'Reader', author: '', hasCover: false, fonts: [] }

  let cover: Buffer | null = null
  if (epubName) {
    const epub = readFileSync(join(bookDir, epubName))
    const meta = readBookMeta(epub)
    Object.assign(config, { hasBook: true, title: meta.title, author: meta.author })
    assets.set('book.epub', { source: epub, type: 'application/epub+zip' })
    if (meta.cover) {
      cover = meta.cover
      config.hasCover = true
      assets.set('cover.jpg', { source: await sharp(cover).resize({ height: 1200, withoutEnlargement: true }).jpeg({ quality: 86 }).toBuffer(), type: 'image/jpeg' })
    }
  }

  const fontDir = join(ROOT, 'fonts')
  if (existsSync(fontDir)) {
    for (const file of readdirSync(fontDir)) {
      const type = FONT_TYPES[extname(file).toLowerCase()]
      if (!type || !/albertina/i.test(file)) continue
      const url = `fonts/${file.replace(/\s+/g, '-')}`
      assets.set(url, { source: readFileSync(join(fontDir, file)), type })
      config.fonts.push({ url: `/${url}`, ...fontInfo(file) })
    }
  }

  assets.set('icon-192.png', { source: await icon(cover, 192), type: 'image/png' })
  assets.set('icon-512.png', { source: await icon(cover, 512), type: 'image/png' })
  assets.set('apple-touch-icon.png', { source: await icon(cover, 180), type: 'image/png' })
  assets.set('manifest.webmanifest', {
    type: 'application/manifest+json',
    source: JSON.stringify(
      {
        name: config.title,
        short_name: HOME_LABEL,
        start_url: '/',
        scope: '/',
        display: 'standalone',
        orientation: 'any',
        background_color: PAPER,
        theme_color: PAPER,
        icons: [
          { src: '/icon-192.png', sizes: '192x192', type: 'image/png' },
          { src: '/icon-512.png', sizes: '512x512', type: 'image/png' },
          { src: '/icon-512.png', sizes: '512x512', type: 'image/png', purpose: 'maskable' },
        ],
      },
      null,
      2,
    ),
  })
  return { config, assets }
}

function serviceWorker(version: string, urls: string[]) {
  return `const VERSION = ${JSON.stringify(version)}
const ASSETS = ${JSON.stringify(urls)}
self.addEventListener('install', (e) => {
  e.waitUntil(caches.open(VERSION).then((c) => c.addAll(ASSETS)).then(() => self.skipWaiting()))
})
self.addEventListener('activate', (e) => {
  e.waitUntil(caches.keys().then((keys) => Promise.all(keys.filter((k) => k !== VERSION).map((k) => caches.delete(k)))).then(() => self.clients.claim()))
})
self.addEventListener('fetch', (e) => {
  const req = e.request
  if (req.method !== 'GET') return
  const url = new URL(req.url)
  if (url.origin !== location.origin) return
  const key = req.mode === 'navigate' ? '/' : url.pathname
  e.respondWith(caches.open(VERSION).then((c) => c.match(key)).then((hit) => hit || fetch(req)))
})
`
}

function reader(): Plugin {
  const virtualId = 'virtual:reader-config'
  let state: Awaited<ReturnType<typeof collect>>
  return {
    name: 'reader',
    async buildStart() {
      state = await collect()
    },
    resolveId(id) {
      if (id === virtualId) return '\0' + virtualId
    },
    load(id) {
      if (id === '\0' + virtualId) return `export default ${JSON.stringify(state.config)}`
    },
    transformIndexHtml(html) {
      const title = state.config.title.replace(/[<&]/g, (c) => (c === '<' ? '&lt;' : '&amp;'))
      return html
        .replace('<title>Reader</title>', `<title>${title}</title>\n    <meta name="apple-mobile-web-app-title" content="${HOME_LABEL}" />`)
    },
    configureServer(server) {
      server.middlewares.use((req, res, next) => {
        const asset = state?.assets.get(decodeURIComponent((req.url ?? '').split('?')[0].slice(1)))
        if (!asset) return next()
        res.setHeader('Content-Type', asset.type)
        res.end(asset.source)
      })
    },
    generateBundle(_, bundle) {
      for (const [fileName, asset] of state.assets) this.emitFile({ type: 'asset', fileName, source: asset.source })
      const hash = createHash('sha256')
      const urls = ['/']
      for (const [name, chunk] of Object.entries(bundle)) {
        if (name.endsWith('.woff') || name.endsWith('.map')) continue
        urls.push(`/${name}`)
        hash.update(name)
        hash.update(chunk.type === 'chunk' ? chunk.code : chunk.source)
      }
      for (const [name, asset] of state.assets) {
        if (!urls.includes(`/${name}`)) urls.push(`/${name}`)
        hash.update(asset.source)
      }
      this.emitFile({ type: 'asset', fileName: 'sw.js', source: serviceWorker(hash.digest('hex').slice(0, 16), urls) })
    },
  }
}

export default defineConfig({
  plugins: [reader(), cloudflare()],
  build: { assetsInlineLimit: 0, target: 'es2022' },
})
