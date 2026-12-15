'use strict'
const crypto = require('node:crypto')

/**
 * Sprint 3 — Catálogo e conteúdo.
 *
 * Princípio central: um criativo só pode conter fatos da versão APROVADA do imóvel.
 * Nada de alegações promocionais ou números inventados — validateCaption() reprova
 * qualquer número que não exista nos fatos e qualquer termo de pressão comercial.
 */

const FORBIDDEN_TERMS = [
  'imperdível', 'imperdivel', 'urgente', 'promoção', 'promocao',
  'oportunidade única', 'oportunidade unica', 'última unidade', 'ultima unidade',
  'melhor preço', 'melhor preco', 'garantido', 'aproveite',
]

const esc = s => String(s ?? '')
  .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
  .replace(/"/g, '&quot;').replace(/'/g, '&#39;')

const digits = s => String(s ?? '').replace(/\D/g, '')

const fmtBRL = v => Number(v).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL', maximumFractionDigits: 0 })

/** '2026-12-14' → '14/12/2026' (sem depender de fuso) */
const fmtDate = iso => {
  const m = String(iso || '').slice(0, 10).match(/^(\d{4})-(\d{2})-(\d{2})$/)
  return m ? `${m[3]}/${m[2]}/${m[1]}` : null
}

/**
 * Fatos canônicos do imóvel: apenas campos liberados, mídia autorizada e
 * a versão aprovada. O digest (factsVersion) muda se QUALQUER fato mudar.
 */
function buildFacts(property, version, media = []) {
  const vf = (version && version.facts) || {}
  const cd = version?.conference_date ? String(version.conference_date).slice(0, 10) : null
  const facts = {
    ref: property.ref,
    type: property.type,
    area: property.area,
    city: property.city,
    uf: property.uf,
    status: property.status,
    price: property.price ?? null,
    beds: vf.beds ?? null,
    fee: vf.fee ?? null,
    elevator: vf.elevator ?? null,
    garage: vf.garage ?? null,
    conferenceDate: cd,
    photos: (Array.isArray(media) ? media : []).filter(m => m.authorized).map(m => m.url),
  }
  const factsVersion = 'v1_' + crypto.createHash('sha256').update(JSON.stringify(facts)).digest('hex').slice(0, 12)
  return { facts, factsVersion }
}

/** Gerador determinístico: cada frase vem de um fato. Sem IA, sem invenção. */
function generateCaption({ facts }) {
  const used = []
  const lines = []
  lines.push(`${facts.type} em ${facts.area} · ${facts.city}/${facts.uf}`)
  used.push('type', 'area', 'city', 'uf')
  if (facts.price != null) { lines.push(fmtBRL(facts.price)); used.push('price') }
  if (facts.fee != null) { lines.push(`Condomínio ${fmtBRL(facts.fee)}/mês`); used.push('fee') }
  if (facts.beds != null) { lines.push(`${facts.beds} quarto(s)`); used.push('beds') }
  if (facts.elevator === 'sim') { lines.push('Elevador'); used.push('elevator') }
  if (facts.garage === 'sim') { lines.push('Vaga de garagem'); used.push('garage') }
  lines.push(`Referência ${facts.ref}`)
  used.push('ref')
  const cd = facts.conferenceDate ? fmtDate(facts.conferenceDate) : null
  if (cd) { lines.push(`Conferido em ${cd}. Valores e disponibilidade sujeitos a confirmação.`); used.push('conferenceDate') }
  else { lines.push('Valores e disponibilidade sujeitos a confirmação.') }
  const caption = lines.join('\n')
  const captionVersion = 'c1_' + crypto.createHash('sha256').update(caption).digest('hex').slice(0, 8)
  return { caption, captionVersion, factsUsed: [...new Set(used)] }
}

/**
 * Valida que a legenda contém somente fatos da versão:
 *  - nenhum termo promocional da lista de bloqueio;
 *  - nenhum número que não derive de price/fee/beds/data/ref.
 */
function validateCaption(caption, facts) {
  const problems = []
  const t = String(caption || '').toLowerCase()
  for (const w of FORBIDDEN_TERMS) {
    if (t.includes(w)) problems.push(`Termo promocional não suportado por fatos: "${w}".`)
  }
  const allowed = new Set()
  if (facts.price != null) { allowed.add(String(facts.price)); allowed.add(digits(fmtBRL(facts.price))) }
  if (facts.fee != null) { allowed.add(String(facts.fee)); allowed.add(digits(fmtBRL(facts.fee))) }
  if (facts.beds != null) allowed.add(String(facts.beds))
  if (facts.conferenceDate) {
    const [y, m, d] = String(facts.conferenceDate).slice(0, 10).split('-')
    for (const x of [y, m, d]) if (x) allowed.add(x)
  }
  if (facts.ref) allowed.add(digits(facts.ref))
  // grupos numéricos (aceita separadores de milhar: "1.500.000" → "1500000")
  const groups = String(caption || '').match(/[\d.,]+/g) || []
  for (const g of groups) {
    const d = g.replace(/[.,]/g, '')
    if (!d) continue
    if (allowed.has(d) || allowed.has(g)) continue
    problems.push(`Número "${g}" não consta nos fatos da versão.`)
  }
  return { ok: problems.length === 0, problems }
}

/**
 * Landing page pública com SEO/Open Graph — apenas fatos da versão aprovada.
 * Todo campo dinâmico é escapado (sem XSS via bairro/nome).
 */
function renderLanding({ tenantName, facts, factsVersion, caption }) {
  const title = `${facts.type} em ${facts.area} · ${facts.city}/${facts.uf}`
  const desc = caption.split('\n').slice(0, 3).join(' · ')
  const photo = (facts.photos && facts.photos[0]) || null
  const rows = []
  if (facts.price != null) rows.push(`Preço: ${fmtBRL(facts.price)}`)
  if (facts.fee != null) rows.push(`Condomínio: ${fmtBRL(facts.fee)}/mês`)
  if (facts.beds != null) rows.push(`${facts.beds} quarto(s)`)
  if (facts.elevator === 'sim') rows.push('Elevador')
  if (facts.garage === 'sim') rows.push('Vaga de garagem')
  rows.push(`Referência: ${facts.ref}`)
  const cd = facts.conferenceDate ? fmtDate(facts.conferenceDate) : null
  const jsonld = {
    '@context': 'https://schema.org',
    '@type': 'Product',
    name: title,
    ...(photo ? { image: [photo] } : {}),
    ...(facts.price != null ? { offers: { '@type': 'Offer', price: String(facts.price), priceCurrency: 'BRL', availability: 'https://schema.org/InStock' } } : {}),
  }
  return `<!doctype html>
<html lang="pt-BR">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${esc(title)}</title>
<meta name="description" content="${esc(desc)}">
<meta property="og:title" content="${esc(title)}">
<meta property="og:description" content="${esc(desc)}">
<meta property="og:type" content="website">
${photo ? `<meta property="og:image" content="${esc(photo)}">` : ''}
<script type="application/ld+json">${esc(JSON.stringify(jsonld))}</script>
<style>body{font-family:system-ui,sans-serif;max-width:640px;margin:2rem auto;padding:0 1rem;color:#16212e}ul{line-height:1.8}footer{margin-top:2rem;color:#5a6b7e;font-size:.85rem}</style>
</head>
<body>
<h1>${esc(title)}</h1>
<ul>${rows.map(r => `<li>${esc(r)}</li>`).join('')}</ul>
${caption.split('\n').map(l => `<p>${esc(l)}</p>`).join('\n')}
<footer>Dados da versão ${esc(factsVersion)}${cd ? ` · Conferido em ${esc(cd)}` : ''} · ${esc(tenantName || '')} · Valores e disponibilidade sujeitos a confirmação.</footer>
</body>
</html>`
}

module.exports = { buildFacts, generateCaption, validateCaption, renderLanding, FORBIDDEN_TERMS }
