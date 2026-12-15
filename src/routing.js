'use strict'
/**
 * Roteador round-robin de leads.
 *
 * Configuração:
 * - city: cidade/UF do lead
 * - objective: 'venda' ou 'locacao'
 * - agents: array de objetos com { id, name, max_leads_per_day, current_today }
 * - rules: { round_robin: boolean, sla_minutes: number, fallback: string }
 *
 * Retorna o próximo agente elegível e incrementa o contador.
 *
 * Se ninguém estiver dentro do limite, usa o fallback ou o agente com menor carga.
 */
class LeadRouter {
  constructor(config = {}) {
    this.city = config.city || ''
    this.objective = config.objective || 'venda'
    this.agents = (config.agents || []).map(a => ({
      id: a.id,
      name: a.name,
      max_leads_per_day: a.max_leads_per_day ?? 10,
      current_today: a.current_today ?? 0,
      total_assigned: a.total_assigned ?? 0,
    }))
    this.rules = { ...config.rules, round_robin: config.rules?.round_robin ?? true, sla_minutes: config.rules?.sla_minutes ?? 30 }
    this.lastIndex = config.lastIndex ?? -1
    this.lastReset = Date.now()
    this.assignedLog = [] // para auditoria
  }

  /** Resetar contadores diários (chamar ao começar cada dia) */
  resetDailyCounters() {
    const now = Date.now()
    if (now - this.lastReset >= 24 * 60 * 60 * 1000) {
      this.agents.forEach(a => { a.current_today = 0 })
      this.lastReset = now
    }
  }

  /** Obter agente elegível (com carga abaixo do máximo) */
  getEligible() {
    this.resetDailyCounters()
    const eligible = this.agents.filter(a => a.current_today < a.max_leads_per_day)
    return eligible
  }

  /** Obter o próximo agente pelo round-robin */
  getNext() {
    const eligible = this.getEligible()

    if (eligible.length === 0) {
      // Todos acima do limite — usar fallback ou o de menor carga
      if (this.rules.fallback) {
        const fallback = this.agents.find(a => a.id === this.rules.fallback)
        if (fallback) {
          fallback.current_today++
          this.assignedLog.push({ agentId: fallback.id, kind: 'round_robin_fallback', timestamp: new Date().toISOString() })
          return fallback
        }
      }
      // Fallback: agente com menor carga atual
      const byLoad = [...this.agents].sort((a, b) => a.current_today - b.current_today)
      const chosen = byLoad[0]
      chosen.current_today++
      this.assignedLog.push({ agentId: chosen.id, kind: 'round_robin_overflow', timestamp: new Date().toISOString() })
      return chosen
    }

    // Round-robin entre os elegíveis
    const startIndex = (this.lastIndex + 1) % eligible.length
    this.lastIndex = (this.lastIndex + 1) % this.agents.length // avança no pool total
    const chosen = eligible[startIndex]
    chosen.current_today++
    this.assignedLog.push({ agentId: chosen.id, kind: 'round_robin', timestamp: new Date().toISOString() })
    return chosen
  }

  /** Verificar se SLA foi respeitado (tempo desde lead até primeira atribuição) */
  checkSla(leadCreatedAt, agentAssignedAt) {
    if (!leadCreatedAt || !agentAssignedAt) return { ok: false, minutes: null, message: 'Datas incompletas' }
    const diffMs = new Date(agentAssignedAt) - new Date(leadCreatedAt)
    const minutes = Math.round(diffMs / (1000 * 60))
    const ok = minutes <= this.rules.sla_minutes
    return { ok, minutes, message: ok ? `SLA respeitado: ${minutes} min (limite ${this.rules.sla_minutes} min)` : `SLA violado: ${minutes} min (limite ${this.rules.sla_minutes} min)` }
  }

  /** Estatísticas atuais */
  getStats() {
    return {
      totalAgents: this.agents.length,
      agents: this.agents.map(a => ({
        id: a.id,
        name: a.name,
        current_today: a.current_today,
        max_leads_per_day: a.max_leads_per_day,
        utilisation: a.current_today / a.max_leads_per_day,
      })),
      lastReset: this.lastReset,
      assignedToday: this.assignedLog.length,
    }
  }
}

module.exports = { LeadRouter }
