// Email the voucher. The email is mocked: it goes to the server log and the voucher shows on screen.
export default defineEventHandler(async (event) => {
  const j = requireJourney(event)
  const { email } = await readBody<{ email: string }>(event)
  const clean = (email || '').trim().toLowerCase()
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(clean)) throw createError({ statusCode: 400, statusMessage: 'Check the email address.' })
  if (j.status === 'claimed') return publicJourney(j)
  if (j.status !== 'complete') throw createError({ statusCode: 409, statusMessage: 'Scan every checkpoint first.' })
  if (emailsUsed.has(clean)) throw createError({ statusCode: 409, statusMessage: 'This email already has a voucher for tonight.' })

  emailsUsed.add(clean)
  j.email = clean
  j.voucherCode = `OKL-${newId(3).toUpperCase().replace(/[^A-Z0-9]/g, 'X')}-${newId(3).toUpperCase().replace(/[^A-Z0-9]/g, 'X')}`
  j.status = 'claimed'
  console.log(`[voucher] ${j.option.voucher?.value} ${j.voucherCode} -> ${clean}`)
  return publicJourney(j)
})
