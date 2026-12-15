'use strict'
const { test, describe } = require('node:test')
const assert = require('node:assert/strict')
const {
  buildWaMeLink, normalizePhone, defaultChannelSettings,
  validateChannelSettings, withinWindow, costZone, WA_TEXT_LIMIT,
} = require('../src/social')

describe('links wa.me (manual assistido)', () => {
  test('gera link com texto codificado', () => {
    const url = buildWaMeLink({ phone: '5511999998888', text: 'Olá Marina! Apartamento A12 no Centro.' })
    assert.ok(url.startsWith('https://wa.me/5511999998888?text='))
    assert.ok(url.includes('Ol%C3%A1'))
  })

  test('remove máscara do telefone', () => {
    assert.equal(normalizePhone('(11) 99999-8888'), '11999998888')
    assert.equal(normalizePhone('55 11 99999-8888'), '5511999998888')
  })

  test('recusa telefone sem DDI ou curto demais', () => {
    assert.equal(normalizePhone('99999-8888'), null)
    assert.equal(normalizePhone(''), null)
    assert.throws(() => buildWaMeLink({ phone: '123', text: 'x' }), /Telefone inválido/)
  })

  test('recusa mensagem vazia', () => {
    assert.throws(() => buildWaMeLink({ phone: '5511999998888', text: '   ' }), /Mensagem vazia/)
  })

  test(`recusa texto acima de ${WA_TEXT_LIMIT} caracteres`, () => {
    assert.throws(() => buildWaMeLink({ phone: '5511999998888', text: 'a'.repeat(WA_TEXT_LIMIT + 1) }), /Limite/)
    const url = buildWaMeLink({ phone: '5511999998888', text: 'a'.repeat(WA_TEXT_LIMIT) })
    assert.ok(url.startsWith('https://wa.me/'))
  })
})

describe('configurações de canal (off por padrão)', () => {
  test('padrão é desligado com aprovação obrigatória', () => {
    const s = defaultChannelSettings('instagram')
    assert.equal(s.mode, 'off')
    assert.equal(s.approvalRequired, true)
    assert.equal(s.paidTemplatesAck, false)
  })

  test('valida modo, limite e janela', () => {
    assert.match(validateChannelSettings('instagram', { mode: 'tudo' }), /Modo inválido/)
    assert.match(validateChannelSettings('instagram', { dailyLimit: 0 }), /entre 1 e 100/)
    assert.match(validateChannelSettings('instagram', { dailyLimit: 101 }), /entre 1 e 100/)
    assert.match(validateChannelSettings('instagram', { windowStart: '25:00' }), /HH:MM/)
    assert.match(validateChannelSettings('instagram', { windowStart: '20:00', windowEnd: '08:00' }), /antes de terminar/)
    assert.match(validateChannelSettings('tiktok', { mode: 'manual' }), /Canal desconhecido/)
    assert.equal(validateChannelSettings('instagram', { mode: 'manual', dailyLimit: 5 }), null)
  })

  test('modo automático do WhatsApp exige reconhecimento de custo', () => {
    assert.match(
      validateChannelSettings('whatsapp', { mode: 'auto', paidTemplatesAck: false }),
      /cobrança da Meta/,
    )
    assert.equal(validateChannelSettings('whatsapp', { mode: 'auto', paidTemplatesAck: true }), null)
  })

  test('janela de horário', () => {
    const s = defaultChannelSettings('facebook')
    assert.equal(withinWindow(s, new Date('2026-12-15T10:00:00')), true)
    assert.equal(withinWindow(s, new Date('2026-12-15T23:00:00')), false)
  })
})

describe('zona de custo do painel de uso', () => {
  test('tudo vazio é gratuito', () => {
    assert.equal(costZone({}).zone, 'gratuito')
  })
  test('manual assistido continua gratuito', () => {
    assert.equal(costZone({ manualSends: 40, approvedItems: 10 }).zone, 'gratuito')
  })
  test('automático sinaliza atenção', () => {
    const z = costZone({ autoPosts: 2 })
    assert.equal(z.zone, 'atenção')
  })
})
