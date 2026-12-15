'use strict'

/** Recursos avançados da busca: coordenadas, alertas e relatório imprimível. */

function escapeHtml(value) {
  return String(value ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#39;')
}

function validateCoordinates(latitude, longitude) {
  const lat = Number(latitude)
  const lon = Number(longitude)
  if (!Number.isFinite(lat) || lat < -90 || lat > 90) return { ok: false, error: 'latitude precisa estar entre -90 e 90.' }
  if (!Number.isFinite(lon) || lon < -180 || lon > 180) return { ok: false, error: 'longitude precisa estar entre -180 e 180.' }
  return { ok: true, latitude: Number(lat.toFixed(6)), longitude: Number(lon.toFixed(6)) }
}

function buildMapLink(latitude, longitude, zoom = 15) {
  const checked = validateCoordinates(latitude, longitude)
  if (!checked.ok) throw new Error(checked.error)
  const z = Math.max(1, Math.min(19, Number(zoom) || 15))
  return `https://www.openstreetmap.org/?mlat=${checked.latitude}&mlon=${checked.longitude}#map=${z}/${checked.latitude}/${checked.longitude}`
}

function normalizeAlertSettings(input = {}) {
  return {
    enabled: input.enabled === true,
    channel: ['internal', 'email'].includes(input.channel) ? input.channel : 'internal',
    frequency: ['immediate', 'daily', 'weekly'].includes(input.frequency) ? input.frequency : 'daily',
    minScore: Math.max(0, Math.min(100, Number(input.minScore) || 70)),
    dryRun: input.dryRun !== false,
  }
}

function renderInsightsReport({ tenantName = 'Imob Smart', generatedAt = new Date().toISOString(), insights = {}, results = [] } = {}) {
  const s = insights.summary || {}
  const rows = (results || []).map(r => `<tr><td>${escapeHtml(r.ref)}</td><td>${escapeHtml(r.area)}</td><td>${escapeHtml(r.type)}</td><td>${r.price == null ? '—' : Number(r.price).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL', maximumFractionDigits: 0 })}</td><td>${r.score == null ? '—' : `${r.score}/100`}</td><td>${r.price_per_m2 == null ? '—' : Number(r.price_per_m2).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL', maximumFractionDigits: 0 })}</td></tr>`).join('')
  const suggestions = (insights.suggestions || []).map(x => `<li>${escapeHtml(x)}</li>`).join('')
  return `<!doctype html><html lang="pt-BR"><head><meta charset="utf-8"><title>Relatório de insights — ${escapeHtml(tenantName)}</title><style>body{font-family:Arial,sans-serif;color:#16212e;max-width:960px;margin:2rem auto;padding:0 1rem}h1{color:#0e6e5c}h2{margin-top:2rem;border-bottom:1px solid #d9e1ea;padding-bottom:.3rem}.grid{display:grid;grid-template-columns:repeat(4,1fr);gap:10px}.card{border:1px solid #d9e1ea;border-radius:8px;padding:12px}.value{font-size:1.4rem;font-weight:bold}table{border-collapse:collapse;width:100%}th,td{text-align:left;padding:8px;border-bottom:1px solid #d9e1ea}th{background:#e3f2ee}@media print{.no-print{display:none}body{margin:0}}</style></head><body><button class="no-print" onclick="window.print()">Imprimir / Salvar como PDF</button><h1>${escapeHtml(tenantName)} — Insights do catálogo</h1><p>Gerado em ${escapeHtml(generatedAt)}.</p><div class="grid"><div class="card"><div class="value">${s.total ?? 0}</div>Total</div><div class="card"><div class="value">${s.available ?? 0}</div>Disponíveis</div><div class="card"><div class="value">${s.priceMedian == null ? '—' : Number(s.priceMedian).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL', maximumFractionDigits: 0 })}</div>Mediana</div><div class="card"><div class="value">${insights.pricePerM2?.median == null ? '—' : Number(insights.pricePerM2.median).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL', maximumFractionDigits: 0 })}</div>Mediana/m²</div></div><h2>Sugestões</h2><ul>${suggestions || '<li>Nenhuma sugestão no momento.</li>'}</ul><h2>Resultados</h2><table><tr><th>Ref</th><th>Bairro</th><th>Tipo</th><th>Preço</th><th>Score</th><th>R$/m²</th></tr>${rows || '<tr><td colspan="6">Nenhum resultado.</td></tr>'}</table></body></html>`
}

module.exports = { validateCoordinates, buildMapLink, normalizeAlertSettings, renderInsightsReport, escapeHtml }
