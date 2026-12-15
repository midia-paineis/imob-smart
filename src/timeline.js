'use strict'
/**
 * Timeline omnichannel — agrega eventos de múltiplas fontes.
 *
 * Cada evento tem: id, source, kind, created_at, content (resumo).
 * O aggregator mantém a ordem cronológica descrescente.
 *
 * Fontes suportadas:
 * - WhatsApp (eventos de lead, visita, SAIR)
 * - Formulário (portal, lead, appraise)
 * - Visita (agendada, confirmada)
 * - Proposta (recebida, aceite, fechada)
 *
 * Uso típico:
 *   const agg = new TimelineAggregator()
 *   agg.addWhatsAppLead({ id: 'w-1', created_at, content: '...' })
 *   agg.addFormLead({ id: 'f-1', created_at, content: '...' })
 *   agg.addVisit({ id: 'v-1', created_at, content: '...' })
 *   agg.addDeal({ id: 'p-1', created_at, content: '...' })
 *   const sorted = agg.getSorted()
 */
class TimelineAggregator {
  constructor() {
    this.events = []
  }

  /** Adicionar evento de lead via WhatsApp */
  addWhatsAppLead({ id, created_at, body, phone }) {
    const normalizedBody = (body || '').trim().replace(/\s+/g, ' ').substring(0, 200)
    this.events.push({
      id,
      source: 'WhatsApp',
      kind: 'lead',
      created_at: created_at || new Date().toISOString(),
      content: `Lead WhatsApp${phone ? ` de ${phone.slice(-4)}` : ''}: ${normalizedBody}`,
    })
  }

  /** Adicionar lead via formulário (portal) */
  addFormLead({ id, created_at, name, phone, note, kind = 'lead', city, uf }) {
    const content = ['Formulário']
    if (name) content.push(`Nome: ${name}`)
    if (phone) content.push(`Fone: ${phone}`)
    if (note) content.push(`Nota: ${note.substring(0, 100)}`)
    if (city) content.push(`Cidade: ${city}`)
    if (uf) content.push(`UF: ${uf}`)
    this.events.push({
      id,
      source: 'Formulário',
      kind,
      created_at: created_at || new Date().toISOString(),
      content: content.join(' | '),
    })
  }

  /** Adicionar evento de visita */
  addVisit({ id, created_at, ref, status, personName }) {
    const content = []
    if (ref) content.push(`Imóvel: ${ref}`)
    if (status) content.push(`Status: ${status}`)
    if (personName) content.push(`Visitante: ${personName}`)
    this.events.push({
      id,
      source: 'Visita',
      kind: 'visit',
      created_at: created_at || new Date().toISOString(),
      content: content.join(' | ') || 'Visita registrada',
    })
  }

  /** Adicionar evento de proposta/deal */
  addDeal({ id, created_at, ref, value, status, personName }) {
    const content = []
    if (ref) content.push(`Imóvel: ${ref}`)
    if (value) content.push(`Valor: R$ ${value.toLocaleString('pt-BR')}`)
    if (status) content.push(`Status: ${status}`)
    if (personName) content.push(`Interessado: ${personName}`)
    this.events.push({
      id,
      source: 'Proposta',
      kind: 'deal',
      created_at: created_at || new Date().toISOString(),
      content: content.join(' | ') || 'Proposta registrada',
    })
  }

  /** Obter eventos ordenados do mais novo para o mais velho */
  getSorted() {
    return this.events
      .slice()
      .sort((a, b) => new Date(b.created_at) - new Date(a.created_at))
  }

  /** Filtrar por kind */
  getByKind(kind) {
    return this.events.filter(e => e.kind === kind)
  }

  /** Filtrar por source */
  getBySource(source) {
    return this.events.filter(e => e.source === source)
  }

  /** Contagem por source */
  getStats() {
    const stats = {}
    for (const e of this.events) {
      stats[e.source] = (stats[e.source] || 0) + 1
    }
    return stats
  }

  /** Contagem por kind */
  getKindStats() {
    const stats = {}
    for (const e of this.events) {
      stats[e.kind] = (stats[e.kind] || 0) + 1
    }
    return stats
  }
}

module.exports = { TimelineAggregator }
