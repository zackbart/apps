/**
 * Production HTTP server for the TanStack Start web app.
 * Serves static files from dist/client/ and forwards all other
 * requests to the TanStack Start SSR handler.
 */
import { createServer } from 'node:http'
import { readFile, stat } from 'node:fs/promises'
import { join, extname } from 'node:path'
import { fileURLToPath } from 'node:url'

const __dirname = fileURLToPath(new URL('.', import.meta.url))
const clientDir = join(__dirname, 'dist', 'client')

const { default: startServer } = await import('./dist/server/server.js')

const port = parseInt(process.env.PORT ?? '3000', 10)
const host = process.env.HOST ?? '0.0.0.0'

const MIME_TYPES = {
  '.html': 'text/html',
  '.js': 'application/javascript',
  '.css': 'text/css',
  '.json': 'application/json',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.gif': 'image/gif',
  '.svg': 'image/svg+xml',
  '.ico': 'image/x-icon',
  '.woff': 'font/woff',
  '.woff2': 'font/woff2',
}

async function serveStaticFile(req, res) {
  // Strip query strings — req.url can be "/assets/style.css?v=1"
  const pathname = new URL(req.url, 'http://localhost').pathname
  const filePath = join(clientDir, pathname)
  try {
    const fileStat = await stat(filePath)
    if (!fileStat.isFile()) return false

    const ext = extname(filePath)
    const contentType = MIME_TYPES[ext] || 'application/octet-stream'
    const data = await readFile(filePath)

    res.setHeader('Content-Type', contentType)
    if (pathname.startsWith('/assets/')) {
      res.setHeader('Cache-Control', 'public, max-age=31536000, immutable')
    }
    res.statusCode = 200
    res.end(data)
    return true
  } catch {
    return false
  }
}

const server = createServer(async (req, res) => {
  try {
    if (req.method === 'GET' || req.method === 'HEAD') {
      const served = await serveStaticFile(req, res)
      if (served) return
    }

    const protocol = req.headers['x-forwarded-proto'] ?? 'http'
    const hostHeader = req.headers.host ?? `localhost:${port}`
    const url = new URL(req.url ?? '/', `${protocol}://${hostHeader}`)

    const headers = new Headers()
    for (const [key, value] of Object.entries(req.headers)) {
      if (Array.isArray(value)) {
        value.forEach((v) => headers.append(key, v))
      } else if (value) {
        headers.set(key, value)
      }
    }

    let body = undefined
    if (req.method !== 'GET' && req.method !== 'HEAD') {
      const chunks = []
      for await (const chunk of req) {
        chunks.push(chunk)
      }
      if (chunks.length > 0) {
        body = Buffer.concat(chunks)
      }
    }

    const request = new Request(url, {
      method: req.method,
      headers,
      body,
      duplex: body ? 'half' : undefined,
    })

    const response = await startServer.fetch(request)

    res.statusCode = response.status
    for (const [key, value] of response.headers.entries()) {
      res.setHeader(key, value)
    }
    // Allow Firebase signInWithPopup to close the auth popup window
    res.setHeader('Cross-Origin-Opener-Policy', 'same-origin-allow-popups')

    if (response.body) {
      const reader = response.body.getReader()
      res.on('close', () => reader.cancel())
      try {
        while (true) {
          const { done, value } = await reader.read()
          if (done) break
          res.write(value)
        }
      } finally {
        res.end()
      }
    } else {
      res.end()
    }
  } catch (err) {
    console.error('Request error:', err)
    if (!res.headersSent) {
      res.statusCode = 500
      res.setHeader('Content-Type', 'text/plain')
      res.end('Internal Server Error')
    }
  }
})

server.listen(port, host, () => {
  console.log(`🥗 Eater web running at http://${host}:${port}`)
})
