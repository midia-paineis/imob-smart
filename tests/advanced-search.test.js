'use strict'
const { test, describe } = require('node:test')
const assert = require('node:assert/strict')
const { validateCoordinates, buildMapLink, normalizeAlertSettings, renderInsightsReport, escapeHtml } = require('../src/advanced-search')

describe('coordenadas e mapa', () => {
  test('valida intervalos de lat/long', () => {
    assert.equal(validateCoordinates(-23.55, -46.63).ok, true)
    assert.equal(validateCoordinates(0, 0).ok, true)
    assert.equal(validateCoordinates(91, 0).ok, false)
    assert.equal(validateCoordinates(0, -181).ok, false)
    assert.equal(validateCoordinates('x', 0).ok, false)
  })

  test('arredonda para 6 casas decimais', () => {
    const r = validateCoordinates('-23.550123456', '-46.630987654')
    assert.equal(r.latitude, -23.550123)
    assert.equal(r.longitude, -46.630988)
  })

  test('gera link OpenStreetMap com zoom limitado', () => {
    const link = buildMapLink(-23.55, -46.63, 30)
    assert.ok(link.startsWith('https://www.openstreetmap.org/?mlat=-23.55&mlon=-46.63#map='))
    assert.ok(/#map=19\//.test(link), 'zoom 30 deve clampear em 19: ' + link)
    const def = buildMapLink(-23.55, -46.63)
    assert.ok(/#map=15\//.test(def), 'sem zoom usa 15: ' + def)
    assert.throws(() => buildMapLink(999, 0), /latitude/)
  })
})

describe('alertas de busca salva', () => {
  test('padrão é desligado, interno e dry-run', () => {
    const s = normalizeAlertSettings({})
    assert.equal(s.enabled, false)
    assert.equal(s.channel, 'internal')
    assert.equal(s.frequency, 'daily')
    assert.equal(s.dryRun, true)
  })

  test('valida canal, frequência e clamp de score', () => {
    assert.equal(normalizeAlertSettings({ channel: 'sms' }).channel, 'internal')
    assert.equal(normalizeAlertSettings({ frequency: 'hora' }).frequency, 'daily')
    assert.equal(normalizeAlertSettings({ minScore: 500 }).minScore, 100)
    assert.equal(normalizeAlertSettings({ minScore: -5 }).minScore, 0)
    assert.equal(normalizeAlertSettings({ minScore: '82' }).minScore, 82)
  })
})

describe('relatório imprimível', () => {
  const insights = { summary: { total: 2, available: 2, priceMedian: 375000 }, pricePerM2: { median: 5294 }, suggestions: ['A3 está 157% acima da mediana do Centro'] }
  const results = [{ ref: 'A50', area: 'Centro', type: 'Apartamento', price: 450000, score: 80, price_per_m2: 5294 }]

  test('renderiza KPIs, sugestões e tabela', () => {
    const html = renderInsightsReport({ tenantName: 'Piloto', insights, results })
    assert.ok(html.includes('Piloto'))
    assert.ok(html.includes('375.000'))
    assert.ok(html.includes('A50'))
    assert.ok(html.includes('80/100'))
    assert.ok(html.includes('157% acima'))
  })

  test('escapa conteúdo dinâmico (sem XSS)', () => {
    const html = renderInsightsReport({ tenantName: '<script>alert(1)</script>', insights: { summary: {}, suggestions: [] }, results: [] })
    assert.ok(!html.includes('<script>alert(1)</script>'))
    assert.ok(html.includes('&lt;script&gt;'))
  })

  test('funciona com dados vazios', () => {
    const html = renderInsightsReport({})
    assert.ok(html.includes('Nenhum resultado.'))
    assert.ok(html.includes('Nenhuma sugestão'))
  })
})

describe('escapeHtml', () => {
  test('escapa os cinco caracteres perigosos', () => {
    assert.equal(escapeHtml('<a href="x">&\''), '&lt;a href=&quot;x&quot;&gt;&amp;&#39;')
  })
})
