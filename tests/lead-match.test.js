'use strict'
const { test, describe } = require('node:test')
const assert = require('node:assert/strict')
const { buildLeadProfile, matchPropertiesForLead, matchLeadsForProperty, buildLeadPropertyMessage } = require('../src/lead-match')

const properties = [
  { id: 'p1', ref: 'A50', area: 'Centro', type: 'Apartamento', status: 'disponivel', price: 450000, beds: 3, bathrooms: 2, parking_spaces: 2, area_m2: 85, condo: 470, furnished: true, pet_friendly: true, balcony: true, condition: 'usado', conference_date: '2026-12-17' },
  { id: 'p2', ref: 'B10', area: 'Jardins', type: 'Casa', status: 'disponivel', price: 700000, beds: 4, parking_spaces: 3, area_m2: 200, conference_date: '2026-12-17' },
  { id: 'p3', ref: 'C20', area: 'Centro', type: 'Apartamento', status: 'reservado', price: 400000, beds: 2, conference_date: '2026-12-17' },
  { id: 'p4', ref: 'D30', area: 'Centro', type: 'Apartamento', status: 'disponivel', rent: 2200, price: null, beds: 2, conference_date: '2026-12-17' },
]

describe('perfil do lead', () => {
  test('normaliza campos e descarta inválidos', () => {
    const p = buildLeadProfile({ purpose: 'locacao', areas: ['Centro', ' ', 'Jardins'], types: ['Apartamento'], min_beds: 2, max_rent: 2500, furnished: true, notes: 'x'.repeat(600) })
    assert.equal(p.purpose, 'locacao')
    assert.deepEqual(p.areas, ['Centro', 'Jardins'])
    assert.equal(p.min_beds, 2)
    assert.equal(p.max_rent, 2500)
    assert.equal(p.furnished, true)
    assert.equal(p.notes.length, 500)
    assert.equal(buildLeadProfile({ purpose: 'troca' }).purpose, null)
    assert.equal(buildLeadProfile({ min_beds: -3 }).min_beds, null)
  })
})

describe('lead → imóveis', () => {
  test('encontra imóveis compatíveis com o perfil', () => {
    const profile = buildLeadProfile({ purpose: 'venda', areas: ['Centro'], types: ['Apartamento'], min_beds: 3, max_price: 500000, furnished: true })
    const results = matchPropertiesForLead(profile, properties)
    assert.equal(results[0].ref, 'A50')
    assert.ok(results[0].score >= 80)
    assert.ok(!results.some(r => r.ref === 'C20'), 'reservado não entra')
    assert.ok(!results.some(r => r.ref === 'B10'), 'fora do filtro')
  })

  test('busca de locação só traz imóveis com aluguel', () => {
    const profile = buildLeadProfile({ purpose: 'locacao', max_rent: 2500, areas: ['Centro'] })
    const results = matchPropertiesForLead(profile, properties)
    assert.ok(results.length > 0)
    assert.ok(results.every(r => r.rent != null && r.rent <= 2500))
  })
})

describe('imóvel → leads (match reverso)', () => {
  const leads = [
    { id: 'l1', name: 'Marina', phone: '5511999998888', consent: true, blocked: false, profile: buildLeadProfile({ purpose: 'venda', areas: ['Centro'], types: ['Apartamento'], min_beds: 3, max_price: 500000 }) },
    { id: 'l2', name: 'Sem consentimento', phone: '5511777776666', consent: false, profile: buildLeadProfile({ purpose: 'venda', areas: ['Centro'], min_beds: 3 }) },
    { id: 'l3', name: 'Orçamento menor', phone: '5511555554444', consent: true, profile: buildLeadProfile({ purpose: 'venda', areas: ['Centro'], min_beds: 3, max_price: 350000 }) },
  ]

  test('A50 casa com Marina (consentimento) e Ana (sem consentimento, sem link)', () => {
    const matches = matchLeadsForProperty(properties[0], leads)
    assert.equal(matches[0].name, 'Marina')
    assert.ok(matches[0].waLink, 'Marina precisa ter link')
    assert.ok(matches.some(m => m.leadId === 'l2' && m.contactBlocked === true), 'sem consentimento aparece mas sem link')
    assert.ok(matches.some(m => m.leadId === 'l2' && m.waLink === null), 'sem link wa.me para sem consentimento')
    assert.ok(!matches.some(m => m.leadId === 'l3'), 'acima do orçamento de l3')
  })

  test('mensagem wa.me contém dados do imóvel', () => {
    const msg = buildLeadPropertyMessage('Marina', properties[0], {})
    assert.ok(msg.includes('Marina'))
    assert.ok(msg.includes('A50'))
    assert.ok(msg.includes('R$ 450.000'))
    assert.ok(msg.includes('3 quarto(s)'))
  })

  test('perfil vazio não casa com score alto', () => {
    const matches = matchLeadsForProperty(properties[0], [{ id: 'l4', name: 'Sem perfil', phone: 'x', consent: true, profile: buildLeadProfile({}) }])
    assert.equal(matches.length, 0)
  })
})
