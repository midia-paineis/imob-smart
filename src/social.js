'use strict'

/**
 * Sprint 4 — Social no modelo Manual assistido (padrão de custo zero).
 *
 * Regras centrais:
 *  - Todo canal nasce em mode: 'off'. Nenhuma chamada externa acontece sem ativação explícita.
 *  - 'draft'  : gera criativo para copiar/colar. Zero chamadas externas.
 *  - 'manual' : Manual assistido — gera texto + link wa.me; o humano revisa e envia;
 *               o app registra o clique e a resposta. Zero custo, zero API.
 *  - 'auto'   : publicação via API oficial com credenciais do próprio usuário (BYOK).
 *               Bloqueado enquanto as credenciais não estiverem completas.
 *  - Sem consentimento registrado do lead, nenhum link de retorno é gerado.
 *  - Credenciais nunca retornam ao frontend nem entram em log.
 */

const CHANNELS = ['instagram', 'facebook', 'whatsapp']
const MODES = ['off', 'draft', 'manual', 'auto']

const digits = s => String(s ?? '').replace(/\D/g, '')

/** Telefone com DDI, só dígitos, 10–15 posições (padrão do piloto original). */
function normalizePhone(phone) {
  const d = digits(phone)
  if (d.length < 10 || d.length > 15) return null
  return d
}

/** Limite seguro do link pré-preenchido do WhatsApp. */
const WA_TEXT_LIMIT = 1000

function buildWaMeLink({ phone, text } = {}) {
  const p = normalizePhone(phone)
  if (!p) throw new Error('Telefone inválido. Use 10 a 15 dígitos com DDI (ex.: 5511999998888).')
  const t = String(text ?? '')
  if (!t.trim()) throw new Error('Mensagem vazia: use o texto do criativo aprovado.')
  if (t.length > WA_TEXT_LIMIT) {
    throw new Error(`Mensagem com ${t.length} caracteres. Limite do link de retorno: ${WA_TEXT_LIMIT}.`)
  }
  return `https://wa.me/${p}?text=${encodeURIComponent(t)}`
}

/** Configuração padrão: tudo desligado, exigindo revisão humana. */
function defaultChannelSettings(channel) {
  return {
    channel,
    mode: 'off',
    dailyLimit: channel === 'whatsapp' ? 20 : 3,
    approvalRequired: true,
    windowStart: '08:00',
    windowEnd: '20:00',
    paidTemplatesAck: false,
  }
}

const TIME_RE = /^([01]\d|2[0-3]):[0-5]\d$/

/** Valida ajustes antes de salvar. Retorna mensagem de erro ou null. */
function validateChannelSettings(channel, patch) {
  if (!CHANNELS.includes(channel)) return `Canal desconhecido: ${channel}. Use: ${CHANNELS.join(', ')}.`
  if (patch.mode !== undefined && !MODES.includes(patch.mode)) {
    return `Modo inválido: ${patch.mode}. Use: ${MODES.join(', ')}.`
  }
  if (patch.dailyLimit !== undefined) {
    const n = Number(patch.dailyLimit)
    if (!Number.isInteger(n) || n < 1 || n > 100) return 'Limite diário precisa ser inteiro entre 1 e 100.'
  }
  for (const k of ['windowStart', 'windowEnd']) {
    if (patch[k] !== undefined && !TIME_RE.test(String(patch[k]))) return `${k} precisa estar no formato HH:MM.`
  }
  if (patch.windowStart !== undefined && patch.windowEnd !== undefined && patch.windowStart >= patch.windowEnd) {
    return 'A janela precisa começar antes de terminar.'
  }
  if (channel === 'whatsapp' && patch.mode === 'auto' && patch.paidTemplatesAck !== true) {
    return 'Templates fora da janela de 24h têm cobrança da Meta. Reconheça o custo (paidTemplatesAck) antes de ativar o modo automático.'
  }
  return null
}

/** Verifica se agora está dentro da janela permitida (hora do servidor). */
function withinWindow(settings, now = new Date()) {
  const hhmm = `${String(now.getHours()).padStart(2, '0')}:${String(now.getMinutes()).padStart(2, '0')}`
  return hhmm >= settings.windowStart && hhmm <= settings.windowEnd
}

/** Indicador de zona de custo para o painel de uso. */
function costZone({ manualSends, approvedItems, autoPosts }) {
  if ((autoPosts || 0) > 0) return { zone: 'atenção', detail: 'Publicação automática ativa — confira limites e custos das plataformas.' }
  if ((manualSends || 0) > 0 || (approvedItems || 0) > 0) return { zone: 'gratuito', detail: 'Fluxo manual assistido: sem chamadas pagas neste mês.' }
  return { zone: 'gratuito', detail: 'Nenhuma atividade externa registrada neste mês.' }
}

module.exports = {
  CHANNELS, MODES, WA_TEXT_LIMIT,
  normalizePhone, buildWaMeLink,
  defaultChannelSettings, validateChannelSettings, withinWindow, costZone,
}
