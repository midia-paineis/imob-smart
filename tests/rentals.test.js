'use strict'
const { test, describe } = require('node:test')
const assert = require('node:assert/strict')
const { buildMonthlyCharges, validateLeaseInput, DATE_RE } = require('../src/rentals')

describe('locação — cobranças mensais', () => {
  test('gera 12 parcelas no dia 1 de cada mês', () => {
    const charges = buildMonthlyCharges('2027-01-15', 1500, 12)
    assert.equal(charges.length, 12)
    assert.equal(charges[0].due_date, '2027-01-01')
    assert.equal(charges[11].due_date, '2027-12-01')
    assert.ok(charges.every(c => c.amount === 1500 && c.status === 'pendente'))
    assert.deepEqual(charges.map(c => c.seq), [...Array(12).keys()].map(i => i + 1))
  })

  test('cruza o ano corretamente', () => {
    const charges = buildMonthlyCharges('2026-11-20', 900, 3)
    assert.deepEqual(charges.map(c => c.due_date), ['2026-11-01', '2026-12-01', '2027-01-01'])
  })

  test('recusa entrada inválida', () => {
    assert.throws(() => buildMonthlyCharges('15/01/2027', 1000, 12), /AAAA-MM-DD/)
    assert.throws(() => buildMonthlyCharges('2027-01-01', 1000.5, 12), /inteiro positivo/)
    assert.throws(() => buildMonthlyCharges('2027-01-01', 0, 12), /inteiro positivo/)
    assert.throws(() => buildMonthlyCharges('2027-01-01', 1000, 0), /entre 1 e 60/)
    assert.throws(() => buildMonthlyCharges('2027-01-01', 1000, 61), /entre 1 e 60/)
  })
})

describe('locação — validação de contrato', () => {
  test('aceita payload válido', () => {
    assert.equal(validateLeaseInput({ property_id: 'p1', applicant_name: 'Marina Alves', value: 1500, start_date: '2027-01-10', months: 12 }), null)
  })
  test('recusa campos inválidos', () => {
    assert.match(validateLeaseInput({ applicant_name: 'Marina', value: 1500, start_date: '2027-01-10' }), /property_id/)
    assert.match(validateLeaseInput({ property_id: 'p', applicant_name: 'Ma', value: 1500, start_date: '2027-01-10' }), /locatário/)
    assert.match(validateLeaseInput({ property_id: 'p', applicant_name: 'Marina', value: 1500.9, start_date: '2027-01-10' }), /inteiro positivo/)
    assert.match(validateLeaseInput({ property_id: 'p', applicant_name: 'Marina', value: 1500, start_date: '10-01-2027' }), /AAAA-MM-DD/)
    assert.match(validateLeaseInput({ property_id: 'p', applicant_name: 'Marina', value: 1500, start_date: '2027-01-10', months: 0 }), /entre 1 e 60/)
  })
  test('regex de data é rigorosa', () => {
    assert.ok(DATE_RE.test('2027-01-01'))
    assert.ok(!DATE_RE.test('2027-1-1'))
    assert.ok(!DATE_RE.test('01/01/2027'))
  })
})
