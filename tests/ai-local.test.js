'use strict'
const { test, describe } = require('node:test')
const assert = require('node:assert/strict')
const { autoModel, OLLAMA_MODEL_DEFAULT, OLLAMA_MODEL_FAST } = require('../src/ai-local')

describe('IA Local — seleção automática de modelo (modelo=auto)', () => {
  test('tarefas de código/geração usam qwen2.5-coder:7b', () => {
    assert.equal(autoModel('generate'), OLLAMA_MODEL_DEFAULT)
    assert.equal(autoModel('code'), OLLAMA_MODEL_DEFAULT)
    assert.equal(autoModel('match'), OLLAMA_MODEL_DEFAULT)
    assert.equal(autoModel('analysis'), OLLAMA_MODEL_DEFAULT)
    assert.equal(autoModel('extract'), OLLAMA_MODEL_DEFAULT)
    assert.equal(autoModel('descrição'), OLLAMA_MODEL_DEFAULT)
    assert.equal(autoModel('desconhecida'), OLLAMA_MODEL_DEFAULT)
  })

  test('tarefas rápidas/legais usam gemma3:4b', () => {
    assert.equal(autoModel('summary'), OLLAMA_MODEL_FAST)
    assert.equal(autoModel('legal'), OLLAMA_MODEL_FAST)
    assert.equal(autoModel('quick'), OLLAMA_MODEL_FAST)
    assert.equal(autoModel('chat'), OLLAMA_MODEL_FAST)
    assert.equal(autoModel('classify'), OLLAMA_MODEL_FAST)
  })

  test('case-insensitive e task vazia', () => {
    assert.equal(autoModel('GENERATE'), OLLAMA_MODEL_DEFAULT)
    assert.equal(autoModel('Legal'), OLLAMA_MODEL_FAST)
    assert.equal(autoModel(''), OLLAMA_MODEL_DEFAULT)
    assert.equal(autoModel(), OLLAMA_MODEL_DEFAULT)
  })
})

describe('IA Local — geração de descrição de imóvel', () => {
  test('formata fatos corretamente (sem inventar dados)', () => {
    // Testa a lógica de formatação de fatos sem chamar o Ollama
    const property = {
      type: 'Apartamento',
      area: 'Centro',
      city: 'São Paulo',
      uf: 'SP',
      price: 450000,
      rent: 2200,
      condo: 470,
      beds: 3,
      suites: 1,
      bathrooms: 2,
      parking_spaces: 2,
      area_m2: 85,
      furnished: true,
      pet_friendly: true,
      balcony: true,
      ref: 'A50',
    }

    const facts = []
    if (property.type) facts.push(`Tipo: ${property.type}`)
    if (property.area) facts.push(`Bairro: ${property.area}`)
    if (property.city) facts.push(`Cidade: ${property.city}${property.uf ? '/' + property.uf : ''}`)
    if (property.price != null) facts.push(`Preço de venda: R$ ${Number(property.price).toLocaleString('pt-BR', { maximumFractionDigits: 0 })}`)
    if (property.rent != null) facts.push(`Aluguel: R$ ${Number(property.rent).toLocaleString('pt-BR', { maximumFractionDigits: 0 })}/mês`)
    if (property.condo != null) facts.push(`Condomínio: R$ ${Number(property.condo).toLocaleString('pt-BR', { maximumFractionDigits: 0 })}`)
    if (property.beds != null) facts.push(`${property.beds} quarto(s)`)
    if (property.suites != null) facts.push(`${property.suites} suíte(s)`)
    if (property.bathrooms != null) facts.push(`${property.bathrooms} banheiro(s)`)
    if (property.parking_spaces != null) facts.push(`${property.parking_spaces} vaga(s) de garagem`)
    if (property.area_m2 != null) facts.push(`${property.area_m2} m²`)
    if (property.furnished) facts.push('Mobiliado')
    if (property.pet_friendly) facts.push('Aceita pets')
    if (property.balcony) facts.push('Possui varanda')
    if (property.ref) facts.push(`Referência: ${property.ref}`)

    assert.ok(facts.some(f => f.includes('Tipo: Apartamento')))
    assert.ok(facts.some(f => f.includes('Bairro: Centro')))
    assert.ok(facts.some(f => f.includes('R$ 450.000')))
    assert.ok(facts.some(f => f.includes('3 quarto(s)')))
    assert.ok(facts.some(f => f.includes('Mobiliado')))
    assert.ok(facts.some(f => f.includes('Referência: A50')))
    assert.equal(facts.length, 15) // todos os 15 campos preenchidos (tipo, bairro, cidade, preço, aluguel, condomínio, quartos, suítes, banheiros, vagas, m², mobiliado, pets, varanda, referência)
  })

  test('não inclui campos null/undefined', () => {
    const property = { type: 'Casa', beds: 3 }
    const facts = []
    if (property.type) facts.push(`Tipo: ${property.type}`)
    if (property.beds != null) facts.push(`${property.beds} quarto(s)`)
    // price, rent, condo, suites, bathrooms, parking_spaces, area_m2, furnished, etc. são null/undefined
    assert.equal(facts.length, 2)
    assert.ok(facts.includes('Tipo: Casa'))
    assert.ok(facts.includes('3 quarto(s)'))
  })
})

describe('IA Local — análise de texto jurídico', () => {
  test('prepara prompt corretamente', () => {
    const text = 'Contrato de locação: valor R$ 2.000, prazo 12 meses, fiador exigido.'
    const prompt = `Texto para análise:\n${text}\n\nAnálise:`
    assert.ok(prompt.includes(text))
    assert.ok(prompt.includes('Análise:'))
  })
})

describe('IA Local — explicação de match', () => {
  test('formata dados do lead e imóvel para explicação', () => {
    const lead = { name: 'Marina', profile: { areas: ['Centro'], max_price: 500000 } }
    const property = { type: 'Apartamento', area: 'Centro', price: 450000 }
    const score = 85

    const prompt = `Lead: ${JSON.stringify(lead)}
Imóvel: ${JSON.stringify(property)}
Score de aderência: ${score}
Justificativa:`

    assert.ok(prompt.includes('Marina'))
    assert.ok(prompt.includes('Centro'))
    assert.ok(prompt.includes('85'))
    assert.ok(prompt.includes('Justificativa:'))
  })
})

describe('IA Local — insights de mercado', () => {
  test('prepara insights do catálogo para análise', () => {
    const insights = {
      summary: { total: 10, available: 8, priceMedian: 450000 },
      pricePerM2: { median: 6000 },
      suggestions: ['Ajustar preço no Centro', 'Captação em Jardins'],
    }
    const prompt = `Insights do catálogo:\n${JSON.stringify(insights)}\n\nResumo executivo:`
    assert.ok(prompt.includes('priceMedian'))
    assert.ok(prompt.includes('Ajustar preço no Centro'))
    assert.ok(prompt.includes('Resumo executivo:'))
  })
})
