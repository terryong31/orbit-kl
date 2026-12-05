// HTTPS in front of the dev server, for phones (cameras and GPS need https).
// The dev server stays on http://localhost:3001 for this Mac; phones use https://<this Mac's IP>:3443.
import { readFileSync } from 'node:fs'
import http from 'node:http'
import https from 'node:https'
import net from 'node:net'

const TARGET_PORT = 3001
const PORT = Number(process.env.PORT || 3443)
const certs = new URL('../.certs/', import.meta.url)

const server = https.createServer(
  { key: readFileSync(new URL('key.pem', certs)), cert: readFileSync(new URL('cert.pem', certs)) },
  (req, res) => {
    const upstream = http.request(
      { host: '127.0.0.1', port: TARGET_PORT, path: req.url, method: req.method, headers: { ...req.headers, host: `localhost:${TARGET_PORT}` } },
      (up) => {
        res.writeHead(up.statusCode || 502, up.headers)
        up.pipe(res)
      },
    )
    upstream.on('error', () => {
      res.writeHead(502)
      res.end('The dev server on port 3001 is not running')
    })
    req.pipe(upstream)
  },
)

// Hot reload uses websockets; pass those through too
server.on('upgrade', (req, socket, head) => {
  const up = net.connect(TARGET_PORT, '127.0.0.1', () => {
    up.write(`${req.method} ${req.url} HTTP/1.1\r\n${Object.entries(req.headers).map(([k, v]) => `${k}: ${v}`).join('\r\n')}\r\n\r\n`)
    up.write(head)
    socket.pipe(up).pipe(socket)
  })
  up.on('error', () => socket.destroy())
  socket.on('error', () => up.destroy())
})

server.listen(PORT, '0.0.0.0', () => console.log(`HTTPS proxy ready on https://0.0.0.0:${PORT} -> http://localhost:${TARGET_PORT}`))
