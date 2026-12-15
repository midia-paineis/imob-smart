'use strict'
/**
 * Áreas conhecidas. Em produção, poderia vir do catálogo do tenant.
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

const norm = s => String(s || '').toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '').trim()

/**
 * Parser determinístico de notas de busca.
 * Campos: intenção, áreas, tipos, preço mín/máx, condomínio, quartos, suítes,
 * banheiros, vagas, área m², aluguel, elevador, vaga, mobiliado, pets, varanda,
 * novo, finalidade (venda/locação).
 */
function parseSearchNote(note, knownAreas = KNOWN_AREAS) {
  const empty = {
    intent: 'revisar', areas: [], types: [],
    min_price: null, max_price: null, max_condo: null,
    min_beds: null, min_suites: null, min_bathrooms: null, min_parking: null, min_area_m2: null,
    max_rent: null,
    elevator: null, garage: null, furnished: null, pets: null, balcony: null, newBuild: null,
    purpose: null, whyNot: [],
  }
  if (!note || typeof note !== 'string') return { ...empty, whyNot: ['Texto de busca inválido ou vazio.'] }
  const t = norm(note)
  if (!t) return { ...empty, whyNot: ['Texto de busca vazio após normalização.'] }

  // --- Intenção ---
  const intentScore = {
    busca: (t.match(/\b(buscar|procurar|quero|procuro|encontrar|interesse)\b/g) || []).length,
    revisar: (t.match(/\b(revisar|outros|alternativ)/g) || []).length,
  }
  const intent = Object.entries(intentScore).sort((a, b) => b[1] - a[1])[0]?.[0] || 'busca'

  // --- Áreas ---
  const areas = knownAreas.filter(a => t.includes(norm(a)))

  // --- Tipos (com sinônimos) ---
  const types = []
  if (/\b(casa|sobrado)\b/.test(t)) types.push('Casa')
  if (/\b(apartamento|apto)\b/.test(t)) types.push('Apartamento')
  if (/\b(terreno|lote)\b/.test(t)) types.push('Terreno')
  if (/\b(comercial|sala|loja|galpao)\b/.test(t)) types.push('Comercial')

  // --- Finalidade ---
  const purpose = /\b(aluguel|locacao|locar|alugar)\b/.test(t) ? 'locacao'
    : (/\b(comprar|compra|a venda)\b/.test(t) ? 'venda' : null)

  // --- Condomínio (extraído antes do preço e removido do texto) ---
  let max_condo = null
  const condoMatch = t.match(/condom[ií]nio\s*(?:de|até|ate|máximo|maximo|max|:)?\s*(?:R\$\s*)?([\d][\d.,]*)\s*(mil|k)?/i)
  if (condoMatch) {
    const mult = { mil: 1000, k: 1000 }[(condoMatch[2] || '').toLowerCase()] || 1
    const raw = condoMatch[1]
    const v = raw.includes(',') ? Number(raw.replace(/\./g, '').replace(',', '.')) : Number(raw.replace(/\.(?=\d{3}\b)/g, '').replace(',', '.'))
    if (Number.isFinite(v) && v > 0) max_condo = Math.round(v * mult)
  }
  const tNoCondo = condoMatch ? t.replace(condoMatch[0], ' ') : t

  // --- Aluguel máximo (extraído ANTES do preço genérico e removido do texto) ---
  let max_rent = null
  const rentMatch = tNoCondo.match(/(?:aluguel|locac)[a-z]*[^\d]{0,30}?(?:R\$\s*)?([\d][\d.,]*)\s*(mil|k)?/i)
  if (rentMatch) {
    const raw = rentMatch[1]
    const v = raw.includes(',') ? Number(raw.replace(/\./g, '').replace(',', '.')) : Number(raw.replace(/\.(?=\d{3}\b)/g, '').replace(',', '.'))
    if (Number.isFinite(v) && v > 0) max_rent = Math.round(v)
  }
  const tPrice = rentMatch ? tNoCondo.replace(rentMatch[0], ' ') : tNoCondo

  // --- Preço mínimo e máximo ---
  let min_price = null
  let max_price = null
  const parseNum = (raw, suffixRaw, inheritedMult = 1) => {
    const mult = { mil: 1000, k: 1000, milhao: 1e6, milhoes: 1e6, 'milhão': 1e6, 'milhões': 1e6 }[(suffixRaw || '').toLowerCase()] || inheritedMult
    const v = raw.includes(',') ? Number(raw.replace(/\./g, '').replace(',', '.')) : Number(raw.replace(/\.(?=\d{3}\b)/g, '').replace(',', '.'))
    return Number.isFinite(v) && v > 0 ? Math.round(v * mult) : null
  }
  const rangeMatch = tPrice.match(/entre\s*(?:R\$\s*)?([\d][\d.,]*)\s*(mil|k|milhoes|milhao|milhões|milhão)?\s*(?:e|a|ate|até)\s*(?:R\$\s*)?([\d][\d.,]*)\s*(mil|k|milhoes|milhao|milhões|milhão)?/i)
  if (rangeMatch) {
    // Se só o segundo número tem sufixo ("entre 300 e 500 mil"), o primeiro herda a escala
    const SUF = { mil: 1000, k: 1000, milhao: 1e6, milhoes: 1e6, 'milhão': 1e6, 'milhões': 1e6 }
    const secondMult = SUF[(rangeMatch[4] || '').toLowerCase()] || 1
    const firstMult = rangeMatch[2] ? (SUF[rangeMatch[2].toLowerCase()] || 1) : secondMult
    min_price = parseNum(rangeMatch[1], rangeMatch[2] || '', firstMult)
    max_price = parseNum(rangeMatch[3], rangeMatch[4], secondMult)
  } else {
    const maxMatch = tPrice.match(/(?:até|ate|maximo|máximo|max)\s*(?:R\$\s*)?([\d][\d.,]*)\s*(mil|k|milhoes|milhao|milhões|milhão)?/i)
    if (maxMatch) max_price = parseNum(maxMatch[1], maxMatch[2])
    const minMatch = tPrice.match(/(?:a partir de|de|minimo|mínimo|acima de)\s*(?:R\$\s*)?([\d][\d.,]*)\s*(mil|k|milhoes|milhao|milhões|milhão)?/i)
    if (minMatch) min_price = parseNum(minMatch[1], minMatch[2])
  }

  // --- Quartos, suítes, banheiros, vagas, área ---
  let min_beds = null, min_suites = null, min_bathrooms = null, min_parking = null, min_area_m2 = null
  const bedsMatch = t.match(/(\d+)\s*(?:quartos?|dormitorios?|dorms?)/i)
  if (bedsMatch) min_beds = Number(bedsMatch[1])
  const suiteMatch = t.match(/(\d+)\s*suites?/i)
  if (suiteMatch) min_suites = Number(suiteMatch[1])
  const bathMatch = t.match(/(\d+)\s*(?:banheiros?|banhos?|wc)\b/i)
  if (bathMatch) min_bathrooms = Number(bathMatch[1])
  const parkMatch = t.match(/(\d+)\s*(?:vagas?|garagens?)\b/i)
  if (parkMatch) min_parking = Number(parkMatch[1])
  const areaMatch = t.match(/(\d+)\s*(?:m2|metros quadrados|metros)\b/i)
  if (areaMatch) min_area_m2 = Number(areaMatch[1])

  // --- Booleanos em 3 estados (true/false/null) ---
  const boolOf = (wordRe, negRe) => (negRe.test(t) ? false : (wordRe.test(t) ? true : null))
  const elevator = boolOf(/\belevador\b/, /sem elevador/)
  const garage = boolOf(/\b(vaga|garagem)\b/, /sem (vaga|garagem)/)
  const furnished = boolOf(/\b(mobiliado|mobiliada)\b/, /sem mobilia|nao mobiliado/)
  const pets = boolOf(/\b(pets?|animais)\b/, /sem pets|proibido (pets|animais)/)
  const balcony = boolOf(/\b(varanda|sacada|terraca)\b/, /sem (varanda|sacada)/)
  const newBuild = boolOf(/\b(novo|nova|estrear|estreia|zero)\b/, /usado|seminovo/)

  const whyNot = []
  if (areas.length === 0) whyNot.push('Nenhum bairro reconhecido. Bairros atuais: ' + knownAreas.join(', '))
  if (types.length === 0) whyNot.push('Nenhum tipo reconhecido. Use: Casa, Apartamento, Terreno ou Comercial.')

  return {
    intent, areas, types,
    min_price, max_price, max_condo,
    min_beds, min_suites, min_bathrooms, min_parking, min_area_m2,
    max_rent,
    elevator, garage, furnished, pets, balcony, newBuild,
    purpose, whyNot,
  }
}

/**
 * Matching explicável entre imóvel e critérios.
 * property: { area, type, price, rent, condo, beds, suites, bathrooms,
 *             parking_spaces, area_m2, elevator, furnished, pet_friendly,
 *             balcony, condition, purpose, date, created_at }
 * criteria: saída de parseSearchNote.
 * Retorna { score, matched, whyNot } com score 0–100.
 */
function matchProperty(property, criteria) {
  const matched = []
  const whyNot = []
  let score = 100

  const bool = v => v === true || v === 'sim'

  // Finalidade: imóvel de venda não entra em busca de locação (e vice-versa)
  if (criteria.purpose === 'locacao' && property.rent == null) {
    whyNot.push('Busca de locação, mas o imóvel não tem valor de aluguel.')
    score -= 30
  }
  if (criteria.purpose === 'venda' && property.rent != null && property.price == null) {
    whyNot.push('Busca de compra, mas o imóvel só tem aluguel.')
    score -= 30
  }

  // Bairro
  if (criteria.areas.length > 0) {
    const propArea = norm(property.area)
    if (criteria.areas.some(a => norm(a) === propArea)) matched.push(`bairro "${property.area}"`)
    else { whyNot.push(`bairro "${property.area}" fora dos filtros.`); score -= 15 }
  }

  // Tipo
  if (criteria.types.length > 0) {
    if (criteria.types.includes(String(property.type || ''))) matched.push(`tipo "${property.type}"`)
    else { whyNot.push(`tipo "${property.type}" ≠ filtros (${criteria.types.join(', ')}).`); score -= 20 }
  }

  // Preço (venda)
  if (criteria.max_price != null && property.price != null) {
    if (property.price <= criteria.max_price) matched.push(`preço ${fmtBRL(property.price)} ≤ ${fmtBRL(criteria.max_price)}`)
    else { whyNot.push(`preço ${fmtBRL(property.price)} > ${fmtBRL(criteria.max_price)}.`); score -= 25 }
  }
  if (criteria.min_price != null && property.price != null) {
    if (property.price >= criteria.min_price) matched.push(`preço ${fmtBRL(property.price)} ≥ ${fmtBRL(criteria.min_price)}`)
    else { whyNot.push(`preço ${fmtBRL(property.price)} < mínimo ${fmtBRL(criteria.min_price)}.`); score -= 10 }
  }

  // Condomínio
  if (criteria.max_condo != null && property.condo != null) {
    if (property.condo <= criteria.max_condo) matched.push(`condomínio ${fmtBRL(property.condo)} ≤ ${fmtBRL(criteria.max_condo)}`)
    else { whyNot.push(`condomínio ${fmtBRL(property.condo)} > ${fmtBRL(criteria.max_condo)}.`); score -= 10 }
  }

  // Aluguel
  if (criteria.max_rent != null && property.rent != null) {
    if (property.rent <= criteria.max_rent) matched.push(`aluguel ${fmtBRL(property.rent)} ≤ ${fmtBRL(criteria.max_rent)}`)
    else { whyNot.push(`aluguel ${fmtBRL(property.rent)} > ${fmtBRL(criteria.max_rent)}.`); score -= 25 }
  }

  // Quartos, suítes, banheiros, vagas
  if (criteria.min_beds != null && property.beds != null) {
    if (property.beds >= criteria.min_beds) matched.push(`${property.beds} quarto(s) ≥ ${criteria.min_beds}`)
    else { whyNot.push(`${property.beds} quarto(s) < ${criteria.min_beds}.`); score -= 15 }
  }
  if (criteria.min_suites != null && property.suites != null) {
    if (property.suites >= criteria.min_suites) matched.push(`${property.suites} suíte(s) ≥ ${criteria.min_suites}`)
    else { whyNot.push(`${property.suites} suíte(s) < ${criteria.min_suites}.`); score -= 10 }
  }
  if (criteria.min_bathrooms != null && property.bathrooms != null) {
    if (property.bathrooms >= criteria.min_bathrooms) matched.push(`${property.bathrooms} banheiro(s) ≥ ${criteria.min_bathrooms}`)
    else { whyNot.push(`${property.bathrooms} banheiro(s) < ${criteria.min_bathrooms}.`); score -= 8 }
  }
  if (criteria.min_parking != null && property.parking_spaces != null) {
    if (property.parking_spaces >= criteria.min_parking) matched.push(`${property.parking_spaces} vaga(s) ≥ ${criteria.min_parking}`)
    else { whyNot.push(`${property.parking_spaces} vaga(s) < ${criteria.min_parking}.`); score -= 12 }
  }
  // Vaga pedida sem número ("com vaga")
  if (criteria.garage === true && property.parking_spaces != null) {
    if (property.parking_spaces > 0) matched.push(`${property.parking_spaces} vaga(s)`)
    else { whyNot.push('sem vaga de garagem.'); score -= 12 }
  }

  // Área mínima
  if (criteria.min_area_m2 != null && property.area_m2 != null) {
    if (property.area_m2 >= criteria.min_area_m2) matched.push(`${property.area_m2} m² ≥ ${criteria.min_area_m2} m²`)
    else { whyNot.push(`${property.area_m2} m² < ${criteria.min_area_m2} m².`); score -= 12 }
  }

  // Atributos booleanos
  const attr = (name, label, crit, propVal) => {
    if (crit === true) {
      if (bool(propVal)) matched.push(label)
      else { whyNot.push(`sem ${label}.`); score -= 8 }
    } else if (crit === false && bool(propVal)) {
      // usuário não quer, mas o imóvel tem: não penaliza
    }
  }
  attr('elevator', 'elevador', criteria.elevator, property.elevator)
  attr('furnished', 'mobiliado', criteria.furnished, property.furnished)
  attr('pets', 'aceita pets', criteria.pets, property.pet_friendly)
  attr('balcony', 'varanda', criteria.balcony, property.balcony)

  // Condição novo
  if (criteria.newBuild === true) {
    if (String(property.condition || '') === 'novo') matched.push('imóvel novo')
    else { whyNot.push(`condição "${property.condition}" ≠ novo.`); score -= 8 }
  }

  // Conferência (data) — penaliza imóvel desatualizado
  const confDate = property.date || property.conference_date || (property.created_at ? String(property.created_at).slice(0, 10) : null)
  if (confDate) {
    const days = Math.floor((Date.now() - new Date(confDate).getTime()) / 86400000)
    if (days > 30) {
      whyNot.push(`conferência há ${days} dias.`)
      score -= Math.min(20, Math.floor(days / 10))
    }
  }

  return { score: Math.max(0, Math.min(100, score)), matched, whyNot }
}

function fmtBRL(v) {
  return Number(v).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL', maximumFractionDigits: 0 })
}

module.exports = { parseSearchNote, matchProperty, KNOWN_AREAS }
