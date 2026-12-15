'use strict'
const { test, describe } = require('node:test')
const assert = require('node:assert/strict')
const { parseSearchNote, matchProperty } = require('../src/search')
const { computeInsights } = require('../src/insights')

describe('parser ampliado', () => {
  test('faixa de preço "entre 300 e 500 mil"', () => {
    const c = parseSearchNote('apartamento entre 300 e 500 mil no Centro')
    assert.equal(c.min_price, 300000)
    assert.equal(c.max_price, 500000)
    assert.deepEqual(c.areas, ['Centro'])
  })

  test('"a partir de 200 mil" define mínimo', () => {
    const c = parseSearchNote('casa a partir de 200 mil')
    assert.equal(c.min_price, 200000)
    assert.equal(c.max_price, null)
  })

  test('aluguel máximo e finalidade locação', () => {
    const c = parseSearchNote('aluguel apartamento até 2500 no Centro')
    assert.equal(c.purpose, 'locacao')
    assert.equal(c.max_rent, 2500)
  })

  test('suítes, banheiros, vagas e m²', () => {
    const c = parseSearchNote('apartamento 3 quartos 1 suite 2 banheiros 2 vagas 80 m2 jardins')
    assert.equal(c.min_beds, 3)
    assert.equal(c.min_suites, 1)
    assert.equal(c.min_bathrooms, 2)
    assert.equal(c.min_parking, 2)
    assert.equal(c.min_area_m2, 80)
  })

  test('booleanos em três estados', () => {
    const yes = parseSearchNote('apartamento mobiliado com varanda e pets')
    assert.equal(yes.furnished, true)
    assert.equal(yes.balcony, true)
    assert.equal(yes.pets, true)
    const no = parseSearchNote('apartamento sem mobilia sem varanda')
    assert.equal(no.furnished, false)
    assert.equal(no.balcony, false)
    const neutro = parseSearchNote('apartamento no centro')
    assert.equal(neutro.furnished, null)
    assert.equal(neutro.elevator, null)
  })

  test('imóvel novo e sinônimos de tipo', () => {
    const c = parseSearchNote('sobrado novo com 4 quartos')
    assert.equal(c.types.includes('Casa'), true)
    assert.equal(c.newBuild, true)
    assert.equal(c.min_beds, 4)
  })

  test('campo vazio continua seguro', () => {
    const c = parseSearchNote('')
    assert.equal(c.intent, 'revisar')
    assert.equal(c.max_price, null)
  })
})

describe('matching ampliado', () => {
  const criteria = parseSearchNote('apartamento 3 quartos 2 vagas 80 m2 mobiliado até 500 mil')
  const base = { area: 'Centro', type: 'Apartamento', price: 450000, beds: 3, suites: 0, bathrooms: 2, parking_spaces: 2, area_m2: 85, elevator: 'sim', furnished: true, pet_friendly: true, balcony: true, condition: 'usado', conference_date: new Date().toISOString().slice(0, 10) }

  test('imóvel aderente pontua alto com motivos positivos', () => {
    const m = matchProperty(base, criteria)
    assert.ok(m.score >= 90, 'score=' + m.score)
    assert.ok(m.matched.length >= 5)
    assert.equal(m.whyNot.length, 0)
  })

  test('imóvel com defeitos perde pontos com explicações', () => {
    const m = matchProperty({ ...base, beds: 2, parking_spaces: 0, area_m2: 60, furnished: false }, criteria)
    assert.ok(m.score < 80)
    assert.ok(m.whyNot.length >= 3)
    assert.ok(m.whyNot.some(w => w.includes('quarto')))
    assert.ok(m.whyNot.some(w => w.includes('vaga')))
  })

  test('busca de locação penaliza imóvel sem aluguel', () => {
    const rentCriteria = parseSearchNote('aluguel apartamento até 2500')
    const m = matchProperty(base, rentCriteria)
    assert.ok(m.score < 100)
    assert.ok(m.whyNot.some(w => w.includes('locação')))
  })
})

describe('insights', () => {
  const props = [
    { ref: 'A1', status: 'disponivel', area: 'Centro', price: 300000, area_m2: 60 },
    { ref: 'A2', status: 'disponivel', area: 'Centro', price: 350000, area_m2: 70 },
    { ref: 'A3', status: 'disponivel', area: 'Centro', price: 900000, area_m2: 80 }, // outlier acima
    { ref: 'B1', status: 'reservado', area: 'Jardins', price: 400000, area_m2: 100 },
    { ref: 'C1', status: 'disponivel', area: 'Jardins', price: null }, // sem preço
  ]

  test('summary conta corretamente', () => {
    const i = computeInsights(props)
    assert.equal(i.summary.total, 5)
    assert.equal(i.summary.available, 3)
    assert.equal(i.summary.reserved, 1)
    assert.equal(i.summary.priceMedian, 350000)
    assert.equal(i.summary.priceMin, 300000)
    assert.equal(i.summary.priceMax, 900000)
  })

  test('preço por m² ordena e calcula', () => {
    const i = computeInsights(props)
    assert.equal(i.pricePerM2.count, 3)
    assert.equal(i.pricePerM2.cheapest.ref, 'A1')
    assert.equal(i.pricePerM2.cheapest.ppm, 5000)
    assert.equal(i.pricePerM2.mostExpensive.ref, 'A3')
  })

  test('detecta outlier acima da mediana do bairro', () => {
    const i = computeInsights(props)
    const a3 = i.outliers.find(o => o.ref === 'A3')
    assert.ok(a3, 'A3 deveria ser outlier')
    assert.equal(a3.kind, 'acima')
    assert.ok(a3.diffPct > 100)
  })

  test('sugestões acionáveis', () => {
    const i = computeInsights(props)
    assert.ok(i.suggestions.some(s => s.includes('A3')))
    assert.ok(i.suggestions.some(s => s.includes('C1') || s.includes('sem área')))
  })

  test('catálogo vazio não quebra', () => {
    const i = computeInsights([])
    assert.equal(i.summary.total, 0)
    assert.equal(i.pricePerM2.median, null)
    assert.ok(i.suggestions.length > 0)
  })
})
