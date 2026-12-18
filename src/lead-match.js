'use strict'

/**
 * Lead Match — perfis de busca do lead e match reverso (imóvel → leads).
 *
 * O lead declara o que quer (critérios); o sistema cruza com o catálogo
 * e também faz o caminho inverso: dado um imóvel, lista os leads
 * compatíveis COM consentimento ativo e link wa.me pronto (manual assistido).
 *
 * Nada é enviado automaticamente. O link é aberto pelo corretor, que revisa
 * e envia — o app registra o clique e a resposta.
 */

const { matchProperty } = require('./search')

/** Normaliza e valida o perfil declarado do lead. */
function buildLeadProfile(input = {}) {
  const p = {
    purpose: ['venda', 'locacao'].includes(input.purpose) ? input.purpose : null,
    areas: Array.isArray(input.areas) ? input.areas.map(a => String(a).trim()).filter(Boolean).slice(0, 10) : [],
    types: Array.isArray(input.types) ? input.types.map(t => String(t).trim()).filter(Boolean).slice(0, 5) : [],
    min_beds: Number.isInteger(input.min_beds) && input.min_beds >= 0 ? input.min_beds : null,
    min_parking: Number.isInteger(input.min_parking) && input.min_parking >= 0 ? input.min_parking : null,
    min_area_m2: Number.isInteger(input.min_area_m2) && input.min_area_m2 > 0 ? input.min_area_m2 : null,
    max_price: Number.isInteger(input.max_price) && input.max_price > 0 ? input.max_price : null,
    max_rent: Number.isInteger(input.max_rent) && input.max_rent > 0 ? input.max_rent : null,
    max_condo: Number.isInteger(input.max_condo) && input.max_condo > 0 ? input.max_condo : null,
    furnished: input.furnished === true ? true : null,
    pets: input.pets === true ? true : null,
    balcony: input.balcony === true ? true : null,
    elevator: input.elevator === true ? true : null,
    notes: String(input.notes || '').slice(0, 500),
  }
  return p
}

/** Converte o perfil em critérios compatíveis com matchProperty. */
function profileToCriteria(profile) {
  return {
    intent: 'busca',
    areas: profile.areas || [],
    types: profile.types || [],
    min_price: null, max_price: profile.max_price ?? null,
    max_condo: profile.max_condo ?? null,
    min_beds: profile.min_beds ?? null,
    min_suites: null, min_bathrooms: null,
    min_parking: profile.min_parking ?? null,
    min_area_m2: profile.min_area_m2 ?? null,
    max_rent: profile.max_rent ?? null,
    elevator: profile.elevator ?? null,
    garage: null, furnished: profile.furnished ?? null,
    pets: profile.pets ?? null, balcony: profile.balcony ?? null,
    newBuild: null, purpose: profile.purpose ?? null, whyNot: [],
  }
}

/** Dado um lead (com perfil) e o catálogo, retorna imóveis compatíveis ordenados. */
function matchPropertiesForLead(profile, properties, minScore = 60) {
  const criteria = profileToCriteria(profile)
  return (properties || [])
    .filter(p => p.status === 'disponivel')
    // Finalidade explícita exclui: locação exige aluguel; venda exige preço
    .filter(p => profile.purpose === 'locacao' ? p.rent != null : profile.purpose === 'venda' ? p.price != null : true)
    .map(p => ({ ...p, ...matchProperty(p, criteria) }))
    .filter(p => p.score >= minScore)
    .sort((a, b) => b.score - a.score)
}

/** Perfil tem critérios mínimos? (evita casar 100% com lead sem perfil definido) */
function hasMeaningfulProfile(profile) {
  const p = profile || {}
  return Boolean((p.areas && p.areas.length) || (p.types && p.types.length) ||
    p.max_price != null || p.max_rent != null || p.min_beds != null || p.min_area_m2 != null)
}

/**
 * Match reverso: dado um imóvel, encontra leads compatíveis (com e sem consentimento).
 * Lead com consentimento ou bloqueado aparece SEM link wa.me, só para decisão humana.
 */
function matchLeadsForProperty(property, leads, minScore = 60) {
  const results = []
  for (const lead of leads || []) {
    const profile = lead.profile || {}
    const scoreOnly = m => ({
      leadId: lead.id, name: lead.name, phone: lead.phone,
      score: Math.max(0, Math.min(100, m.score)),
      matched: m.matched, whyNot: m.whyNot,
      consent: !!lead.consent, blocked: !!lead.blocked,
      waLink: null, contactBlocked: true,
    })
    if (!lead.consent || lead.blocked) {
      if (!hasMeaningfulProfile(profile)) continue
      const m = matchProperty(property, profileToCriteria(profile))
      if (Math.max(0, Math.min(100, m.score)) >= minScore) results.push(scoreOnly(m))
      continue
    }
    if (!hasMeaningfulProfile(profile)) continue
    if (!hasMeaningfulProfile(profile)) continue
    const criteria = profileToCriteria(profile)
    const m = matchProperty(property, criteria)

    // Ajustes de compatibilidade que o matchProperty não cobre (direção inversa):
    // lead quer alugar → imóvel precisa ter aluguel dentro do teto do lead
    if (profile.purpose === 'locacao' && property.rent != null && profile.max_rent != null) {
      if (property.rent <= profile.max_rent) m.matched.push(`aluguel dentro do teto (${profile.max_rent})`)
      else { m.whyNot.push(`aluguel acima do teto do lead.`); m.score -= 25 }
    }
    if (profile.purpose === 'venda' && profile.max_price != null && property.price != null) {
      if (property.price <= profile.max_price) m.matched.push(`preço dentro do orçamento`)
      else { m.whyNot.push(`preço acima do orçamento do lead.`); m.score -= 25 }
    }

    const score = Math.max(0, Math.min(100, m.score))
    if (score >= minScore) {
      const message = buildLeadPropertyMessage(m.name, property)
      results.push({
        leadId: lead.id, name: lead.name, phone: lead.phone,
        score, matched: m.matched, whyNot: m.whyNot,
        consent: !!lead.consent, blocked: !!lead.blocked,
        waLink: `https://wa.me/${String(lead.phone).replace(/\D/g, '')}?text=${encodeURIComponent(message.slice(0, 1000))}`,
        mode: 'manual',
      })
    }
  }
  return results.sort((a, b) => b.score - a.score)
}

/** Texto da mensagem wa.me para abordar o lead sobre um imóvel específico. */
function buildLeadPropertyMessage(leadName, property) {
  const parts = [`Olá, ${leadName || ''}!`.trim(), 'Encontrei um imóvel que pode combinar com o que você procura:']
  if (property.type) parts.push(`• ${property.type} em ${property.area || '—'}${property.city ? `, ${property.city}` : ''}`)
  if (property.price != null) parts.push(`• Venda: R$ ${Number(property.price).toLocaleString('pt-BR')}`)
  if (property.rent != null) parts.push(`• Aluguel: R$ ${Number(property.rent).toLocaleString('pt-BR')}/mês`)
  if (property.condo != null) parts.push(`• Condomínio: R$ ${Number(property.condo).toLocaleString('pt-BR')}/mês`)
  const det = [property.beds != null && `${property.beds} quarto(s)`, property.parking_spaces > 0 && `${property.parking_spaces} vaga(s)`, property.area_m2 != null && `${property.area_m2} m²`, property.furnished && 'mobiliado'].filter(Boolean).join(', ')
  if (det) parts.push(`• ${det}`)
  parts.push(`• Ref: ${property.ref}`)
  parts.push('Posso te enviar mais detalhes e fotos?')
  return parts.join('\n')
}

module.exports = { buildLeadProfile, profileToCriteria, matchPropertiesForLead, matchLeadsForProperty, buildLeadPropertyMessage }
