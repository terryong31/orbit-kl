import QRCode from 'qrcode'

// Printable checkpoint codes for testing at a desk
export default defineEventHandler(async (event) => {
  const origin = getRequestURL(event).origin
  const list = await Promise.all(
    allCheckpoints().map(async (c) => {
      const code = signCheckpoint(c.id)
      const link = `${origin}/scan?c=${encodeURIComponent(code)}`
      return { ...c, code, short: shortCode(c.id), link, qr: await QRCode.toDataURL(link, { margin: 1, width: 360, color: { dark: '#09090b', light: '#ffffff' } }) }
    }),
  )
  return { checkpoints: list, clock: clockAt(nightMinute()), minute: Math.round(nightMinute()), speed: clockSpeed() }
})
