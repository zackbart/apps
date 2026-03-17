/**
 * Standalone Node.js HTTP server for production.
 * Wraps the TanStack Start server handler built by Vite.
 */
import 'dotenv/config'
import { createServer } from 'node:http'
import { readFile, stat } from 'node:fs/promises'
import { join, extname } from 'node:path'
import { fileURLToPath } from 'node:url'

const __dirname = fileURLToPath(new URL('.', import.meta.url))
const clientDir = join(__dirname, 'dist', 'client')

// Import the built server handler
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
  const filePath = join(clientDir, req.url)
  try {
    const fileStat = await stat(filePath)
    if (!fileStat.isFile()) return false

    const ext = extname(filePath)
    const contentType = MIME_TYPES[ext] || 'application/octet-stream'
    const data = await readFile(filePath)

    res.setHeader('Content-Type', contentType)
    if (req.url.startsWith('/assets/')) {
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
    // Try serving static files from dist/client first
    if (req.method === 'GET' || req.method === 'HEAD') {
      const served = await serveStaticFile(req, res)
      if (served) return
    }

    const protocol = req.headers['x-forwarded-proto'] ?? 'http'
    const host = req.headers.host ?? `localhost:${port}`
    const url = new URL(req.url ?? '/', `${protocol}://${host}`)

    // Build headers
    const headers = new Headers()
    for (const [key, value] of Object.entries(req.headers)) {
      if (Array.isArray(value)) {
        value.forEach((v) => headers.append(key, v))
      } else if (value) {
        headers.set(key, value)
      }
    }

    // Read body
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
      // @ts-ignore - Node.js requires duplex for streaming bodies
      duplex: body ? 'half' : undefined,
    })

    const response = await startServer.fetch(request)

    res.statusCode = response.status
    for (const [key, value] of response.headers.entries()) {
      res.setHeader(key, value)
    }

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
  console.log(`🥗 Eater server running at http://${host}:${port}`)
})
