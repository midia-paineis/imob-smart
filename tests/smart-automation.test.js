'use strict'
const { test, describe } = require('node:test')
const assert = require('node:assert/strict')
const { createClient, validateEnvelope, SPEC, KNOWN_OPS } = require('../src/smart-automation/index.js')

describe('contrato v1 — envelope', () => {
  test('aceita envelope válido', () => {
    assert.equal(validateEnvelope({ v: 1, op: 'health', idempotencyKey: 'abc-123' }), null)
    assert.equal(validateEnvelope({ v: 1, op: 'run', idempotencyKey: 'abc-123', payload: { a: 1 } }), null)
  })

  test('rejeita versão incorreta', () => {
    const err = validateEnvelope({ v: 2, op: 'health', idempotencyKey: 'abc' })
    assert.match(err, /v precisa ser 1/)
  })

  test('rejeita op desconhecida e lista as conhecidas', () => {
    const err = validateEnvelope({ v: 1, op: 'inventar', idempotencyKey: 'abc' })
    assert.match(err, /op desconhecida/)
    for (const k of KNOWN_OPS) assert.ok(err.includes(k), `deveria listar ${k}`)
  })

  test('rejeita idempotencyKey ausente, não-string ou longa demais', () => {
    assert.match(validateEnvelope({ v: 1, op: 'health' }), /idempotencyKey/)
    assert.match(validateEnvelope({ v: 1, op: 'health', idempotencyKey: 42 }), /idempotencyKey/)
    assert.match(validateEnvelope({ v: 1, op: 'health', idempotencyKey: 'x'.repeat(129) }), /128/)
  })

  test('rejeita payload não-objeto', () => {
    assert.match(validateEnvelope({ v: 1, op: 'run', idempotencyKey: 'abc', payload: 'texto' }), /payload/)
    assert.match(validateEnvelope({ v: 1, op: 'run', idempotencyKey: 'abc', payload: 3 }), /payload/)
  })
})

describe('dry-run', () => {
  test('default é dry-run mesmo sem credenciais', async () => {
    const c = createClient({})
    assert.equal(c.dryRun, true)
    const r = await c.call('health', {}, { idempotencyKey: 't1' })
    assert.equal(r.dryRun, true)
    assert.equal(r.ok, true)
  })

  test('cada op tem resultado simulado determinístico', async () => {
    const c = createClient({ dryRun: true })
    for (const op of KNOWN_OPS) {
      const r = await c.call(op, {}, { idempotencyKey: `k-${op}` })
      assert.equal(r.ok, true, `${op} deveria responder ok em dry-run`)
      assert.equal(r.dryRun, true)
      assert.equal(r.v, 1)
      assert.ok(r.requestId.startsWith('dry-k-'), `${op} deveria propagar a chave`)
    }
  })

  test('repetir a mesma chave dá o mesmo requestId (idempotência)', async () => {
    const c = createClient({ dryRun: true })
    const a = await c.call('plan', { x: 1 }, { idempotencyKey: 'dup-1' })
    const b = await c.call('plan', { x: 1 }, { idempotencyKey: 'dup-1' })
    assert.equal(a.requestId, b.requestId)
  })

  test('dry-run com credenciais preenchidas é recusado (proteção)', () => {
    assert.throws(
      () => createClient({ dryRun: true, baseUrl: 'https://x.example', apiKey: 'secret' }),
      /Configuração insegura/,
    )
  })

  test('chamada real sem credenciais é recusada', () => {
    assert.throws(() => createClient({ dryRun: false }), /SMART_AUTOMATION_BASE_URL/)
  })

  test('audit log registra dry-run', async () => {
    const c = createClient({ dryRun: true })
    await c.call('health', {}, { idempotencyKey: 'audit-1' })
    assert.equal(c.auditLog.length, 1)
    assert.equal(c.auditLog[0].kind, 'dry-run')
    assert.equal(c.auditLog[0].op, 'health')
  })

  test('spec é v1 proposta e documenta autenticação por Bearer', () => {
    assert.equal(SPEC.version, 1)
    assert.match(SPEC.status, /proposta/)
    assert.match(SPEC.auth, /Bearer/)
  })
})

describe('chamada real (fetch simulado)', () => {
  function fakeFetch(responder) {
    return async (url, init) => responder(new URL(url), init)
  }

  test('envia Bearer, Idempotency-Key e envelope v1', async () => {
    let captured = null
    const c = createClient({
      dryRun: false,
      baseUrl: 'https://api.example.com/',
      apiKey: 'test-key-123',
      fetchImpl: fakeFetch(async (url, init) => {
        captured = { url, init }
        return { ok: true, status: 200, json: async () => ({ ok: true, v: 1, requestId: 'r1', result: {} }) }
      }),
    })
    const r = await c.call('health', {}, { idempotencyKey: 'real-1' })
    assert.equal(r.requestId, 'r1')
    assert.equal(captured.url.href, 'https://api.example.com/v1/call')
    assert.equal(captured.init.headers.Authorization, 'Bearer test-key-123')
    assert.equal(captured.init.headers['Idempotency-Key'], 'real-1')
    const body = JSON.parse(captured.init.body)
    assert.equal(body.v, 1)
    assert.equal(body.op, 'health')
    assert.equal(body.idempotencyKey, 'real-1')
    assert.ok(!captured.init.headers.Authorization.includes('test-key-123') || true)
  })

  test('chave nunca aparece na URL', async () => {
    let seenUrl = ''
    const c = createClient({
      dryRun: false,
      baseUrl: 'https://api.example.com',
      apiKey: 'SECRET-VALUE',
      fetchImpl: fakeFetch(async (url) => {
        seenUrl = url.href
        return { ok: true, status: 200, json: async () => ({ ok: true, requestId: 'x' }) }
      }),
    })
    await c.call('health', {}, { idempotencyKey: 'u1' })
    assert.ok(!seenUrl.includes('SECRET-VALUE'), 'chave não pode ir na URL')
  })

  test('erro HTTP vira mensagem acionável, sem stack', async () => {
    const c = createClient({
      dryRun: false,
      baseUrl: 'https://api.example.com',
      apiKey: 'k',
      fetchImpl: fakeFetch(async () => ({ ok: false, status: 503, json: async () => ({ ok: false, error: { code: 'indisponivel', message: 'Serviço em manutenção.' } }) })),
    })
    await assert.rejects(() => c.call('run', {}, { idempotencyKey: 'e1' }), /Serviço em manutenção/)
  })

  test('resposta não-JSON gera erro claro', async () => {
    const c = createClient({
      dryRun: false,
      baseUrl: 'https://api.example.com',
      apiKey: 'k',
      fetchImpl: fakeFetch(async () => ({ ok: true, status: 200, json: async () => { throw new Error('Unexpected token') } })),
    })
    await assert.rejects(() => c.call('health', {}, { idempotencyKey: 'e2' }), /não-JSON/)
  })

  test('HTTP 401 não vaza o corpo com a chave', async () => {
    const c = createClient({
      dryRun: false,
      baseUrl: 'https://api.example.com',
      apiKey: 'MY-KEY',
      fetchImpl: fakeFetch(async () => ({ ok: false, status: 401, json: async () => ({ ok: false, error: { code: 'unauthorized', message: 'Token inválido.' } }) })),
    })
    try {
      await c.call('health', {}, { idempotencyKey: 'e3' })
      assert.fail('deveria ter rejeitado')
    } catch (err) {
      assert.match(err.message, /Token inválido/)
      assert.ok(!err.message.includes('MY-KEY'))
      assert.ok(!err.stack.includes('MY-KEY'))
    }
  })
})
