// Unified Node.js HTTP server that exposes the Netlify Functions as plain endpoints.
// Static frontend is served from ./public
import http from 'node:http'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

import authFn from './netlify/functions/auth.mts'
import eventsFn from './netlify/functions/events.mts'
import bookFn from './netlify/functions/book.mts'
import groupParticipantsFn from './netlify/functions/group-participants.mts'
import recordsFn from './netlify/functions/records.mts'

const __dirname = path.dirname(fileURLToPath(import.meta.url))
const PUBLIC_DIR = path.join(__dirname, 'public')
const PORT = Number(process.env.PORT || 8080)

const routes = {
  '/api/auth': authFn,
  '/api/events': eventsFn,
  '/api/book': bookFn,
  '/api/group-participants': groupParticipantsFn,
  '/api/records': recordsFn,
}

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.ico': 'image/x-icon',
}

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url || '/', `http://${req.headers.host || 'localhost'}`)

  const fn = routes[url.pathname]
  if (fn) {
    try {
      // Netlify Functions expect a Web Fetch Request; Node gives IncomingMessage.
      const declaredLength = Number(req.headers['content-length'] || 0)
      if (Number.isFinite(declaredLength) && declaredLength > 10_000) {
        req.resume()
        res.writeHead(413, { 'content-type': 'application/json' })
        res.end(JSON.stringify({ error: 'PAYLOAD_TOO_LARGE', message: 'Размер запроса превышает 10 КБ' }))
        return
      }

      const chunks = []
      let bodyLength = 0
      for await (const chunk of req) {
        bodyLength += chunk.length
        if (bodyLength > 10_000) {
          res.writeHead(413, { 'content-type': 'application/json' })
          res.end(JSON.stringify({ error: 'PAYLOAD_TOO_LARGE', message: 'Размер запроса превышает 10 КБ' }))
          return
        }
        chunks.push(chunk)
      }
      const body = Buffer.concat(chunks)

      const headers = new Headers()
      for (const [key, value] of Object.entries(req.headers)) {
        if (Array.isArray(value)) value.forEach((v) => headers.append(key, v))
        else if (value !== undefined) headers.set(key, value)
      }
      const fetchReq = new Request(`http://${req.headers.host || 'localhost'}${req.url}`, {
        method: req.method,
        headers,
        body: ['GET', 'HEAD'].includes(req.method) ? undefined : body,
      })
      const response = await fn(fetchReq)
      res.writeHead(response.status, Object.fromEntries(response.headers.entries()))
      res.end(Buffer.from(await response.arrayBuffer()))
    } catch (err) {
      console.error('[server] function error:', err)
      res.writeHead(500, { 'content-type': 'application/json' })
      res.end(JSON.stringify({ error: 'INTERNAL_ERROR', message: 'Внутренняя ошибка сервера' }))
    }
    return
  }

  // static files from public/
  let rel
  try {
    rel = decodeURIComponent(url.pathname)
  } catch {
    res.writeHead(400, { 'content-type': 'text/plain; charset=utf-8' })
    res.end('Bad request')
    return
  }
  if (rel === '/' || rel === '') rel = '/index.html'
  const filePath = path.join(PUBLIC_DIR, rel)
  if (!filePath.startsWith(PUBLIC_DIR + path.sep)) {
    res.writeHead(403); res.end('Forbidden'); return
  }
  fs.readFile(filePath, (err, data) => {
    if (err) {
      res.writeHead(404, { 'content-type': 'text/plain; charset=utf-8' })
      res.end('Not found')
      return
    }
    const headers = {
      'content-type': MIME[path.extname(filePath)] || 'application/octet-stream',
      'cache-control': 'no-cache',
      'x-content-type-options': 'nosniff',
      'referrer-policy': 'strict-origin-when-cross-origin',
    }
    res.writeHead(200, headers)
    res.end(data)
  })
})

server.listen(PORT, '0.0.0.0', () => {
  console.log(`TMA server listening on http://0.0.0.0:${PORT}`)
})
