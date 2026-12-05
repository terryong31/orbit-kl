// Prints the checkpoint QR codes and their typed passcodes.
// Usage: node scripts/checkpoint-qr.mjs [origin]   e.g. node scripts/checkpoint-qr.mjs https://192.168.1.20:3001
// The in-app scanner only reads the ?c= part, so any origin works for it; the origin matters
// only when someone scans with the phone's own camera and the link opens the site.
import { createHmac } from 'node:crypto'
import { mkdirSync, writeFileSync } from 'node:fs'
import QRCode from 'qrcode'

const ORIGIN = process.argv[2] || 'http://localhost:3001'
// Must match runtimeConfig.checkpointSecret in nuxt.config.ts
const SECRET = process.env.NUXT_CHECKPOINT_SECRET || 'orbitkl-poc-checkpoint-secret'

const CHECKPOINTS = [
  { id: 'cp-d-gate', route: 'Recommended: Gate D to Sri Petaling', n: 1, label: 'Gate D', place: 'Inside the west exit' },
  { id: 'cp-d-barat', route: 'Recommended: Gate D to Sri Petaling', n: 2, label: 'Jalan Barat', place: 'Marshal point on the walkway' },
  { id: 'cp-sp18', route: 'Recommended: Gate D to Sri Petaling', n: 3, label: 'Sri Petaling station', place: 'Entrance A, by the ticket gates' },
  { id: 'cp-c-gate', route: 'Shuttle: Gate C to Bandar Tasik Selatan', n: 1, label: 'Gate C', place: 'Inside the south exit' },
  { id: 'cp-c-bay', route: 'Shuttle: Gate C to Bandar Tasik Selatan', n: 2, label: 'Shuttle bay C', place: 'Boarding point outside Gate C' },
  { id: 'cp-sp15', route: 'Shuttle: Gate C to Bandar Tasik Selatan', n: 3, label: 'Bandar Tasik Selatan', place: 'Station entrance by the shuttle drop-off' },
  { id: 'cp-a-gate', route: 'Stay a little longer: Gate A to Bukit Jalil', n: 1, label: 'Gate A', place: 'Inside the north exit' },
  { id: 'cp-sp17', route: 'Stay a little longer: Gate A to Bukit Jalil', n: 2, label: 'Bukit Jalil station', place: 'Main entrance' },
  { id: 'cp-a-lift', route: 'Step-free: Gate A to Bukit Jalil', n: 1, label: 'Gate A lift', place: 'Step-free exit, north side' },
  { id: 'cp-sp17-oku', route: 'Step-free: Gate A to Bukit Jalil', n: 2, label: 'Bukit Jalil priority lane', place: 'Lift entrance, OKU lane' },
]

const sign = (id) => `${id}.${createHmac('sha256', SECRET).update(id).digest('base64url').slice(0, 10)}`
const short = (id) => createHmac('sha256', SECRET).update(`short:${id}`).digest('hex').slice(0, 4).toUpperCase()

const out = new URL('../checkpoint-qr/', import.meta.url)
mkdirSync(out, { recursive: true })

const rows = []
for (const c of CHECKPOINTS) {
  const code = sign(c.id)
  const link = `${ORIGIN}/scan?c=${encodeURIComponent(code)}`
  const png = await QRCode.toBuffer(link, { margin: 2, width: 800, color: { dark: '#09090b', light: '#ffffff' } })
  writeFileSync(new URL(`${c.id}.png`, out), png)
  const svg = await QRCode.toString(link, { type: 'svg', margin: 1, color: { dark: '#09090b', light: '#ffffff' } })
  rows.push({ ...c, code, link, passcode: short(c.id), svg })
}

const sheet = `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><title>OrbitKL checkpoint QR codes</title>
<style>
  body { font-family: system-ui, sans-serif; color: #18181b; margin: 32px; }
  h1 { font-size: 20px; font-weight: 500; margin: 0 }
  p.meta { color: #71717a; font-size: 13px; margin: 4px 0 24px }
  .grid { display: grid; grid-template-columns: repeat(auto-fill, minmax(240px, 1fr)); gap: 20px; }
  .card { border: 1px solid #e4e4e7; border-radius: 16px; padding: 20px; text-align: center; break-inside: avoid; }
  .route { font-size: 11px; color: #71717a; }
  .label { font-size: 17px; font-weight: 500; margin-top: 4px; }
  .place { font-size: 12px; color: #71717a; }
  .qr svg { width: 200px; height: 200px; margin: 12px auto 4px; display: block; }
  .pass { font-size: 26px; letter-spacing: 0.3em; margin-top: 4px; }
  .passlabel { font-size: 11px; color: #71717a; }
  @media print { body { margin: 12mm } .card { border-color: #d4d4d8 } }
</style></head><body>
<h1>OrbitKL checkpoint QR codes</h1>
<p class="meta">Scan in the OrbitKL page, or type the passcode under the QR. Links point to ${ORIGIN}.</p>
<div class="grid">
${rows
  .map(
    (r) => `<div class="card"><div class="route">${r.route} · checkpoint ${r.n}</div><div class="label">${r.label}</div><div class="place">${r.place}</div><div class="qr">${r.svg}</div><div class="passlabel">Passcode</div><div class="pass">${r.passcode}</div></div>`,
  )
  .join('\n')}
</div></body></html>`
writeFileSync(new URL('index.html', out), sheet)

const md = ['| Route | # | Checkpoint | Passcode | QR file |', '|---|---|---|---|---|', ...rows.map((r) => `| ${r.route} | ${r.n} | ${r.label} | \`${r.passcode}\` | ${r.id}.png |`)].join('\n')
writeFileSync(new URL('passcodes.md', out), `# OrbitKL checkpoint passcodes\n\nQR links point to ${ORIGIN}.\n\n${md}\n`)
console.log(md)
