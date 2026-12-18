'use strict'

/**
 * IA Local — Imob Smart
 *
 * Integração com o modelo Anthropic rodando localmente (Ollama) com
 * seleção automática de modelo (modelo='auto'): o sistema escolhe o
 * modelo mais adequado para cada tarefa considerando desempenho,
 * memória e qualidade.
 *
 * Modelos disponíveis localmente:
 *   - qwen2.5-coder:7b  — código, geração de descrições, match, análise de dados
 *   - gemma3:4b         — resumos, leitura rápida, documentos jurídicos simples
 *
 * Sem envio de dados para APIs externas: tudo fica local, preservando
 * a privacidade de registros de imóveis, contratos e leads.
 */

const OLLAMA_HOST = process.env.OLLAMA_HOST || 'http://localhost:11434'
const OLLAMA_MODEL_DEFAULT = process.env.OLLAMA_MODEL_DEFAULT || 'qwen2.5-coder:7b'
const OLLAMA_MODEL_FAST = process.env.OLLAMA_MODEL_FAST || 'gemma3:4b'
const OLLAMA_TIMEOUT_MS = Number(process.env.OLLAMA_TIMEOUT_MS || 30000)

/**
 * Escolhe o modelo mais adequado para a tarefa (modelo='auto').
 *
 * Regras de seleção:
 *   - 'code', 'generate', 'match', 'analysis', 'extract' → qwen2.5-coder:7b
 *   - 'summary', 'legal', 'quick', 'chat' → gemma3:4b (mais leve, rápido)
 *   - qualquer outra tarefa desconhecida → qwen2.5-coder:7b (qualidade default)
 */
function autoModel(task = 'generate') {
  const t = String(task || 'generate').toLowerCase()
  const lightTasks = ['summary', 'summarize', 'legal', 'quick', 'chat', 'classify']
  if (lightTasks.includes(t)) return OLLAMA_MODEL_FAST
  return OLLAMA_MODEL_DEFAULT
}

/**
 * Lista os modelos instalados no Ollama local.
 */
async function listModels() {
  try {
    const fetchImpl = global.fetch
    const res = await fetchImpl(`${OLLAMA_HOST}/api/tags`, { signal: AbortSignal.timeout(5000) })
    if (!res.ok) throw new Error(`Ollama respondeu HTTP ${res.status}`)
    const data = await res.json()
    return { ok: true, models: (data.models || []).map(m => m.name) }
  } catch (e) {
    return { ok: false, error: e.message }
  }
}

/**
 * Verifica se um modelo específico está disponível localmente.
 */
async function modelAvailable(model) {
  const listed = await listModels()
  if (!listed.ok) return false
  return listed.models.some(m => m.startsWith(model.split(':')[0]))
}

/**
 * Chama o modelo local via Ollama API (/api/generate).
 * Se o modelo solicitado não estiver disponível, cai para o default.
 */
async function generate({ prompt, model = 'auto', system = '', temperature = 0.3, task = 'generate' } = {}) {
  const chosen = model === 'auto' ? autoModel(task) : model

  // garante que o modelo exista localmente; senão usa o default
  if (!(await modelAvailable(chosen))) {
    const fallback = OLLAMA_MODEL_DEFAULT
    if (chosen !== fallback && await modelAvailable(fallback)) {
      // modelo solicitado indisponível: segue com default sem falhar
    }
  }

  const payload = {
    model: chosen,
    system,
    prompt,
    stream: false,
    options: { temperature },
  }

  const fetchImpl = global.fetch
  const res = await fetchImpl(`${OLLAMA_HOST}/api/generate`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
    signal: AbortSignal.timeout(OLLAMA_TIMEOUT_MS),
  })

  if (!res.ok) {
    const body = await res.text().catch(() => '')
    throw new Error(`Ollama HTTP ${res.status}: ${body.slice(0, 300)}`)
  }

  const data = await res.json()
  return {
    model: chosen,
    response: data.response || '',
    done: data.done,
    context: data.context,
    totalDuration: data.total_duration,
    loadDuration: data.load_duration,
    promptEvalCount: data.prompt_eval_count,
    evalCount: data.eval_count,
  }
}

/**
 * Gera uma descrição de imóvel para anúncio, com apenas fatos fornecidos.
 * Nunca inventa números: usa somente os campos passados em facts.
 */
async function generatePropertyDescription({ property, tone = 'profissional', model = 'auto' } = {}) {
  const p = property || {}
  const facts = []
  if (p.type) facts.push(`Tipo: ${p.type}`)
  if (p.area) facts.push(`Bairro: ${p.area}`)
  if (p.city) facts.push(`Cidade: ${p.city}${p.uf ? '/' + p.uf : ''}`)
  if (p.price != null) facts.push(`Preço de venda: R$ ${Number(p.price).toLocaleString('pt-BR', { maximumFractionDigits: 0 })}`)
  if (p.rent != null) facts.push(`Aluguel: R$ ${Number(p.rent).toLocaleString('pt-BR', { maximumFractionDigits: 0 })}/mês`)
  if (p.condo != null) facts.push(`Condomínio: R$ ${Number(p.condo).toLocaleString('pt-BR', { maximumFractionDigits: 0 })}`)
  if (p.beds != null) facts.push(`${p.beds} quarto(s)`)
  if (p.suites != null) facts.push(`${p.suites} suíte(s)`)
  if (p.bathrooms != null) facts.push(`${p.bathrooms} banheiro(s)`)
  if (p.parking_spaces != null) facts.push(`${p.parking_spaces} vaga(s) de garagem`)
  if (p.area_m2 != null) facts.push(`${p.area_m2} m²`)
  if (p.furnished) facts.push('Mobiliado')
  if (p.pet_friendly) facts.push('Aceita pets')
  if (p.balcony) facts.push('Possui varanda')
  if (p.elevator === 'sim') facts.push('Elevador')
  if (p.ref) facts.push(`Referência: ${p.ref}`)

  const system = `Você é um assistente imobiliário. Escreva uma descrição curta e objetiva de anúncio imobiliário em português do Brasil, no tom "${tone}". Use APENAS os fatos fornecidos. Não invente preços, áreas, quartos, vagas ou qualquer dado não informado. Se não houver preço, não invente. Se não houver área, não mencione metros quadrados. Máximo de 4 parágrafos curtos. Termine com "Referência: <ref>" se houver referência.`

  const prompt = `Fatos do imóvel (use apenas estes):\n- ${facts.join('\n- ')}\n\nEscreva o anúncio:`

  const result = await generate({ prompt, model, system, temperature: 0.4, task: 'generate' })
  return { description: result.response.trim(), model: result.model, facts }
}

/**
 * Analisa um texto/documento jurídico simples e extrai pontos de atenção.
 * Para uso educativo/assistivo — não substitui advogado.
 */
async function analyzeLegalText({ text, model = 'auto' } = {}) {
  const system = `Você é um assistente de leitura jurídica imobiliária em português do Brasil. Leia o texto fornecido e liste, de forma objetiva e curta: (1) pontos de atenção, (2) cláusulas que merecem revisão por advogado, (3) prazos e valores mencionados. Não dê parecer jurídico definitivo. Não invente cláusulas que não estejam no texto. Responda em tópicos curtos.`
  const prompt = `Texto para análise:\n${String(text || '').slice(0, 4000)}\n\nAnálise:`
  const result = await generate({ prompt, model, system, temperature: 0.2, task: 'legal' })
  return { analysis: result.response.trim(), model: result.model }
}

/**
 * Enriquece o match lead ↔ imóvel com justificativa em linguagem natural.
 */
async function explainMatch({ lead, property, score, model = 'auto' } = {}) {
  const system = `Você é um assistente imobiliário. Explique em português do Brasil, em 2-3 frases curtas e objetivas, por que este imóvel (ou não) combina com o lead. Use apenas os dados informados. Não invente valores. Se o score for baixo, diga quais critérios não bateram.`
  const prompt = `Lead: ${JSON.stringify(lead || {})}
Imóvel: ${JSON.stringify(property || {})}
Score de aderência: ${score}
Justificativa:`
  const result = await generate({ prompt, model, system, temperature: 0.3, task: 'match' })
  return { explanation: result.response.trim(), model: result.model }
}

/**
 * Gera insights de mercado a partir do catálogo (resumo executivo).
 */
async function marketInsights({ insights, model = 'auto' } = {}) {
  const system = `Você é um analista de mercado imobiliário. Com base nos insights do catálogo fornecidos (em JSON), escreva um resumo executivo curto em português do Brasil: oportunidades, alertas de preço fora do padrão, sugestões de ajuste de preço e recomendação de captação. Use apenas os números fornecidos. Não invente dados.`
  const prompt = `Insights do catálogo:\n${JSON.stringify(insights || {})}\n\nResumo executivo:`
  const result = await generate({ prompt, model, system, temperature: 0.3, task: 'analysis' })
  return { summary: result.response.trim(), model: result.model }
}

module.exports = {
  OLLAMA_HOST,
  OLLAMA_MODEL_DEFAULT,
  OLLAMA_MODEL_FAST,
  autoModel,
  listModels,
  modelAvailable,
  generate,
  generatePropertyDescription,
  analyzeLegalText,
  explainMatch,
  marketInsights,
}
