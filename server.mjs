/**
 * Standalone Node.js HTTP server for production.
 * Wraps the TanStack Start server handler built by Vite.
 */
import { createServer } from 'node:http'
import { Readable } from 'node:stream'

// Import the built server handler
const { default: startServer } = await import('./dist/server/server.js')

const port = parseInt(process.env.PORT ?? '3000', 10)
const host = process.env.HOST ?? '0.0.0.0'

const server = createServer(async (req, res) => {
  try {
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
