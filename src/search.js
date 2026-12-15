'use strict'
/**
 * Áreas conhecidas (vindo do catálogo do imobiliária).
 * Em produção, viria de um catálogo central ou banco de dados.
 */
const KNOWN_AREAS = [
  'Centro',
  'Jardins',
  'Vila Madalena',
  'Pinheiros',
  'Itaim Bibi',
  'Moema',
  'Liberdade',
  'Bela Vista',
  'Consolação',
  'Cerqueira César',
]

/**
 * Parser determinístico de notas de busca.
 * Extrai: intenção, áreas, tipos, preço máximo, condomínio mínimo/máximo,
 * quartos mínimos, elevador, vaga.
 *
 * @param {string} note - Texto livre do usuário (ex: "buscar apartamento no Centro até 500 mil, 2 quartos, elevador")
 * @param {string[]} [knownAreas] - Áreas conhecidas (opcional)
 * @returns {{ intent: string, areas: string[], types: string[], max_price: number|null,
 *   max_condo: number|null, min_beds: number|null, elevator: boolean, garage: boolean,
 *   whyNot: string[] }} - Matching explicável
 */
function parseSearchNote(note, knownAreas = KNOWN_AREAS) {
  if (!note || typeof note !== 'string') {
    return {
      intent: 'revisar',
      areas: [], types: [], max_price: null, max_condo: null, min_beds: null,
      elevator: false, garage: false, whyNot: ['Texto de busca inválido ou vazio.'],
    }
  }

  const t = note.toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '').trim()
  if (!t) {
    return {
      intent: 'revisar',
      areas: [], types: [], max_price: null, max_condo: null, min_beds: null,
      elevator: false, garage: false, whyNot: ['Texto de busca vazio após normalização.'],
    }
  }

  // Tokens simples (palavras isoladas)
  const tokens = t.match(/[a-zà-ü]+/g) || []

  // --- Detectar intenção ---
  const intentTrain = {
    busca: ['buscar', 'procurar', ' quero', ' procuro', ' quero encontrar'],
    revisar: ['revisar', 'novos', 'outros'],
  }
  const intentScore = {}
  for (const [k, v] of Object.entries(intentTrain)) {
    intentScore[k] = tokens.filter(w => v.includes(w)).length
  }
  const intent = Object.entries(intentScore).sort((a, b) => b[1] - a[1])[0]?.[0] || 'revisar'

  // --- Detectar áreas ---
  const areas = []
  const areasLower = knownAreas.map(a => a.toLowerCase())
  for (const area of knownAreas) {
    if (t.includes(area.toLowerCase())) {
      areas.push(area)
    }
  }
  // Se o usuário mencionou bairros explicitamente por nome (palavras soltas que coincidem)
  for (const tok of tokens) {
    if (areasLower.includes(tok) && !areas.includes(tok.charAt(0).toUpperCase() + tok.slice(1))) {
      areas.push(tok.charAt(0).toUpperCase() + tok.slice(1))
    }
  }

  // --- Detectar tipos ---
  const types = []
  if (/casa/.test(t)) types.push('Casa')
  if (/apartamento/.test(t) || /apto/.test(t)) types.push('Apartamento')
  if (/terreno/.test(t)) types.push('Terreno')
  if (/comercial/.test(t)) types.push('Comercial')

  // --- Detectar condomínio PRIMEIRO (suporta: "condomínio até R$ 800", "condomínio 800", "cond até 1 mil") ---
  let max_condo = null
  const condoMatch = t.match(/condom[ií]nio\s*(?:de|até|ate|máximo|maximo|max|:)?\s*(?:R\$\s*)?([\d][\d.,]*)\s*(mil|k)?/i)
  if (condoMatch) {
    const raw = condoMatch[1]
    const suffix = (condoMatch[2] || '').toLowerCase()
    let value = raw.includes(',') ? Number(raw.replace(/\./g, '').replace(',', '.')) : Number(raw.replace(/\.(?=\d{3}\b)/g, '').replace(',', '.'))
    const mult = { mil: 1000, k: 1000 }[suffix] || 1
    if (Number.isFinite(value) && value > 0) max_condo = Math.round(value * mult)
  }
  // Remover o trecho do condomínio do texto para o parser de preço não capturá-lo
  const tNoCondo = condoMatch ? t.replace(condoMatch[0], ' ') : t

  // --- Detectar preço máximo (suporta: "até R$ 500.000", "até 500 mil", "até 500k", "até 1,5 milhão") ---
  let max_price = null
  const priceMatch = tNoCondo.match(/(?:até|ate|maximo|máximo|max)\s*(?:R\$\s*)?([\d][\d.,]*)\s*(milhoes|milhão|milhoes|milhao|mil|k)?/i)
  if (priceMatch) {
    const raw = priceMatch[1]
    const suffix = (priceMatch[2] || '').toLowerCase()
    let value = raw.includes(',') ? Number(raw.replace(/\./g, '').replace(',', '.')) : Number(raw.replace(/\.(?=\d{3}\b)/g, '').replace(',', '.'))
    if (!Number.isFinite(value)) value = NaN
    const mult = { mil: 1000, k: 1000, milhao: 1e6, milhões: 1e6, milhoes: 1e6, 'milhão': 1e6 }[suffix] || 1
    if (Number.isFinite(value) && value > 0) max_price = Math.round(value * mult)
  }

  // --- Detectar quartos mínimos ---
  let min_beds = null
  const bedsMatch = t.match(/(?:(\d+)\s*quartos?|(\d+)\s*dormitorios?|(\d+)\s*dorms?)/i)
  if (bedsMatch) {
    // pega o primeiro grupo não-nulo
    for (const g of bedsMatch.slice(1)) {
      if (g && Number(g) > 0) {
        min_beds = Number(g)
        break
      }
    }
  }

  // --- Detectar elevador ---
  const elevator = /elevador/.test(t) && !/sem elevador|nao (preciso|quero).*elevador/.test(t)

  // --- Detectar vaga de garagem ---
  const garage = /vaga|garagem/.test(t) && !/sem (vaga|garagem)|não (preciso|quero).*(vaga|garagem)/.test(t)

  // --- Construir whyNot (motivos de exclusão) ---
  const whyNot = []

  // Se não houver área conhecida
  if (areas.length === 0) {
    whyNot.push('Nenhum bairro reconhecido. Informe um bairro da lista: ' + knownAreas.join(', '))
  }

  // Se não houver tipo de imóvel
  if (types.length === 0) {
    whyNot.push('Nenhum tipo de imóvel reconhecido. Use: Casa, Apartamento, Terreno ou Comercial.')
  }

  // Se não houver preço máximo definido e o usuário mencionou preço
  if (max_price === null && /preco|custo|valor|mil|k/.test(t)) {
    whyNot.push('Preço máximo não informado. Use formato: "até R$ 500.000".')
  }

  // Se o usuário disse "sem elevador" ou "não quero elevador" e o flag ficou true por padrão
  if (elevator && /sem elevador|não (preciso|quero).*elevador/.test(t)) {
    whyNot.push('Elevador desativado pelo usuário.')
    // reverter o flag se o usuário disse explicitamente não quer
    if (/não (preciso|quero).*elevador/.test(t) && !/elevador/.test(t.replace('sem elevador', '').trim())) {
      // keep as is - the regex already handled it
    }
  }

  // Se o usuário disse "sem vaga" ou "não quero vaga" e o flag ficou true
  if (garage && /sem (vaga|garagem)|não (preciso|quero).*(vaga|garagem)/.test(t)) {
    whyNot.push('Vaga de garagem desativada pelo usuário.')
  }

  return {
    intent,
    areas,
    types,
    max_price,
    max_condo,
    min_beds,
    elevator,
    garage,
    whyNot,
  }
}

/**
 * Matching explicável entre um imóvel e um critério de busca.
 *
 * @param {object} property - Objeto de imóvel com: ref, area, price, type, beds, elevator, garage, issues
 * @param {object} criteria - Resultado de parseSearchNote
 * @returns {{ score: number, matched: string[], whyNot: string[] }} - Score 0-100 + explicação
 */
function matchProperty(property, criteria) {
  const matched = []
  const whyNot = []
  let score = 100

  // 1. Bairro
  if (criteria.areas.length > 0) {
    const propertyAreaNorm = String(property.area || '').toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '').trim()
    const hasArea = criteria.areas.some(a => a.toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '').trim() === propertyAreaNorm)
    if (hasArea) {
      matched.push(`bairro "${property.area}"`)
    } else {
      whyNot.push(`bairro "${property.area}" não está nos filtros (${criteria.areas.join(', ')}).`)
      score -= 15
    }
  }

  // 2. Tipo
  if (criteria.types.length > 0) {
    if (criteria.types.includes(String(property.type || ''))) {
      matched.push(`tipo "${property.type}"`)
    } else {
      whyNot.push(`tipo "${property.type}" não corresponde aos filtros (${criteria.types.join(', ')}).`)
      score -= 20
    }
  }

  // 3. Preço máximo
  if (criteria.max_price !== null && property.price !== null) {
    if (property.price <= criteria.max_price) {
      matched.push(`preço R$ ${property.price.toLocaleString('pt-BR')} ≤ R$ ${criteria.max_price.toLocaleString('pt-BR')}`)
    } else {
      whyNot.push(`preço R$ ${property.price.toLocaleString('pt-BR')} > R$ ${criteria.max_price.toLocaleString('pt-BR')}.`)
      score -= 25
    }
  }

  // 4. Condomínio máximo
  if (criteria.max_condo !== null && property.condo !== null) {
    if (property.condo <= criteria.max_condo) {
      matched.push(`condomínio R$ ${property.condo.toLocaleString('pt-BR')} ≤ R$ ${criteria.max_condo.toLocaleString('pt-BR')}`)
    } else {
      whyNot.push(`condomínio R$ ${property.condo.toLocaleString('pt-BR')} > R$ ${criteria.max_condo.toLocaleString('pt-BR')}.`)
      score -= 10
    }
  }

  // 5. Quartos mínimos
  if (criteria.min_beds !== null && property.beds !== null) {
    if (property.beds >= criteria.min_beds) {
      matched.push(`${property.beds} quarto(s) ≥ ${criteria.min_beds}`)
    } else {
      whyNot.push(`${property.beds} quarto(s) < ${criteria.min_beds} mínimos.`)
      score -= 15
    }
  }

  // 6. Elevador
  if (criteria.elevator !== undefined) {
    if (criteria.elevator && (property.elevator === 'sim' || property.elevator === true)) {
      matched.push('elevador confirmado')
    } else if (!criteria.elevator && (property.elevator === 'nao' || property.elevator === false || property.elevator === '?')) {
      // elevador não é requisito, então não pontua nem penaliza
    } else if (criteria.elevator && property.elevator === '?') {
      whyNot.push('Elevador: confirmado necessário, mas status "a confirmar".')
      score -= 5
    } else if (!criteria.elevator && property.elevator === 'sim') {
      // elevador existe mas não é requisito — não penaliza
    }
  }

  // 7. Vaga de garagem
  if (criteria.garage !== undefined) {
    if (criteria.garage && (property.car === 'sim' || property.car === true)) {
      matched.push(' vaga de garagem confirmada')
    } else if (!criteria.garage && (property.car === 'nao' || property.car === false)) {
      // não é requisito
    } else if (criteria.garage && property.car === '?') {
      whyNot.push('Vaga: confirmado necessário, mas status "a confirmar".')
      score -= 5
    }
  }

  // 8. Conferência (data) — se o imóvel estiver vencido, penaliza
  const today = new Date()
  const propDate = new Date(property.date || '2000-01-01')
  const daysSinceConf = Math.floor((today - propDate) / (1000 * 60 * 60 * 24))
  if (daysSinceConf > 30) {
    whyNot.push(`Conferência desatualizada: há ${daysSinceConf} dias. Recomenda-se reconfirmação.`)
    score -= Math.min(20, Math.floor(daysSinceConf / 10)) // no máximo -20 pts
  }

  // Garantir que score fique entre 0 e 100
  score = Math.max(0, Math.min(100, score))

  return { score, matched, whyNot }
}

module.exports = { parseSearchNote, matchProperty, KNOWN_AREAS }
