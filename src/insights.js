'use strict'
/**
 * Insights do catálogo — estatísticas calculadas dos imóveis do tenant.
 * Determinístico, sem IA: média, mediana, faixa de preço, preço/m²,
 * outliers (imóvel acima/abaixo da mediana do bairro) e sugestões.
 */

const median = arr => {
  if (!arr.length) return null
  const s = [...arr].sort((a, b) => a - b)
  const mid = Math.floor(s.length / 2)
  return s.length % 2 ? s[mid] : Math.round((s[mid - 1] + s[mid]) / 2)
}

const fmtBRL = v => Number(v).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL', maximumFractionDigits: 0 })

/**
 * Calcula insights a partir da lista de imóveis (linhas do banco).
 * Retorna { summary, pricePerM2, byArea, outliers, suggestions }.
 */
function computeInsights(properties) {
  const available = (properties || []).filter(p => p.status === 'disponivel' && p.price != null && p.price > 0)
  const prices = available.map(p => p.price)
  const summary = {
    total: (properties || []).length,
    available: available.length,
    reserved: (properties || []).filter(p => p.status === 'reservado').length,
    sold: (properties || []).filter(p => p.status === 'vendido').length,
    withRent: (properties || []).filter(p => p.rent != null).length,
    priceMin: prices.length ? Math.min(...prices) : null,
    priceMax: prices.length ? Math.max(...prices) : null,
    priceMedian: median(prices),
  }

  // Preço por m² (só imóveis com área e preço)
  const ppmList = available
    .filter(p => p.area_m2 != null && p.area_m2 > 0)
    .map(p => ({ ref: p.ref, area: p.area, ppm: Math.round(p.price / p.area_m2), area_m2: p.area_m2, price: p.price }))
    .sort((a, b) => a.ppm - b.ppm)
  const ppmValues = ppmList.map(x => x.ppm)
  const pricePerM2 = {
    count: ppmList.length,
    median: median(ppmValues),
    cheapest: ppmList[0] || null,
    mostExpensive: ppmList.length ? ppmList[ppmList.length - 1] : null,
  }

  // Por bairro: quantidade, mediana de preço e mediana de ppm
  const byAreaMap = new Map()
  for (const p of available) {
    const key = String(p.area || '—')
    if (!byAreaMap.has(key)) byAreaMap.set(key, { area: key, count: 0, prices: [], ppms: [] })
    const g = byAreaMap.get(key)
    g.count++
    if (p.price != null) g.prices.push(p.price)
    if (p.area_m2 != null && p.area_m2 > 0) g.ppms.push(Math.round(p.price / p.area_m2))
  }
  const byArea = [...byAreaMap.values()]
    .map(g => ({ area: g.area, count: g.count, priceMedian: median(g.prices), ppmMedian: g.ppms.length ? median(g.ppms) : null }))
    .sort((a, b) => b.count - a.count)

  // Outliers: imóvel com preço > 40% acima da mediana do próprio bairro
  const outliers = []
  for (const g of byArea) {
    if (g.priceMedian == null) continue
    for (const p of available.filter(x => String(x.area || '—') === g.area)) {
      const diff = (p.price - g.priceMedian) / g.priceMedian
      if (diff > 0.4) outliers.push({ ref: p.ref, area: g.area, price: p.price, areaMedian: g.priceMedian, diffPct: Math.round(diff * 100), kind: 'acima' })
      else if (diff < -0.3) outliers.push({ ref: p.ref, area: g.area, price: p.price, areaMedian: g.priceMedian, diffPct: Math.round(diff * 100), kind: 'abaixo' })
    }
  }

  // Sugestões acionáveis
  const suggestions = []
  if (summary.available === 0) suggestions.push('Nenhum imóvel disponível: cadastre imóveis ou libere os reservados.')
  if (summary.total > 0 && summary.withRent === 0) suggestions.push('Nenhum imóvel tem aluguel cadastrado: busca por locação não retornará resultados.')
  const noArea = (properties || []).filter(p => p.area_m2 == null).length
  if (noArea > 0) suggestions.push(`${noArea} imóvel(is) sem área (m²): informe para habilitar comparação de preço/m².`)
  if (pricePerM2.median && summary.priceMedian) {
    suggestions.push(`Mediana do catálogo: ${fmtBRL(summary.priceMedian)} · ${fmtBRL(pricePerM2.median)}/m².`)
  }
  for (const o of outliers.filter(x => x.kind === 'acima').slice(0, 3)) {
    suggestions.push(`${o.ref} está ${o.diffPct}% acima da mediana do bairro ${o.area} — revise preço ou destaque diferenciais.`)
  }
  for (const o of outliers.filter(x => x.kind === 'abaixo').slice(0, 3)) {
    suggestions.push(`${o.ref} está ${Math.abs(o.diffPct)}% abaixo da mediana do bairro ${o.area} — boa oportunidade para divulgar primeiro.`)
  }

  return { summary, pricePerM2, byArea, outliers, suggestions }
}

module.exports = { computeInsights, median }
