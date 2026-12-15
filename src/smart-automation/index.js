'use strict'
/**
 * Adaptador da API "analisboa-smart-automation" — contrato v1 (PROPOSTA, pendente de confirmação).
 *
 * Regras:
 *  - DRY_RUN=true (default): nenhuma chamada real é feita. Toda chamada retorna
 *    um resultado simulado marcado com dryRun: true, e é registrada em log local.
 *  - Nenhuma chave em URL, log ou código. A chave vem de SMART_AUTOMATION_API_KEY.
 *  - Toda chamada aceita idempotencyKey; em dry-run é validada e propagada.
 *  - Falha nunca vira stack trace: mensagens acionáveis para o operador.
 */

const DEFAULT_TIMEOUT_MS = 15000
const KNOWN_OPS = ['health', 'plan', 'run', 'review', 'settle', 'cancel']

/** Especificação do contrato v1 — ver docs/smart-automation-spec.md */
const SPEC = {
  version: 1,
  status: 'proposta-nao-confirmada',
  auth: 'Authorization: Bearer <SMART_AUTOMATION_API_KEY>',
  envelope: {
    request: { v: 1, op: 'string', idempotencyKey: 'uuid', payload: 'object' },
    response: {
      ok: 'boolean',
      v: 1,
      requestId: 'uuid',
      op: 'string',
      result: 'object',
      error: { code: 'string', message: 'string' },
    },
  },
  limits: {
    timeoutMs: DEFAULT_TIMEOUT_MS,
    maxPayloadBytes: 512000,
    ratePerMinute: 60,
  },
}

function validateEnvelope(body) {
  if (!body || typeof body !== 'object') return 'Corpo precisa ser um objeto JSON.'
  if (body.v !== 1) return 'Campo v precisa ser 1 (contrato v1).'
  if (typeof body.op !== 'string' || !KNOWN_OPS.includes(body.op)) {
    return `op desconhecida: ${JSON.stringify(body.op)}. Conhecidas: ${KNOWN_OPS.join(', ')}.`
  }
  if (!body.idempotencyKey || typeof body.idempotencyKey !== 'string' || body.idempotencyKey.length > 128) {
    return 'idempotencyKey precisa ser string de até 128 caracteres.'
  }
  if (body.payload !== undefined && (typeof body.payload !== 'object' || body.payload === null)) {
    return 'payload precisa ser objeto quando presente.'
  }
  return null
}

function createClient(config = {}) {
  const baseUrl = config.baseUrl || process.env.SMART_AUTOMATION_BASE_URL || ''
  const apiKey = config.apiKey || process.env.SMART_AUTOMATION_API_KEY || ''
  const dryRun = config.dryRun !== undefined
    ? Boolean(config.dryRun)
    : (process.env.SMART_AUTOMATION_DRY_RUN ?? 'true') !== 'false'
  const timeoutMs = Number(config.timeoutMs || process.env.SMART_AUTOMATION_TIMEOUT_MS || DEFAULT_TIMEOUT_MS)
  const fetchImpl = config.fetchImpl || global.fetch
  const auditLog = []

  if (!dryRun && (!baseUrl || !apiKey)) {
    throw new Error(
      'Para chamadas reais, configure SMART_AUTOMATION_BASE_URL e SMART_AUTOMATION_API_KEY, ' +
      'ou passe { baseUrl, apiKey }. Enquanto o contrato não for confirmado, mantenha DRY_RUN=true.',
    )
  }
  if (dryRun && (baseUrl || apiKey)) {
    throw new Error(
      'Configuração insegura: DRY_RUN=true não pode coexistir com baseUrl/apiKey preenchidos. ' +
      'Remova as credenciais do ambiente de dry-run para evitar chamada acidental.',
    )
  }

  function audit(entry) {
    auditLog.push({ at: new Date().toISOString(), ...entry })
    if (auditLog.length > 500) auditLog.shift()
  }

  /** Resultado simulado determinístico por op — permite testes e demonstração. */
  function dryResult(op, payload, idempotencyKey) {
    const base = { ok: true, v: 1, requestId: `dry-${idempotencyKey}`, op, dryRun: true }
    switch (op) {
      case 'health':
        return { ...base, result: { service: 'smart-automation', contract: 'v1', status: 'dry-run' } }
      case 'plan':
        return { ...base, result: { plan: 'simulado', steps: 3, dryRun: true, payload } }
      case 'run':
        return { ...base, result: { jobId: `dry-job-${idempotencyKey}`, status: 'simulado', queued: true } }
      case 'review':
        return { ...base, result: { reviewId: `dry-review-${idempotencyKey}`, state: 'pendente' } }
      case 'settle':
        return { ...base, result: { settled: true, amountKnown: false } }
      case 'cancel':
        return { ...base, result: { cancelled: true } }
      default:
        return { ...base, ok: false, error: { code: 'op_desconhecida', message: 'Ver o contrato v1.' } }
    }
  }

  async function call(op, payload = {}, opts = {}) {
    const idempotencyKey = opts.idempotencyKey
    const envErr = validateEnvelope({ v: 1, op, idempotencyKey, payload })
    if (envErr) throw new Error(envErr)

    const body = { v: 1, op, idempotencyKey, payload }

    if (dryRun) {
      const result = dryResult(op, payload, idempotencyKey)
      audit({ kind: 'dry-run', op, idempotencyKey })
      return result
    }

    let url
    try {
      url = new URL('v1/call', baseUrl.endsWith('/') ? baseUrl : baseUrl + '/')
    } catch {
      throw new Error(`SMART_AUTOMATION_BASE_URL inválida: ${JSON.stringify(baseUrl)}. Informe https://.../.`)
    }
    if (!/^https:/.test(url.protocol)) throw new Error('A base URL precisa ser HTTPS.')

    const controller = new AbortController()
    const timer = setTimeout(() => controller.abort(), timeoutMs)
    try {
      const res = await fetchImpl(url, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${apiKey}`,
          'Idempotency-Key': idempotencyKey,
        },
        body: JSON.stringify(body),
        signal: controller.signal,
      })
      let parsed
      try {
        parsed = await res.json()
      } catch {
        throw new Error(`Resposta não-JSON do serviço (HTTP ${res.status}). Confira a URL e o contrato.`)
      }
      audit({ kind: 'real', op, idempotencyKey, status: res.status })
      if (!res.ok || parsed.ok === false) {
        const msg = parsed?.error?.message || `Serviço respondeu HTTP ${res.status}.`
        throw new Error(`smart-automation ${op}: ${msg}`)
      }
      return parsed
    } catch (err) {
      if (err.name === 'AbortError') {
        throw new Error(`smart-automation ${op}: timeout de ${timeoutMs}ms. Aumente SMART_AUTOMATION_TIMEOUT_MS ou verifique o serviço.`)
      }
      throw err
    } finally {
      clearTimeout(timer)
    }
  }

  return { call, spec: SPEC, dryRun, auditLog, validateEnvelope }
}

module.exports = { createClient, SPEC, validateEnvelope, KNOWN_OPS, DEFAULT_TIMEOUT_MS }
