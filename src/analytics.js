'use strict'

/**
 * Sprint 3 — UTM e eventos GA4 (Measurement Protocol).
 *
 * Regras:
 *  - GA4_DRY_RUN=true (default): nenhum dado sai daqui. Retorna o payload que
 *    seria enviado, para auditoria e testes.
 *  - Fora do dry-run, exige GA4_MEASUREMENT_ID e GA4_API_SECRET (env).
 *  - O api_secret vai na query do endpoint oficial do Google (contrato do MP);
 *    nunca em log, nunca no frontend.
 */

const ALLOWED_EVENTS = new Set(['view_item', 'view_item_list', 'search', 'generate_lead'])

const LOCAL_HOSTS = new Set(['localhost', '127.0.0.1', '[::1]'])

/** Monta URL com UTMs. URLs públicas exigem HTTPS (localhost aceita HTTP). */
function buildUtm({ url, source, medium, campaign, content, term } = {}) {
  if (!url || typeof url !== 'string') throw new Error('Informe a URL de destino.')
  let u
  try { u = new URL(url) } catch { throw new Error('URL de destino inválida.') }
  if (!['http:', 'https:'].includes(u.protocol)) throw new Error('Esquema de URL não suportado.')
  if (u.protocol === 'http:' && !LOCAL_HOSTS.has(u.hostname)) {
    throw new Error('URLs públicas precisam ser HTTPS. HTTP é aceito apenas para localhost.')
  }
  const set = (k, v) => { if (v) u.searchParams.set('utm_' + k, String(v).slice(0, 120)) }
  set('source', source)
  set('medium', medium)
  set('campaign', campaign)
  set('content', content)
  set('term', term)
  return { url: u.toString(), params: Object.fromEntries(u.searchParams) }
}

/** Valida e envia eventos para o GA4 Measurement Protocol. */
async function sendGa4Event({ clientId, events } = {}, config = {}) {
  if (!clientId) throw new Error('Informe clientId (identificador do cliente GA4).')
  if (!Array.isArray(events) || events.length === 0) throw new Error('Informe events (array não vazio).')
  for (const e of events) {
    if (!e || !ALLOWED_EVENTS.has(e.name)) {
      throw new Error(`Evento não permitido: ${e && e.name}. Permitidos: ${[...ALLOWED_EVENTS].join(', ')}.`)
    }
  }
  const dryRun = config.dryRun !== undefined
    ? Boolean(config.dryRun)
    : (process.env.GA4_DRY_RUN ?? 'true') !== 'false'
  const measurementId = config.measurementId || process.env.GA4_MEASUREMENT_ID || ''
  const apiSecret = config.apiSecret || process.env.GA4_API_SECRET || ''
  if (!dryRun && (!measurementId || !apiSecret)) {
    throw new Error('Fora do dry-run, configure GA4_MEASUREMENT_ID e GA4_API_SECRET no ambiente.')
  }
  const payload = { client_id: clientId, events }
  if (dryRun) return { dryRun: true, wouldSend: payload, endpoint: 'https://www.google-analytics.com/mp/collect' }
  const fetchImpl = config.fetchImpl || global.fetch
  const url = `https://www.google-analytics.com/mp/collect?measurement_id=${encodeURIComponent(measurementId)}&api_secret=${encodeURIComponent(apiSecret)}`
  const res = await fetchImpl(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
    signal: AbortSignal.timeout(10000),
  })
  if (!res.ok) throw new Error(`GA4 respondeu HTTP ${res.status}. Confira measurement_id e api_secret.`)
  return { dryRun: false, status: res.status }
}

module.exports = { buildUtm, sendGa4Event, ALLOWED_EVENTS }
