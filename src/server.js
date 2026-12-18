const express = require('express')
const { Pool } = require('pg')
const { hasPermission, hashPassword, verifyPassword, createToken, verifyToken } = require('./auth')
const { parseSearchNote, matchProperty } = require('./search')
const { computeInsights } = require('./insights')
const { LeadRouter } = require('./routing')
const { TimelineAggregator } = require('./timeline')
const { buildFacts, generateCaption, validateCaption, renderLanding } = require('./creative')
const { buildUtm, sendGa4Event } = require('./analytics')
const {
  buildWaMeLink, defaultChannelSettings, validateChannelSettings, costZone,
} = require('./social')
const { registerRentalsRoutes } = require('./rentals')
const { validateCoordinates, buildMapLink, normalizeAlertSettings, renderInsightsReport } = require('./advanced-search')
const { buildLeadProfile, matchPropertiesForLead, matchLeadsForProperty } = require('./lead-match')
const {
  autoModel, generate, generatePropertyDescription, analyzeLegalText, explainMatch, marketInsights,
} = require('./ai-local')

// Configuração segura — ler de env; nunca commitar .env
const DATABASE_URL = process.env.DATABASE_URL || 'postgresql://postgres:postgres@localhost:5432/imob_smart'
const JWT_SECRET = process.env.JWT_SECRET || 'change-this-immediately-in-production'
const PORT = process.env.PORT || 3000

// Em testes de integração (MOCK_DB=1 sem DATABASE_URL), usamos mock em memória
// para validar os endpoints HTTP end-to-end sem banco externo.
let pool
if (process.env.MOCK_DB === '1' && !process.env.DATABASE_URL) {
  const { createMockPool } = require('../tests/helpers/pg-mock')
  pool = createMockPool().pool
} else {
  pool = new Pool({ connectionString: DATABASE_URL, max: 20 })
}

async function initDB() {
  const client = await pool.connect()
  try {
    await client.query('BEGIN')

    // 001: tenants
    await client.query(`
      CREATE TABLE IF NOT EXISTS tenants (
        id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
        slug VARCHAR(100) NOT NULL UNIQUE,
        name VARCHAR(255) NOT NULL,
        plan VARCHAR(50) NOT NULL DEFAULT 'free',
        created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
      )
    `)

    // 002: users dentro de tenant
    await client.query(`
      CREATE TABLE IF NOT EXISTS users (
        id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
        tenant_id UUID NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
        email VARCHAR(255) NOT NULL,
        password_hash TEXT NOT NULL,
        role VARCHAR(50) NOT NULL DEFAULT 'viewer',
        created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
      )
    `)

    // índice único de e-mail por tenant
    await client.query(`CREATE UNIQUE INDEX IF NOT EXISTS users_email_tenant_idx ON users(tenant_id, lower(email))`)

    // propriedades por tenant
    await client.query(`
      CREATE TABLE IF NOT EXISTS properties (
        id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
        tenant_id UUID NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
        ref VARCHAR(64) NOT NULL,
        area VARCHAR(200) NOT NULL,
        price INTEGER NOT NULL,
        type VARCHAR(50) NOT NULL DEFAULT 'Apartamento',
        status VARCHAR(50) NOT NULL DEFAULT 'disponivel',
        city VARCHAR(100) NOT NULL,
        uf CHAR(2) NOT NULL DEFAULT 'SP',
        created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
      )
    `)
    // Campos imobiliários adicionais: ALTER idempotente para bases já existentes.
    await client.query(`ALTER TABLE properties
      ADD COLUMN IF NOT EXISTS area_m2 INTEGER,
      ADD COLUMN IF NOT EXISTS beds INTEGER NOT NULL DEFAULT 0,
      ADD COLUMN IF NOT EXISTS suites INTEGER NOT NULL DEFAULT 0,
      ADD COLUMN IF NOT EXISTS bathrooms INTEGER NOT NULL DEFAULT 0,
      ADD COLUMN IF NOT EXISTS parking_spaces INTEGER NOT NULL DEFAULT 0,
      ADD COLUMN IF NOT EXISTS condo INTEGER,
      ADD COLUMN IF NOT EXISTS iptu INTEGER,
      ADD COLUMN IF NOT EXISTS rent INTEGER,
      ADD COLUMN IF NOT EXISTS purpose VARCHAR(20) NOT NULL DEFAULT 'venda',
      ADD COLUMN IF NOT EXISTS furnished BOOLEAN NOT NULL DEFAULT FALSE,
      ADD COLUMN IF NOT EXISTS pet_friendly BOOLEAN NOT NULL DEFAULT FALSE,
      ADD COLUMN IF NOT EXISTS balcony BOOLEAN NOT NULL DEFAULT FALSE,
      ADD COLUMN IF NOT EXISTS condition VARCHAR(30) NOT NULL DEFAULT 'usado',
      ADD COLUMN IF NOT EXISTS available_from DATE,
      ADD COLUMN IF NOT EXISTS latitude NUMERIC(9,6),
      ADD COLUMN IF NOT EXISTS longitude NUMERIC(9,6)`)

    // leads por tenant
    await client.query(`
      CREATE TABLE IF NOT EXISTS leads (
        id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
        tenant_id UUID NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
        name VARCHAR(200) NOT NULL,
        phone VARCHAR(20) NOT NULL,
        email VARCHAR(255),
        source VARCHAR(50) NOT NULL DEFAULT 'portal',
        consent BOOLEAN NOT NULL DEFAULT FALSE,
        status VARCHAR(50) NOT NULL DEFAULT 'novo',
        city VARCHAR(100),
        uf CHAR(2),
        created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
      )
    `)
    await client.query(`ALTER TABLE leads ADD COLUMN IF NOT EXISTS profile JSONB NOT NULL DEFAULT '{}'`)
    await client.query(`ALTER TABLE leads ADD COLUMN IF NOT EXISTS blocked BOOLEAN NOT NULL DEFAULT FALSE`)

    // campanhas por tenant
    await client.query(`
      CREATE TABLE IF NOT EXISTS campaigns (
        id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
        tenant_id UUID NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
        name VARCHAR(200) NOT NULL,
        kind VARCHAR(50) NOT NULL DEFAULT 'venda',
        status VARCHAR(50) NOT NULL DEFAULT 'draft',
        goal VARCHAR(50) NOT NULL DEFAULT 'lead',
        total INTEGER NOT NULL DEFAULT 0,
        approved INTEGER NOT NULL DEFAULT 0,
        created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
      )
    `)

    // buscas salvas por usuário/tenant
    await client.query(`
      CREATE TABLE IF NOT EXISTS saved_searches (
        id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
        tenant_id UUID NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
        user_id UUID REFERENCES users(id) ON DELETE SET NULL,
        name VARCHAR(200) NOT NULL,
        note TEXT NOT NULL DEFAULT '',
        filters JSONB NOT NULL DEFAULT '{}',
        active BOOLEAN NOT NULL DEFAULT TRUE,
        last_checked TIMESTAMPTZ,
        created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
      )
    `)
    await client.query(`CREATE INDEX IF NOT EXISTS idx_saved_searches_tenant_active ON saved_searches(tenant_id, active)`)

    // eventos da timeline omnichannel
    await client.query(`
      CREATE TABLE IF NOT EXISTS timeline_events (
        id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
        tenant_id UUID NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
        lead_id UUID REFERENCES leads(id) ON DELETE SET NULL,
        source VARCHAR(50) NOT NULL,
        kind VARCHAR(50) NOT NULL,
        content TEXT NOT NULL DEFAULT '',
        created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
      )
    `)
    await client.query(`CREATE INDEX IF NOT EXISTS idx_timeline_tenant_created ON timeline_events(tenant_id, created_at DESC)`)

    // Sprint 3 — versões aprovadas do imóvel (fatos canônicos)
    await client.query(`
      CREATE TABLE IF NOT EXISTS property_versions (
        id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
        tenant_id UUID NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
        property_id UUID NOT NULL REFERENCES properties(id) ON DELETE CASCADE,
        version INTEGER NOT NULL DEFAULT 1,
        facts JSONB NOT NULL DEFAULT '{}',
        conference_date DATE,
        approved_by UUID REFERENCES users(id) ON DELETE SET NULL,
        approved_at TIMESTAMPTZ,
        created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        UNIQUE (property_id, version)
      )
    `)
    await client.query(`CREATE INDEX IF NOT EXISTS idx_property_versions_property ON property_versions(property_id, version DESC)`)

    // Sprint 3 — biblioteca de mídia com autorização
    await client.query(`
      CREATE TABLE IF NOT EXISTS property_media (
        id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
        tenant_id UUID NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
        property_id UUID NOT NULL REFERENCES properties(id) ON DELETE CASCADE,
        url TEXT NOT NULL,
        authorized BOOLEAN NOT NULL DEFAULT FALSE,
        authorized_at TIMESTAMPTZ,
        created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
      )
    `)
    await client.query(`CREATE INDEX IF NOT EXISTS idx_property_media_property ON property_media(property_id)`)

    // Sprint 3 — itens de campanha com aprovação e UTM
    await client.query(`
      CREATE TABLE IF NOT EXISTS campaign_items (
        id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
        tenant_id UUID NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
        campaign_id UUID NOT NULL REFERENCES campaigns(id) ON DELETE CASCADE,
        property_id UUID NOT NULL REFERENCES properties(id) ON DELETE CASCADE,
        facts_version TEXT,
        caption TEXT NOT NULL DEFAULT '',
        caption_version TEXT,
        facts_used JSONB NOT NULL DEFAULT '[]',
        utm JSONB NOT NULL DEFAULT '{}',
        approval_status VARCHAR(30) NOT NULL DEFAULT 'pending',
        approved_by UUID REFERENCES users(id) ON DELETE SET NULL,
        approved_at TIMESTAMPTZ,
        created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
      )
    `)
    await client.query(`CREATE INDEX IF NOT EXISTS idx_campaign_items_campaign ON campaign_items(campaign_id)`)

    // Sprint 3 — auditoria de conteúdo
    await client.query(`
      CREATE TABLE IF NOT EXISTS content_audit (
        id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
        tenant_id UUID NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
        campaign_item_id UUID REFERENCES campaign_items(id) ON DELETE CASCADE,
        action VARCHAR(60) NOT NULL,
        detail JSONB NOT NULL DEFAULT '{}',
        created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
      )
    `)

    // Sprint 4 — configurações por canal, desligadas por padrão
    await client.query(`
      CREATE TABLE IF NOT EXISTS channel_settings (
        tenant_id UUID NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
        channel VARCHAR(30) NOT NULL,
        mode VARCHAR(20) NOT NULL DEFAULT 'off',
        daily_limit INTEGER NOT NULL DEFAULT 3,
        approval_required BOOLEAN NOT NULL DEFAULT TRUE,
        window_start CHAR(5) NOT NULL DEFAULT '08:00',
        window_end CHAR(5) NOT NULL DEFAULT '20:00',
        paid_templates_ack BOOLEAN NOT NULL DEFAULT FALSE,
        updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        PRIMARY KEY (tenant_id, channel)
      )
    `)
    for (const channel of ['instagram', 'facebook', 'whatsapp']) {
      const settings = defaultChannelSettings(channel)
      await client.query(`INSERT INTO channel_settings (tenant_id, channel, mode, daily_limit, approval_required, window_start, window_end, paid_templates_ack) SELECT id, $1, $2, $3, $4, $5, $6, $7 FROM tenants ON CONFLICT DO NOTHING`, [channel, settings.mode, settings.dailyLimit, settings.approvalRequired, settings.windowStart, settings.windowEnd, settings.paidTemplatesAck])
    }

    // Sprint 4 — ações manuais (clique no link, envio, resposta)
    await client.query(`
      CREATE TABLE IF NOT EXISTS manual_actions (
        id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
        tenant_id UUID NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
        lead_id UUID REFERENCES leads(id) ON DELETE SET NULL,
        campaign_item_id UUID REFERENCES campaign_items(id) ON DELETE SET NULL,
        channel VARCHAR(30) NOT NULL,
        action VARCHAR(30) NOT NULL,
        link_clicked_at TIMESTAMPTZ,
        sent_at TIMESTAMPTZ,
        responded_at TIMESTAMPTZ,
        note TEXT NOT NULL DEFAULT '',
        created_by UUID REFERENCES users(id) ON DELETE SET NULL,
        created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
      )
    `)
    await client.query(`CREATE INDEX IF NOT EXISTS idx_manual_actions_tenant_month ON manual_actions(tenant_id, created_at DESC)`)

    // auditoria simples
    await client.query(`
      CREATE TABLE IF NOT EXISTS audit_events (
        id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
        tenant_id UUID NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
        user_id UUID REFERENCES users(id) ON DELETE SET NULL,
        action VARCHAR(100) NOT NULL,
        target_type VARCHAR(50),
        target_id UUID,
        details JSONB DEFAULT '{}',
        created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
      )
    `)

    // índice para queries por tenant + created_at
    await client.query(`CREATE INDEX IF NOT EXISTS idx_audit_tenant_created ON audit_events(tenant_id, created_at DESC)`)

    // seed do tenant admin (apenas se não existir)
    const t = await client.query(`SELECT id FROM tenants WHERE slug = 'piloto'`)
    if (t.rows.length === 0) {
      await client.query(`INSERT INTO tenants (slug, name, plan) VALUES ('piloto', 'Piloto Imob Smart', 'free')`)
      console.log('✓ Tenant "piloto" criado')
    } else {
      console.log('✓ Tenant "piloto" já existe')
    }

    await client.query('COMMIT')
    console.log('✅ Banco de dados inicializado (migração 001+002)')
  } catch (err) {
    await client.query('ROLLBACK')
    console.error('❌ Erro ao inicializar o banco:', err.message)
    process.exit(1)
  } finally {
    client.release()
  }
}

// Express + health + auth + rotas mínimas
const app = express()
app.use(express.json())
app.use(express.urlencoded({ extended: true }))

/* ── Health Checks ── */
app.get('/health', async (req, res) => {
  try {
    await pool.query('SELECT 1')
    res.json({ status: 'ok', db: 'connected' })
  } catch (e) {
    res.status(503).json({ status: 'error', db: 'disconnected', detail: e.message })
  }
})

app.get('/ready', async (req, res) => {
  try {
    // verifica migrations e tabelas mínimas
    const t = await pool.query(`SELECT count(*) AS cnt FROM tenants`)
    const ready = t.rows[0].cnt > 0
    res.json({ ready, tenantCount: t.rows[0].cnt })
  } catch (e) {
    res.status(503).json({ ready: false, detail: e.message })
  }
})

/* ── Autenticação JWT ── */
function authenticateToken(req, res, next) {
  const auth = req.headers['authorization']
  if (!auth || !auth.startsWith('Bearer ')) {
    return res.status(401).json({ error: 'Token ausente' })
  }
  const token = auth.split(' ')[1]
  const payload = verifyToken(token, JWT_SECRET)
  if (!payload) {
    return res.status(401).json({ error: 'Token inválido ou expirado' })
  }
  req.user = payload
  next()
}

function authorize(permission) {
  return (req, res, next) => {
    if (!req.user) return res.status(401).json({ error: 'Não autenticado' })
    if (!req.user.tenant_id) return res.status(403).json({ error: 'Sem tenant' })
    if (!hasPermission(req.user.role, permission)) {
      return res.status(403).json({ error: 'Sem permissão', required: permission, role: req.user.role })
    }
    next()
  }
}

/* ── Rotas Públicas (por tenant) ── */
app.post('/auth/signup', async (req, res) => {
  const { email, password, role = 'viewer' } = req.body
  if (!email || !password) {
    return res.status(400).json({ error: 'Email e senha são obrigatórios' })
  }
  try {
    // verificar se tenant existe
    const t = await pool.query(`SELECT id FROM tenants WHERE slug = 'piloto'`)
    if (t.rows.length === 0) {
      return res.status(400).json({ error: 'Tenant não configurado' })
    }
    const tenant_id = t.rows[0].id

    // checar se já existe
    const exists = await pool.query(`SELECT id FROM users WHERE tenant_id = $1 AND lower(email) = lower($2)`, [tenant_id, email])
    if (exists.rows.length > 0) {
      return res.status(409).json({ error: 'Usuário já existe neste tenant' })
    }

    const hash = await hashPassword(password)
    await pool.query(
      `INSERT INTO users (tenant_id, email, password_hash, role) VALUES ($1, $2, $3, $4)`,
      [tenant_id, email, hash, role]
    )

        // emitir token JWT com tenant_id
    const token = createToken({ tenant_id, role, email }, JWT_SECRET, 3600)
    res.json({ token, user: { email, role } })
  } catch (e) {
    res.status(500).json({ error: 'Erro interno', detail: e.message })
  }
})

app.post('/auth/login', async (req, res) => {
  const { email, password } = req.body
  if (!email || !password) {
    return res.status(400).json({ error: 'Email e senha são obrigatórios' })
  }
  try {
    // buscar usuário por e-mail (caso-insensitive) no tenant 'piloto'
    const t = await pool.query(`SELECT id, tenant_id, email, password_hash, role FROM users WHERE tenant_id = (SELECT id FROM tenants WHERE slug = 'piloto') AND lower(email) = lower($1)`, [email])
    if (t.rows.length === 0) {
      return res.status(401).json({ error: 'Credenciais inválidas' })
    }
    const user = t.rows[0]
    const valid = await verifyPassword(password, user.password_hash)
    if (!valid) {
      return res.status(401).json({ error: 'Credenciais inválidas' })
    }
    const token = createToken({ tenant_id: user.tenant_id, sub: user.id, role: user.role, email: user.email }, JWT_SECRET, 3600)
    res.json({ token, user: { id: user.id, email: user.email, role: user.role } })
  } catch (e) {
    res.status(500).json({ error: 'Erro interno', detail: e.message })
  }
})

/* ── Rotas CRUD — somente exemplos protegidos por permission ── */
const PROP_FIELDS = `id, ref, area, price, type, status, city, uf, area_m2, beds, suites, bathrooms,
  parking_spaces, condo, iptu, rent, purpose, furnished, pet_friendly, balcony, condition,
  available_from, latitude, longitude, created_at`

// Filtros estruturados opcionais via querystring em GET /properties e GET /search.
// Retorna { where, orderBy }; `params` já contém [tenant_id].
function buildPropFilters(q, params) {
  const where = []
  const add = (column, value, op = '=') => { params.push(value); where.push(`${column} ${op} $${params.length}`) }
  if (q.area) { params.push(String(q.area)); where.push(`LOWER(area) = LOWER($${params.length})`) }
  if (q.type) add('type', String(q.type))
  if (q.status) add('status', String(q.status))
  if (q.min_price) add('price', Number(q.min_price), '>=')
  if (q.max_price) add('price', Number(q.max_price), '<=')
  if (q.min_beds) add('beds', Number(q.min_beds), '>=')
  if (q.min_suites) add('suites', Number(q.min_suites), '>=')
  if (q.min_bathrooms) add('bathrooms', Number(q.min_bathrooms), '>=')
  if (q.min_parking) add('parking_spaces', Number(q.min_parking), '>=')
  if (q.min_area_m2) add('area_m2', Number(q.min_area_m2), '>=')
  if (q.max_condo) add('condo', Number(q.max_condo), '<=')
  if (q.max_rent) add('rent', Number(q.max_rent), '<=')
  if (q.purpose) { params.push(String(q.purpose)); where.push(`(purpose = $${params.length} OR purpose IS NULL)`) }
  if (q.furnished === 'true') where.push('furnished = TRUE')
  if (q.pet_friendly === 'true') where.push('pet_friendly = TRUE')
  if (q.balcony === 'true') where.push('balcony = TRUE')
  if (q.condition) add('condition', String(q.condition))
  const orderBy = q.sort === 'price_asc' ? 'price ASC'
    : q.sort === 'price_desc' ? 'price DESC'
    : q.sort === 'area_desc' ? 'area_m2 DESC NULLS LAST'
    : 'created_at DESC'
  return { where: where.length ? ' AND ' + where.join(' AND ') : '', orderBy }
}

app.get('/properties', authenticateToken, authorize('property:read'), async (req, res) => {
  try {
    const params = [req.user.tenant_id]
    const f = buildPropFilters(req.query, params)
    const { rows } = await pool.query(
      `SELECT ${PROP_FIELDS} FROM properties WHERE tenant_id = $1${f.where} ORDER BY ${f.orderBy}`,
      params
    )
    res.json(rows)
  } catch (e) {
    res.status(500).json({ error: e.message })
  }
})

app.post('/properties', authenticateToken, authorize('property:write'), async (req, res) => {
  const b = req.body || {}
  const { ref, area, price } = b
  if (!ref || !area || price == null) {
    return res.status(400).json({ error: 'Campos obrigatórios: ref, area, price' })
  }
  const intOrNull = v => (v === undefined || v === null || v === '' ? null : Number(v))
  try {
    const { rows } = await pool.query(
      `INSERT INTO properties (tenant_id, ref, area, price, type, status, city, uf,
        area_m2, beds, suites, bathrooms, parking_spaces, condo, iptu, rent, purpose,
        furnished, pet_friendly, balcony, condition, available_from, latitude, longitude)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,$19,$20,$21,$22,$23,$24)
       RETURNING ${PROP_FIELDS}`,
      [req.user.tenant_id, ref, area, Number(price), b.type || 'Apartamento', b.status || 'disponivel',
       b.city, b.uf || 'SP',
       intOrNull(b.area_m2), intOrNull(b.beds) || 0, intOrNull(b.suites) || 0, intOrNull(b.bathrooms) || 0,
       intOrNull(b.parking_spaces) || 0, intOrNull(b.condo), intOrNull(b.iptu), intOrNull(b.rent),
       b.purpose || 'venda', b.furnished === true, b.pet_friendly === true, b.balcony === true,
       b.condition || 'usado', b.available_from || null, b.latitude || null, b.longitude || null]
    )
    await pool.query(
      `INSERT INTO audit_events (tenant_id, user_id, action, target_type, target_id, details) VALUES ($1, $2, $3, $4, $5, $6)`,
      [req.user.tenant_id, req.user.id, 'property:create', 'property', rows[0].id, JSON.stringify(req.body)]
    )
    res.status(201).json(rows[0])
  } catch (e) {
    res.status(500).json({ error: e.message })
  }
})

/* ── Insights do catálogo ── */
app.get('/insights', authenticateToken, authorize('property:read'), async (req, res) => {
  try {
    const { rows } = await pool.query(`SELECT ${PROP_FIELDS} FROM properties WHERE tenant_id = $1`, [req.user.tenant_id])
    res.json(computeInsights(rows))
  } catch (e) { res.status(500).json({ error: e.message }) }
})

/* ── Mapa por coordenadas (link OpenStreetMap; nunca embute o mapa na página) ── */
app.post('/properties/:id/map-link', authenticateToken, authorize('property:read'), async (req, res) => {
  const { latitude, longitude, zoom } = req.body || {}
  if (latitude !== undefined || longitude !== undefined) {
    const checked = validateCoordinates(latitude, longitude)
    if (!checked.ok) return res.status(400).json({ error: checked.error })
    try {
      await pool.query(`UPDATE properties SET latitude = $1, longitude = $2, updated_at = NOW() WHERE id = $3 AND tenant_id = $4`, [checked.latitude, checked.longitude, req.params.id, req.user.tenant_id])
      return res.json({ mapLink: buildMapLink(checked.latitude, checked.longitude, zoom), saved: true })
    } catch (e) { return res.status(500).json({ error: e.message }) }
  }
  try {
    const p = await pool.query(`SELECT latitude, longitude FROM properties WHERE id = $1 AND tenant_id = $2`, [req.params.id, req.user.tenant_id])
    if (p.rows.length === 0 || p.rows[0].latitude == null) return res.status(404).json({ error: 'Imóvel sem coordenadas. Informe latitude e longitude para gerar o link.' })
    res.json({ mapLink: buildMapLink(p.rows[0].latitude, p.rows[0].longitude, zoom), saved: false })
  } catch (e) { res.status(500).json({ error: e.message }) }
})

app.get('/properties/:id/map', authenticateToken, authorize('property:read'), async (req, res) => {
  try {
    const p = await pool.query(`SELECT latitude, longitude FROM properties WHERE id = $1 AND tenant_id = $2`, [req.params.id, req.user.tenant_id])
    if (p.rows.length === 0 || p.rows[0].latitude == null) return res.status(404).json({ error: 'Imóvel sem coordenadas. Use POST /properties/:id/map-link com latitude/longitude.' })
    res.redirect(buildMapLink(p.rows[0].latitude, p.rows[0].longitude, req.query.zoom))
  } catch (e) { res.status(500).json({ error: e.message }) }
})

/* ── Alertas de busca salva (modo interno/dry-run por padrão) ── */
app.patch('/saved-searches/:id/alerts', authenticateToken, authorize('lead:write'), async (req, res) => {
  const settings = normalizeAlertSettings(req.body || {})
  try {
    const own = await pool.query(`SELECT id, name FROM saved_searches WHERE id = $1 AND tenant_id = $2`, [req.params.id, req.user.tenant_id])
    if (own.rows.length === 0) return res.status(404).json({ error: 'Busca salva não encontrada neste tenant.' })
    const { rows } = await pool.query(
      `UPDATE saved_searches SET alert_settings = $1, updated_at = NOW() WHERE id = $2 RETURNING id, name, alert_settings`,
      [JSON.stringify(settings), req.params.id])
    res.json({ ...rows[0], alert_settings: settings, note: settings.dryRun ? 'Modo interno: alertas aparecem em /alerts — nada é enviado externamente.' : 'Canal externo configurado; confirme o provedor antes de ativar.' })
  } catch (e) { res.status(500).json({ error: e.message }) }
})

app.get('/alerts', authenticateToken, authorize('lead:read'), async (req, res) => {
  try {
    const searches = await pool.query(`SELECT id, name, note, filters, alert_settings FROM saved_searches WHERE tenant_id = $1 AND alert_settings->>'enabled' = 'true'`, [req.user.tenant_id])
    const alerts = []
    for (const s of searches.rows) {
      const settings = s.alert_settings || {}
      const criteria = parseSearchNote(s.note || '')
      for (const k of ['areas', 'types', 'max_price', 'max_rent', 'min_beds', 'max_condo']) {
        if (s.filters && s.filters[k] !== undefined && s.filters[k] !== null) criteria[k] = s.filters[k]
      }
      const { rows } = await pool.query(`SELECT ${PROP_FIELDS} FROM properties WHERE tenant_id = $1 AND status = 'disponivel'`, [req.user.tenant_id])
      const matches = rows
        .map(p => ({ ...p, ...matchProperty(p, criteria) }))
        .filter(p => p.score >= (settings.minScore || 70))
        .sort((a, b) => b.score - a.score)
        .slice(0, 5)
      if (matches.length) alerts.push({ savedSearchId: s.id, name: s.name, minScore: settings.minScore || 70, channel: settings.channel, dryRun: settings.dryRun !== false, matches: matches.map(m => ({ ref: m.ref, area: m.area, price: m.price, score: m.score })) })
    }
    res.json({ count: alerts.length, alerts, note: 'Alertas em modo interno — nada é enviado fora do app sem provedor configurado.' })
  } catch (e) { res.status(500).json({ error: e.message }) }
})

/* ── Relatório imprimível dos insights (Ctrl+P → PDF) ── */
app.get('/insights/report.html', authenticateToken, authorize('property:read'), async (req, res) => {
  try {
    const tenant = await pool.query(`SELECT name FROM tenants WHERE id = $1`, [req.user.tenant_id])
    const { rows } = await pool.query(`SELECT ${PROP_FIELDS} FROM properties WHERE tenant_id = $1`, [req.user.tenant_id])
    const insights = computeInsights(rows)
    res.type('html').send(renderInsightsReport({ tenantName: tenant.rows[0]?.name || 'Imob Smart', insights, results: rows }))
  } catch (e) { res.status(500).json({ error: e.message }) }
})


app.get('/leads', authenticateToken, authorize('lead:read'), async (req, res) => {
  try {
    const { rows } = await pool.query(
      `SELECT id, name, phone, email, source, consent, status, city, uf, created_at FROM leads WHERE tenant_id = $1 ORDER BY created_at DESC`,
      [req.user.tenant_id]
    )
    res.json(rows)
  } catch (e) {
    res.status(500).json({ error: e.message })
  }
})

app.post('/leads', authenticateToken, authorize('lead:write'), async (req, res) => {
  const b = req.body || {}
  const { name, phone, email, source = 'portal', consent = false, status = 'novo', city, uf } = b
  if (!name || !phone) {
    return res.status(400).json({ error: 'Campos obrigatórios: name, phone' })
  }
  const profile = buildLeadProfile(b.profile || {})
  try {
    const { rows } = await pool.query(
      `INSERT INTO leads (tenant_id, name, phone, email, source, consent, status, city, uf, profile) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10) RETURNING id, name, phone, email, source, consent, status, city, uf, profile, created_at`,
      [req.user.tenant_id, name, phone, email || null, source, consent, status || 'novo', city || null, uf || null, JSON.stringify(profile)]
    )
    res.status(201).json(rows[0])
  } catch (e) {
    res.status(500).json({ error: e.message })
  }
})

/* Perfil de busca do lead — o que a pessoa procura (compra, venda, locação). */
app.put('/leads/:id/profile', authenticateToken, authorize('lead:write'), async (req, res) => {
  const profile = buildLeadProfile(req.body || {})
  try {
    const { rows } = await pool.query(
      `UPDATE leads SET profile = $1, updated_at = NOW() WHERE id = $2 AND tenant_id = $3 RETURNING id, name, profile`,
      [JSON.stringify(profile), req.params.id, req.user.tenant_id])
    if (rows.length === 0) return res.status(404).json({ error: 'Lead não encontrado neste tenant.' })
    res.json(rows[0])
  } catch (e) { res.status(500).json({ error: e.message }) }
})

/* Lead → imóveis compatíveis. */
app.get('/leads/:id/matches', authenticateToken, authorize('lead:read'), async (req, res) => {
  const minScore = Math.max(0, Math.min(100, Number(req.query.minScore) || 60))
  try {
    const lead = await pool.query(`SELECT id, name, profile FROM leads WHERE id = $1 AND tenant_id = $2`, [req.params.id, req.user.tenant_id])
    if (lead.rows.length === 0) return res.status(404).json({ error: 'Lead não encontrado neste tenant.' })
    const props = await pool.query(`SELECT ${PROP_FIELDS} FROM properties WHERE tenant_id = $1`, [req.user.tenant_id])
    const matches = matchPropertiesForLead(buildLeadProfile(lead.rows[0].profile || {}), props.rows, minScore)
    res.json({ lead: { id: lead.rows[0].id, name: lead.rows[0].name }, minScore, matches })
  } catch (e) { res.status(500).json({ error: e.message }) }
})

/* Imóvel → leads compatíveis (match reverso) com link wa.me manual. */
app.get('/properties/:id/lead-matches', authenticateToken, authorize('lead:read'), async (req, res) => {
  const minScore = Math.max(0, Math.min(100, Number(req.query.minScore) || 60))
  try {
    const prop = await pool.query(`SELECT ${PROP_FIELDS} FROM properties WHERE id = $1 AND tenant_id = $2`, [req.params.id, req.user.tenant_id])
    if (prop.rows.length === 0) return res.status(404).json({ error: 'Imóvel não encontrado neste tenant.' })
    const leads = await pool.query(`SELECT id, name, phone, consent, blocked, profile FROM leads WHERE tenant_id = $1`, [req.user.tenant_id])
    const matches = matchLeadsForProperty(prop.rows[0], leads.rows, minScore)
    res.json({ property: { id: prop.rows[0].id, ref: prop.rows[0].ref, area: prop.rows[0].area }, minScore, matches, note: 'Leads sem consentimento aparecem sem link wa.me — você decide se pede autorização ou descarta. Links wa.me só para leads com consentimento ativo.' })
  } catch (e) { res.status(500).json({ error: e.message }) }
})

/* ── Busca textual + filtros estruturados + insights ── */
app.get('/search', authenticateToken, authorize('property:read'), async (req, res) => {
  const note = String(req.query.note || req.query.q || '')
  const hasStructured = ['area', 'type', 'status', 'min_price', 'max_price', 'min_beds', 'min_suites',
    'min_bathrooms', 'min_parking', 'min_area_m2', 'max_condo', 'max_rent', 'purpose',
    'furnished', 'pet_friendly', 'balcony', 'condition', 'sort'].some(k => req.query[k])
  if (!note.trim() && !hasStructured) {
    return res.status(400).json({ error: 'Informe o texto da busca (?note=...) ou ao menos um filtro (?max_price=...).' })
  }
  try {
    const criteria = parseSearchNote(note)
    // Filtros estruturados da querystring sobrescrevem/estendem o parser
    for (const k of ['area', 'type', 'min_price', 'max_price', 'min_beds', 'min_suites', 'min_bathrooms',
      'min_parking', 'min_area_m2', 'max_condo', 'max_rent', 'purpose', 'condition']) {
      if (req.query[k] !== undefined) {
        if (k === 'area') criteria.areas = [String(req.query.area)]
        else criteria[k] = Number(req.query[k]) || String(req.query[k])
      }
    }
    if (req.query.furnished === 'true') criteria.furnished = true
    if (req.query.pet_friendly === 'true') criteria.pets = true
    if (req.query.balcony === 'true') criteria.balcony = true

    const params = [req.user.tenant_id]
    const f = buildPropFilters({ ...req.query, status: req.query.status || 'disponivel' }, params)
    const { rows } = await pool.query(
      `SELECT ${PROP_FIELDS} FROM properties WHERE tenant_id = $1${f.where} ORDER BY ${f.orderBy}`,
      params
    )
    let results = rows
      .map(p => {
        const m = matchProperty(p, criteria)
        const ppm = (p.area_m2 != null && p.area_m2 > 0 && p.price != null) ? Math.round(p.price / p.area_m2) : null
        return { ...m, ...p, price_per_m2: ppm }
      })
      .sort((a, b) => b.score - a.score || (a.price_per_m2 ?? Infinity) - (b.price_per_m2 ?? Infinity))
    if (req.query.max_results) results = results.slice(0, Math.max(1, Number(req.query.max_results) || 20))
    const insights = computeInsights(rows)
    res.json({ criteria, results, insights: { summary: insights.summary, pricePerM2: insights.pricePerM2, suggestions: insights.suggestions } })
  } catch (e) {
    res.status(500).json({ error: e.message })
  }
})

/* ── Sprint 2: buscas salvas ── */
app.get('/saved-searches', authenticateToken, authorize('lead:read'), async (req, res) => {
  try {
    const { rows } = await pool.query(
      `SELECT id, name, note, filters, active, last_checked, created_at FROM saved_searches WHERE tenant_id = $1 ORDER BY created_at DESC`,
      [req.user.tenant_id]
    )
    res.json(rows)
  } catch (e) {
    res.status(500).json({ error: e.message })
  }
})

app.post('/saved-searches', authenticateToken, authorize('lead:write'), async (req, res) => {
  const { name, note = '', filters = {} } = req.body
  if (!name || typeof name !== 'string') return res.status(400).json({ error: 'Campo obrigatório: name' })
  try {
    const { rows } = await pool.query(
      `INSERT INTO saved_searches (tenant_id, user_id, name, note, filters) VALUES ($1, $2, $3, $4, $5) RETURNING id, name, note, filters, active, created_at`,
      [req.user.tenant_id, req.user.sub || req.user.id || null, name, note, JSON.stringify(filters)]
    )
    res.status(201).json(rows[0])
  } catch (e) {
    res.status(500).json({ error: e.message })
  }
})

app.post('/saved-searches/:id/toggle', authenticateToken, authorize('lead:write'), async (req, res) => {
  try {
    const { rows } = await pool.query(
      `UPDATE saved_searches SET active = NOT active, updated_at = NOW() WHERE id = $1 AND tenant_id = $2 RETURNING id, name, active`,
      [req.params.id, req.user.tenant_id]
    )
    if (rows.length === 0) return res.status(404).json({ error: 'Busca salva não encontrada neste tenant' })
    res.json(rows[0])
  } catch (e) {
    res.status(500).json({ error: e.message })
  }
})

app.delete('/saved-searches/:id', authenticateToken, authorize('lead:write'), async (req, res) => {
  try {
    const { rows } = await pool.query(
      `DELETE FROM saved_searches WHERE id = $1 AND tenant_id = $2 RETURNING id`,
      [req.params.id, req.user.tenant_id]
    )
    if (rows.length === 0) return res.status(404).json({ error: 'Busca salva não encontrada neste tenant' })
    res.json({ deleted: rows[0].id })
  } catch (e) {
    res.status(500).json({ error: e.message })
  }
})

/* ── Sprint 2: execução de busca salva (matching agora) ── */
app.post('/saved-searches/:id/run', authenticateToken, authorize('property:read'), async (req, res) => {
  try {
    const s = await pool.query(`SELECT id, note, filters, name FROM saved_searches WHERE id = $1 AND tenant_id = $2`, [req.params.id, req.user.tenant_id])
    if (s.rows.length === 0) return res.status(404).json({ error: 'Busca salva não encontrada neste tenant' })
    const saved = s.rows[0]
    const note = saved.note || saved.filters?.note || ''
    const criteria = parseSearchNote(note)
    // filtros estruturados sobrescrevem o parser quando presentes
    for (const k of ['areas', 'types', 'max_price', 'max_condo', 'min_beds', 'elevator', 'garage']) {
      if (saved.filters?.[k] !== undefined && saved.filters?.[k] !== null) criteria[k] = saved.filters[k]
    }
    const { rows } = await pool.query(
      `SELECT id, ref, area, price, type, status, city, uf FROM properties WHERE tenant_id = $1 AND status = 'disponivel'`,
      [req.user.tenant_id]
    )
    const results = rows.map(p => ({ ...p, ...matchProperty(p, criteria) })).sort((a, b) => b.score - a.score)
    await pool.query(`UPDATE saved_searches SET last_checked = NOW() WHERE id = $1`, [saved.id])
    res.json({ saved: { id: saved.id, name: saved.name }, criteria, results })
  } catch (e) {
    res.status(500).json({ error: e.message })
  }
})

/* ── Sprint 2: atribuição de leads com round-robin ── */
app.post('/leads/:id/assign', authenticateToken, authorize('lead:assign'), async (req, res) => {
  try {
    const lead = await pool.query(`SELECT id, name, city, status FROM leads WHERE id = $1 AND tenant_id = $2`, [req.params.id, req.user.tenant_id])
    if (lead.rows.length === 0) return res.status(404).json({ error: 'Lead não encontrado neste tenant' })
    // agentes do tenant: usuários com role agent/manager
    const agents = await pool.query(
      `SELECT id, email FROM users WHERE tenant_id = $1 AND role IN ('agent','manager')`,
      [req.user.tenant_id]
    )
    if (agents.rows.length === 0) return res.status(400).json({ error: 'Nenhum agente cadastrado neste tenant' })
    const router = new LeadRouter({
      city: lead.rows[0].city || '',
      agents: agents.rows.map(a => ({ id: a.id, name: a.email })),
      rules: { round_robin: true, sla_minutes: 30 },
    })
    const chosen = router.getNext()
    await pool.query(`UPDATE leads SET status = 'atribuido', updated_at = NOW() WHERE id = $1`, [lead.rows[0].id])
    await pool.query(
      `INSERT INTO audit_events (tenant_id, user_id, action, target_type, target_id, details) VALUES ($1, $2, $3, 'lead', $4, $5)`,
      [req.user.tenant_id, req.user.sub || req.user.id || null, 'lead:assign', lead.rows[0].id, JSON.stringify({ agent: chosen.id, rule: 'round_robin' })]
    )
    res.json({ leadId: lead.rows[0].id, assignedTo: chosen.id, agent: chosen.name, rule: 'round_robin' })
  } catch (e) {
    res.status(500).json({ error: e.message })
  }
})

/* ── Sprint 2: timeline omnichannel ── */
app.get('/timeline', authenticateToken, authorize('lead:read'), async (req, res) => {
  try {
    const tenantId = req.user.tenant_id
    const agg = new TimelineAggregator()
    const leads = await pool.query(`SELECT id, name, phone, source, status, city, uf, created_at FROM leads WHERE tenant_id = $1 ORDER BY created_at DESC LIMIT 100`, [tenantId])
    for (const l of leads.rows) {
      if (l.source === 'WhatsApp') agg.addWhatsAppLead({ id: l.id, created_at: l.created_at, body: l.status, phone: l.phone })
      else agg.addFormLead({ id: l.id, created_at: l.created_at, name: l.name, phone: l.phone, note: l.status, city: l.city, uf: l.uf })
    }
    const audits = await pool.query(`SELECT id, action, target_type, target_id, details, created_at FROM audit_events WHERE tenant_id = $1 ORDER BY created_at DESC LIMIT 100`, [tenantId])
    for (const a of audits.rows) {
      if (a.target_type === 'property') agg.addVisit({ id: a.id, created_at: a.created_at, ref: a.target_id, status: a.action })
      else agg.addDeal({ id: a.id, created_at: a.created_at, ref: a.target_id, status: a.action })
    }
    const kind = req.query.kind
    const source = req.query.source
    let events = agg.getSorted()
    if (kind) events = events.filter(e => e.kind === kind)
    if (source) events = events.filter(e => e.source === source)
    res.json({ events, stats: { bySource: agg.getStats(), byKind: agg.getKindStats() } })
  } catch (e) {
    res.status(500).json({ error: e.message })
  }
})

/* ── Sprint 3: versões aprovadas e mídia autorizada ── */
app.post('/properties/:id/versions', authenticateToken, authorize('property:write'), async (req, res) => {
  const { facts = {}, conference_date = null, approve = false } = req.body
  if (!facts || typeof facts !== 'object' || Array.isArray(facts)) return res.status(400).json({ error: 'facts precisa ser um objeto.' })
  try {
    const property = await pool.query(`SELECT * FROM properties WHERE id = $1 AND tenant_id = $2`, [req.params.id, req.user.tenant_id])
    if (property.rows.length === 0) return res.status(404).json({ error: 'Imóvel não encontrado neste tenant.' })
    const last = await pool.query(`SELECT COALESCE(MAX(version), 0) AS version FROM property_versions WHERE property_id = $1`, [req.params.id])
    const version = Number(last.rows[0].version) + 1
    const result = await pool.query(
      `INSERT INTO property_versions (tenant_id, property_id, version, facts, conference_date, approved_by, approved_at) VALUES ($1, $2, $3, $4, $5, $6, $7) RETURNING id, property_id, version, facts, conference_date, approved_at`,
      [req.user.tenant_id, req.params.id, version, JSON.stringify(facts), conference_date || null, approve ? (req.user.sub || null) : null, approve ? new Date() : null]
    )
    res.status(201).json(result.rows[0])
  } catch (e) { res.status(500).json({ error: e.message }) }
})

app.post('/properties/:id/media', authenticateToken, authorize('property:write'), async (req, res) => {
  const { url, authorized = false } = req.body
  if (!url || typeof url !== 'string' || url.length > 2000) return res.status(400).json({ error: 'URL de mídia obrigatória (até 2.000 caracteres).' })
  try {
    const owner = await pool.query(`SELECT id FROM properties WHERE id = $1 AND tenant_id = $2`, [req.params.id, req.user.tenant_id])
    if (owner.rows.length === 0) return res.status(404).json({ error: 'Imóvel não encontrado neste tenant.' })
    const result = await pool.query(
      `INSERT INTO property_media (tenant_id, property_id, url, authorized, authorized_at) VALUES ($1, $2, $3, $4, $5) RETURNING id, property_id, url, authorized, authorized_at`,
      [req.user.tenant_id, req.params.id, url, Boolean(authorized), authorized ? new Date() : null]
    )
    res.status(201).json(result.rows[0])
  } catch (e) { res.status(500).json({ error: e.message }) }
})

app.post('/properties/:id/media/:mediaId/authorize', authenticateToken, authorize('property:write'), async (req, res) => {
  try {
    const result = await pool.query(
      `UPDATE property_media SET authorized = TRUE, authorized_at = NOW() WHERE id = $1 AND property_id = $2 AND tenant_id = $3 RETURNING id, url, authorized, authorized_at`,
      [req.params.mediaId, req.params.id, req.user.tenant_id]
    )
    if (result.rows.length === 0) return res.status(404).json({ error: 'Mídia não encontrada neste tenant.' })
    res.json(result.rows[0])
  } catch (e) { res.status(500).json({ error: e.message }) }
})

/* ── Sprint 3: geração e aprovação de criativos ── */
app.post('/campaign-items/generate', authenticateToken, authorize('campaign:write'), async (req, res) => {
  const { campaign_id, property_id } = req.body
  if (!campaign_id || !property_id) return res.status(400).json({ error: 'campaign_id e property_id são obrigatórios.' })
  try {
    const [campaign, property, versionResult, mediaResult] = await Promise.all([
      pool.query(`SELECT id FROM campaigns WHERE id = $1 AND tenant_id = $2`, [campaign_id, req.user.tenant_id]),
      pool.query(`SELECT * FROM properties WHERE id = $1 AND tenant_id = $2`, [property_id, req.user.tenant_id]),
      pool.query(`SELECT * FROM property_versions WHERE property_id = $1 AND tenant_id = $2 AND approved_at IS NOT NULL ORDER BY version DESC LIMIT 1`, [property_id, req.user.tenant_id]),
      pool.query(`SELECT url, authorized FROM property_media WHERE property_id = $1 AND tenant_id = $2`, [property_id, req.user.tenant_id]),
    ])
    if (campaign.rows.length === 0) return res.status(404).json({ error: 'Campanha não encontrada neste tenant.' })
    if (property.rows.length === 0) return res.status(404).json({ error: 'Imóvel não encontrado neste tenant.' })
    if (versionResult.rows.length === 0) return res.status(409).json({ error: 'Crie e aprove uma versão factual antes de gerar conteúdo.' })
    const v = versionResult.rows[0]
    const { facts, factsVersion } = buildFacts(property.rows[0], v, mediaResult.rows)
    const generated = generateCaption({ facts })
    const validation = validateCaption(generated.caption, facts)
    if (!validation.ok) return res.status(422).json({ error: 'Criativo reprovado na validação factual.', problems: validation.problems })
    const result = await pool.query(
      `INSERT INTO campaign_items (tenant_id, campaign_id, property_id, facts_version, caption, caption_version, facts_used, approval_status) VALUES ($1, $2, $3, $4, $5, $6, $7, 'pending') RETURNING id, campaign_id, property_id, facts_version, caption, caption_version, facts_used, approval_status, created_at`,
      [req.user.tenant_id, campaign_id, property_id, factsVersion, generated.caption, generated.captionVersion, JSON.stringify(generated.factsUsed)]
    )
    await pool.query(`INSERT INTO content_audit (tenant_id, campaign_item_id, action, detail) VALUES ($1, $2, 'generated', $3)`, [req.user.tenant_id, result.rows[0].id, JSON.stringify({ factsVersion, validation })])
    res.status(201).json({ item: result.rows[0], facts, validation })
  } catch (e) { res.status(500).json({ error: e.message }) }
})

app.post('/campaign-items/:id/approve', authenticateToken, authorize('campaign:approve'), async (req, res) => {
  try {
    const item = await pool.query(`SELECT * FROM campaign_items WHERE id = $1 AND tenant_id = $2`, [req.params.id, req.user.tenant_id])
    if (item.rows.length === 0) return res.status(404).json({ error: 'Item de campanha não encontrado neste tenant.' })
    const result = await pool.query(
      `UPDATE campaign_items SET approval_status = 'approved', approved_by = $1, approved_at = NOW() WHERE id = $2 AND tenant_id = $3 RETURNING id, approval_status, approved_by, approved_at`,
      [req.user.sub || null, req.params.id, req.user.tenant_id]
    )
    await pool.query(`INSERT INTO content_audit (tenant_id, campaign_item_id, action, detail) VALUES ($1, $2, 'approved', $3)`, [req.user.tenant_id, req.params.id, JSON.stringify({ user: req.user.sub || null })])
    res.json(result.rows[0])
  } catch (e) { res.status(500).json({ error: e.message }) }
})

app.post('/campaign-items/:id/utm', authenticateToken, authorize('campaign:write'), async (req, res) => {
  const { url, source, medium, campaign, content, term } = req.body
  try {
    const item = await pool.query(`SELECT id FROM campaign_items WHERE id = $1 AND tenant_id = $2`, [req.params.id, req.user.tenant_id])
    if (item.rows.length === 0) return res.status(404).json({ error: 'Item não encontrado neste tenant.' })
    const utm = buildUtm({ url, source, medium, campaign, content, term })
    await pool.query(`UPDATE campaign_items SET utm = $1 WHERE id = $2 AND tenant_id = $3`, [JSON.stringify(utm), req.params.id, req.user.tenant_id])
    res.json(utm)
  } catch (e) { res.status(400).json({ error: e.message }) }
})

/* ── Sprint 3: landing pública e feeds autorizados ── */
async function approvedCatalog(tenantId) {
  const { rows } = await pool.query(`
    SELECT p.*, v.version, v.facts, v.conference_date, v.approved_at
    FROM properties p
    JOIN LATERAL (
      SELECT * FROM property_versions pv
      WHERE pv.property_id = p.id AND pv.tenant_id = p.tenant_id AND pv.approved_at IS NOT NULL
      ORDER BY pv.version DESC LIMIT 1
    ) v ON TRUE
    WHERE p.tenant_id = $1 AND p.status = 'disponivel'`, [tenantId])
  return Promise.all(rows.map(async row => {
    const media = await pool.query(`SELECT url, authorized FROM property_media WHERE property_id = $1 AND tenant_id = $2`, [row.id, tenantId])
    return buildFacts(row, row, media.rows)
  }))
}

app.get('/public/catalog.json', async (req, res) => {
  const tenant = String(req.query.tenant || 'piloto')
  try {
    const t = await pool.query(`SELECT id, name FROM tenants WHERE slug = $1`, [tenant])
    if (t.rows.length === 0) return res.status(404).json({ error: 'Catálogo não encontrado.' })
    const catalog = await approvedCatalog(t.rows[0].id)
    res.set('Cache-Control', 'public, max-age=60')
    res.json({ tenant: tenant, generatedAt: new Date().toISOString(), items: catalog })
  } catch (e) { res.status(500).json({ error: e.message }) }
})

app.get('/public/properties/:id.html', async (req, res) => {
  const tenant = String(req.query.tenant || 'piloto')
  try {
    const t = await pool.query(`SELECT id, name FROM tenants WHERE slug = $1`, [tenant])
    if (t.rows.length === 0) return res.status(404).send('Catálogo não encontrado.')
    const p = await pool.query(`SELECT * FROM properties WHERE id = $1 AND tenant_id = $2 AND status = 'disponivel'`, [req.params.id, t.rows[0].id])
    const v = await pool.query(`SELECT * FROM property_versions WHERE property_id = $1 AND tenant_id = $2 AND approved_at IS NOT NULL ORDER BY version DESC LIMIT 1`, [req.params.id, t.rows[0].id])
    if (p.rows.length === 0 || v.rows.length === 0) return res.status(404).send('Imóvel não disponível.')
    const media = await pool.query(`SELECT url, authorized FROM property_media WHERE property_id = $1 AND tenant_id = $2`, [req.params.id, t.rows[0].id])
    const built = buildFacts(p.rows[0], v.rows[0], media.rows)
    const generated = generateCaption(built)
    res.type('html').send(renderLanding({ tenantName: t.rows[0].name, ...built, caption: generated.caption }))
  } catch { res.status(500).send('Não foi possível gerar a página.') }
})

/* ── Sprint 3: analytics GA4 (dry-run por padrão) ── */
app.post('/analytics/ga4', authenticateToken, authorize('campaign:read'), async (req, res) => {
  try {
    const result = await sendGa4Event(req.body, {})
    res.json(result)
  } catch (e) { res.status(400).json({ error: e.message }) }
})

/* ── Sprint 4: configurações de canais ── */
app.get('/channel-settings', authenticateToken, authorize('campaign:read'), async (req, res) => {
  try {
    const { rows } = await pool.query(`SELECT channel, mode, daily_limit AS "dailyLimit", approval_required AS "approvalRequired", window_start AS "windowStart", window_end AS "windowEnd", paid_templates_ack AS "paidTemplatesAck", updated_at FROM channel_settings WHERE tenant_id = $1 ORDER BY channel`, [req.user.tenant_id])
    res.json({ channels: rows })
  } catch (e) { res.status(500).json({ error: e.message }) }
})

app.patch('/channel-settings/:channel', authenticateToken, authorize('campaign:write'), async (req, res) => {
  const channel = String(req.params.channel)
  const patch = req.body || {}
  const validationError = validateChannelSettings(channel, patch)
  if (validationError) return res.status(400).json({ error: validationError })
  try {
    const current = await pool.query(`SELECT * FROM channel_settings WHERE tenant_id = $1 AND channel = $2`, [req.user.tenant_id, channel])
    const base = current.rows[0] || defaultChannelSettings(channel)
    const next = { ...base, ...patch }
    await pool.query(`
      INSERT INTO channel_settings (tenant_id, channel, mode, daily_limit, approval_required, window_start, window_end, paid_templates_ack, updated_at)
      VALUES ($1, $2, $3, $4, $5, $6, $7, $8, NOW())
      ON CONFLICT (tenant_id, channel) DO UPDATE SET mode = EXCLUDED.mode, daily_limit = EXCLUDED.daily_limit, approval_required = EXCLUDED.approval_required, window_start = EXCLUDED.window_start, window_end = EXCLUDED.window_end, paid_templates_ack = EXCLUDED.paid_templates_ack, updated_at = NOW()
    `, [req.user.tenant_id, channel, next.mode, next.dailyLimit || next.daily_limit, next.approvalRequired ?? next.approval_required, next.windowStart || next.window_start, next.windowEnd || next.window_end, next.paidTemplatesAck ?? next.paid_templates_ack])
    res.json({ channel, mode: next.mode, dailyLimit: next.dailyLimit || next.daily_limit, approvalRequired: next.approvalRequired ?? next.approval_required, windowStart: next.windowStart || next.window_start, windowEnd: next.windowEnd || next.window_end, paidTemplatesAck: next.paidTemplatesAck ?? next.paid_templates_ack })
  } catch (e) { res.status(500).json({ error: e.message }) }
})

/* ── Sprint 4: link wa.me e registro manual ── */
app.post('/leads/:id/manual-contact-link', authenticateToken, authorize('lead:write'), async (req, res) => {
  const { campaign_item_id, text } = req.body || {}
  try {
    const settingsResult = await pool.query(`SELECT * FROM channel_settings WHERE tenant_id = $1 AND channel = 'whatsapp'`, [req.user.tenant_id])
    const settings = settingsResult.rows[0] || defaultChannelSettings('whatsapp')
    if (!['manual', 'draft'].includes(settings.mode)) return res.status(409).json({ error: 'Ative o modo Manual assistido ou Rascunho em Ajustes → Canais.' })
    const lead = await pool.query(`SELECT id, phone, consent, name FROM leads WHERE id = $1 AND tenant_id = $2`, [req.params.id, req.user.tenant_id])
    if (lead.rows.length === 0) return res.status(404).json({ error: 'Lead não encontrado neste tenant.' })
    if (!lead.rows[0].consent) return res.status(403).json({ error: 'Link bloqueado: o lead não tem consentimento registrado.' })
    const actionText = String(text || `Olá, ${lead.rows[0].name}. Podemos continuar seu atendimento?`)
    const link = buildWaMeLink({ phone: lead.rows[0].phone, text: actionText })
    const inserted = await pool.query(`INSERT INTO manual_actions (tenant_id, lead_id, campaign_item_id, channel, action, created_by) VALUES ($1, $2, $3, 'whatsapp', 'link_gerado', $4) RETURNING id, created_at`, [req.user.tenant_id, lead.rows[0].id, campaign_item_id || null, req.user.sub || null])
    res.json({ actionId: inserted.rows[0].id, link, mode: settings.mode, message: 'Revise a mensagem antes de enviar. O app não confirma se o WhatsApp enviou.' })
  } catch (e) { res.status(400).json({ error: e.message }) }
})

app.post('/manual-actions/:id/clicked', authenticateToken, authorize('lead:write'), async (req, res) => {
  try {
    const result = await pool.query(`UPDATE manual_actions SET action = 'link_clicado', link_clicked_at = COALESCE(link_clicked_at, NOW()) WHERE id = $1 AND tenant_id = $2 RETURNING id, action, link_clicked_at`, [req.params.id, req.user.tenant_id])
    if (result.rows.length === 0) return res.status(404).json({ error: 'Ação não encontrada neste tenant.' })
    res.json(result.rows[0])
  } catch (e) { res.status(500).json({ error: e.message }) }
})

app.post('/manual-actions/:id/sent', authenticateToken, authorize('lead:write'), async (req, res) => {
  try {
    const result = await pool.query(`UPDATE manual_actions SET action = 'enviado_manual', sent_at = COALESCE(sent_at, NOW()), note = COALESCE($3, note) WHERE id = $1 AND tenant_id = $2 RETURNING id, action, sent_at, note`, [req.params.id, req.user.tenant_id, req.body?.note || null])
    if (result.rows.length === 0) return res.status(404).json({ error: 'Ação não encontrada neste tenant.' })
    res.json({ ...result.rows[0], message: 'Registrado como enviado manualmente; o app não verificou o envio.' })
  } catch (e) { res.status(500).json({ error: e.message }) }
})

app.post('/manual-actions/:id/responded', authenticateToken, authorize('lead:write'), async (req, res) => {
  try {
    const result = await pool.query(`UPDATE manual_actions SET action = 'respondeu', responded_at = COALESCE(responded_at, NOW()), note = COALESCE($3, note) WHERE id = $1 AND tenant_id = $2 RETURNING id, action, responded_at, note`, [req.params.id, req.user.tenant_id, req.body?.note || null])
    if (result.rows.length === 0) return res.status(404).json({ error: 'Ação não encontrada neste tenant.' })
    res.json(result.rows[0])
  } catch (e) { res.status(500).json({ error: e.message }) }
})

/* Link para compartilhar criativo aprovado manualmente (sem API social). */
app.get('/campaign-items/:id/manual-share', authenticateToken, authorize('campaign:read'), async (req, res) => {
  try {
    const result = await pool.query(`SELECT id, caption, approval_status, utm, facts_version FROM campaign_items WHERE id = $1 AND tenant_id = $2`, [req.params.id, req.user.tenant_id])
    if (result.rows.length === 0) return res.status(404).json({ error: 'Criativo não encontrado neste tenant.' })
    if (result.rows[0].approval_status !== 'approved') return res.status(409).json({ error: 'Aprove o criativo antes de compartilhar.' })
    res.json({ mode: 'manual', caption: result.rows[0].caption, utm: result.rows[0].utm, factsVersion: result.rows[0].facts_version, message: 'Copie e publique manualmente. Nenhuma API social foi chamada.' })
  } catch (e) { res.status(500).json({ error: e.message }) }
})

/* Uso mensal e zona de custo. */
app.get('/usage', authenticateToken, authorize('campaign:read'), async (req, res) => {
  try {
    const counts = await pool.query(`SELECT count(*) FILTER (WHERE action IN ('link_gerado','link_clicado','enviado_manual','respondeu'))::int AS manual_sends, count(*) FILTER (WHERE action = 'enviado_auto')::int AS auto_posts FROM manual_actions WHERE tenant_id = $1 AND created_at >= date_trunc('month', NOW())`, [req.user.tenant_id])
    const approved = await pool.query(`SELECT count(*)::int AS approved FROM campaign_items WHERE tenant_id = $1 AND approval_status = 'approved' AND approved_at >= date_trunc('month', NOW())`, [req.user.tenant_id])
    const usage = { manualSends: counts.rows[0].manual_sends, autoPosts: counts.rows[0].auto_posts, approvedItems: approved.rows[0].approved }
    res.json({ month: new Date().toISOString().slice(0, 7), ...usage, ...costZone(usage), costWarning: usage.autoPosts > 0 ? 'Confira a tabela de preços e limites da plataforma antes de continuar.' : null })
  } catch (e) { res.status(500).json({ error: e.message }) }
})

/* ── Página inicial e painel web ── */
app.get('/', (_req, res) => {
  res.type('html').send(`<!doctype html>
<html lang="pt-BR"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>Imob Smart</title>
<style>body{font-family:system-ui,sans-serif;max-width:720px;margin:3rem auto;padding:0 1.2rem;color:#16212e;background:#fafbfc}
h1{margin-bottom:.2em}code{background:#e3f2ee;padding:.15em .4em;border-radius:4px}
ul{line-height:2}a{color:#0e6e5c}.card{background:#fff;border:1px solid #d9e1ea;border-radius:10px;padding:1.2rem 1.5rem;margin:1rem 0}</style>
</head><body>
<h1>Imob Smart</h1>
<p>API da plataforma imobiliária — CRM, busca, campanhas e locação.</p>
<div class="card"><strong>Status:</strong> operacional · <a href="/health">/health</a> · <a href="/ready">/ready</a></div>
<div class="card"><strong>Painel do corretor:</strong> <a href="/app">abrir /app</a> (login com usuário e senha)</div>
<div class="card"><strong>Principais endpoints</strong>
<ul>
<li><code>POST /auth/signup</code> · <code>POST /auth/login</code></li>
<li><code>GET/POST /properties</code> · <code>GET /search?note=...</code></li>
<li><code>GET/POST /leads</code> · <code>GET /timeline</code></li>
<li><code>POST /leases</code> · <code>GET /leases</code> · <code>POST /charges/:id/pay</code></li>
<li><code>GET /channel-settings</code> · <code>GET /usage</code></li>
<li><code>GET /public/catalog.json?tenant=piloto</code></li>
</ul></div>
</body></html>`)
})

app.get(['/tutorial', '/docs/TUTORIAL.md'], (_req, res) => {
  const fs = require('node:fs')
  const path = require('node:path')
  const file = path.join(__dirname, '..', 'docs', 'TUTORIAL.md')
  try {
    const markdown = fs.readFileSync(file, 'utf8')
    if (_req.path.endsWith('.md')) return res.type('text/markdown').send(markdown)
    const html = markdown
      .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
      .replace(/^### (.+)$/gm, '<h3>$1</h3>')
      .replace(/^## (.+)$/gm, '<h2>$1</h2>')
      .replace(/^# (.+)$/gm, '<h1>$1</h1>')
      .replace(/```([\\s\\S]*?)```/g, '<pre>$1</pre>')
      .replace(/\\*\\*(.+?)\\*\\*/g, '<strong>$1</strong>')
      .replace(/`([^`]+)`/g, '<code>$1</code>')
      .replace(/\\n\\n/g, '</p><p>').replace(/\\n/g, '<br>')
    return res.type('html').send(`<!doctype html><html lang="pt-BR"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Tutorial Imob Smart</title><style>body{font-family:system-ui,sans-serif;max-width:860px;margin:2rem auto;padding:0 1rem;line-height:1.6;color:#16212e}h1{color:#0e6e5c}h2{border-bottom:1px solid #d9e1ea;padding-bottom:.3rem;margin-top:2rem}pre{background:#eef5f3;padding:1rem;border-radius:8px;overflow:auto}code{background:#e3f2ee;padding:.1rem .3rem;border-radius:4px}</style></head><body><p>${html}</p></body></html>`)
  } catch { return res.status(404).send('Tutorial não encontrado.') }
})

app.get('/app', (_req, res) => {
  res.type('html').send(`<!doctype html>
<html lang="pt-BR"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>Imob Smart — Painel</title>
<style>
:root{--bg:#f6f8fa;--card:#fff;--fg:#16212e;--mut:#5a6b7e;--line:#d9e1ea;--acc:#0e6e5c;--accs:#e3f2ee;--warn:#9a5b12;--warns:#fdf3e4;--ok:#1a7a3a}
*{box-sizing:border-box}body{font-family:system-ui,sans-serif;margin:0;background:var(--bg);color:var(--fg);padding:1.2rem;max-width:960px;margin-inline:auto}
h1{font-size:1.4rem;margin:.2em 0 .8em}h2{font-size:1.05rem;margin:1.6em 0 .6em}
.card{background:var(--card);border:1px solid var(--line);border-radius:10px;padding:1rem 1.2rem;margin:.8rem 0}
.row{display:flex;gap:.6rem;flex-wrap:wrap;align-items:center}
input,button,select{font:inherit;padding:.5rem .7rem;border:1px solid var(--line);border-radius:8px;background:#fff}
button{background:var(--acc);color:#fff;border:none;cursor:pointer}button.sec{background:var(--accs);color:var(--acc)}
button:disabled{opacity:.5;cursor:default}
table{width:100%;border-collapse:collapse;font-size:.9rem;margin-top:.5rem}
th,td{text-align:left;padding:.45rem .6rem;border-bottom:1px solid var(--line)}
th{background:var(--accs)}tr:last-child td{border-bottom:none}
.mut{color:var(--mut);font-size:.85rem}.pill{display:inline-block;padding:.1em .6em;border-radius:999px;font-size:.78rem;font-weight:600}
.pill.ok{background:var(--accs);color:var(--acc)}.pill.warn{background:var(--warns);color:var(--warn)}
#msg{margin:.6rem 0;padding:.6rem .9rem;border-radius:8px;display:none}
#msg.err{display:block;background:#fbeaea;color:#a52a2a}#msg.info{display:block;background:var(--accs);color:var(--acc)}
.grid{display:grid;gap:.8rem;grid-template-columns:repeat(auto-fit,minmax(200px,1fr))}
.kpi{font-size:1.6rem;font-weight:700}.kpi small{font-size:.8rem;color:var(--mut);font-weight:400}
@media(max-width:560px){table{display:block;overflow-x:auto}}
</style></head><body>
<div id="authView">
  <h1>Imob Smart — Painel</h1>
  <div class="card">
    <div class="row"><input id="email" type="email" placeholder="e-mail" autocomplete="username" style="min-width:220px">
    <input id="pass" type="password" placeholder="senha" autocomplete="current-password" style="min-width:160px">
    <button id="btnLogin">Entrar</button></div>
    <p class="mut">Sem conta? O primeiro cadastro vira owner: <button class="sec" id="btnSignup">Criar conta</button></p>
  </div>
</div>
<div id="appView" hidden>
  <div class="row" style="justify-content:space-between"><h1>Imob Smart — Painel</h1>
  <div class="row"><span id="whoami" class="mut"></span><button class="sec" id="btnLogout">Sair</button></div></div>
  <div id="msg"></div>
  <div class="grid" id="kpis"></div>
  <h2>Imóveis</h2>
  <div class="card"><div class="row">
    <input id="pRef" placeholder="ref (A12)" style="max-width:80px">
    <input id="pArea" placeholder="bairro" style="max-width:110px">
    <input id="pPrice" placeholder="preço R$" type="number" min="0" style="max-width:110px">
    <input id="pCity" placeholder="cidade" style="max-width:110px">
    <input id="pM2" placeholder="m²" type="number" min="0" style="max-width:70px">
    <input id="pBeds" placeholder="quartos" type="number" min="0" style="max-width:80px">
    <input id="pBath" placeholder="banh." type="number" min="0" style="max-width:70px">
    <input id="pPark" placeholder="vagas" type="number" min="0" style="max-width:70px">
    <input id="pCondo" placeholder="cond. R$" type="number" min="0" style="max-width:95px">
    <select id="pPurpose" style="max-width:100px"><option value="venda">venda</option><option value="locacao">locação</option></select>
    <label class="mut"><input type="checkbox" id="pFurnished"> mobiliado</label>
    <label class="mut"><input type="checkbox" id="pPets"> pets</label>
    <label class="mut"><input type="checkbox" id="pBalcony"> varanda</label>
    <button id="btnProp">Cadastrar</button></div>
    <div class="row" style="margin-top:.6rem">
      <span class="mut">· busca inteligente:</span><input id="qNote" placeholder="apartamento 3 quartos no Centro até 500 mil, 2 vagas, mobiliado" style="flex:1;min-width:220px">
      <select id="qPurpose" style="max-width:105px"><option value="">finalidade</option><option value="venda">venda</option><option value="locacao">locação</option></select>
      <input id="qMinBeds" type="number" min="0" placeholder="quartos ≥" style="max-width:90px">
      <input id="qMinArea" type="number" min="0" placeholder="m² ≥" style="max-width:75px">
      <input id="qMaxPrice" type="number" min="0" placeholder="preço ≤" style="max-width:95px">
      <label class="mut"><input type="checkbox" id="qFurnished"> mobiliado</label>
      <label class="mut"><input type="checkbox" id="qPets"> pets</label>
      <select id="qSort" style="max-width:150px"><option value="">ordem: score</option><option value="price_asc">menor preço</option><option value="price_desc">maior preço</option><option value="area_desc">maior m²</option></select>
      <button id="btnSearch" class="sec">Buscar</button>
      <button id="btnInsights" class="sec">Insights</button></div>
    <div id="searchMeta" class="mut" style="margin-top:.4rem"></div>
    <div id="insightBox"></div>
    <div id="propList"></div>
    <div id="propMatchBox" style="margin-top:.8rem"></div>
  </div>
  <h2>Leads</h2>
  <div class="card"><div class="row">
    <input id="lName" placeholder="nome" style="max-width:140px">
    <input id="lPhone" placeholder="telefone 5511..." style="max-width:140px">
    <input id="lCity" list="cityList" placeholder="cidade" style="max-width:110px">
    <datalist id="cityList"><option value="Itapetininga"><option value="Tatuí"><option value="Sorocaba"><option value="Campinas"><option value="São Paulo"><option value="Curitiba"></datalist>
    <select id="lPurpose" style="max-width:100px"><option value="venda">quer comprar</option><option value="locacao">quer alugar</option><option value="proprietario">quer vender/anunciar</option></select>
    <input id="lAreas" placeholder="bairros (separados por vírgula)" style="max-width:200px">
    <input id="lMaxPrice" type="number" min="0" placeholder="orçamento ≤ R$" style="max-width:120px">
    <input id="lBeds" type="number" min="0" placeholder="quartos ≥" style="max-width:85px">
    <label class="mut"><input type="checkbox" id="lConsent"> consentimento</label>
    <button id="btnLead">Registrar</button></div>
    <div class="mut" style="margin-top:.4rem">Perfil do lead alimenta o match automático: imóvel ↔ lead.</div>
    <div id="leadList"></div>
  </div>
  <h2>Locação</h2>
  <div class="card"><div class="row">
    <input id="leApp" placeholder="locatário" style="max-width:150px">
    <input id="leVal" placeholder="aluguel (inteiros)" type="number" min="1" style="max-width:140px">
    <input id="leStart" type="date" style="max-width:150px">
    <span class="mut">imóvel:</span><select id="leProp" style="max-width:160px"></select>
    <button id="btnLease">Criar contrato (12x)</button></div>
    <div id="leaseList"></div>
  </div>
  <h2>Canais e uso</h2>
  <div class="card"><div id="chanList"></div><div id="usageBox" class="mut" style="margin-top:.6rem"></div></div>
</div>
<script>
const $=id=>document.getElementById(id);let TOKEN=sessionStorage.getItem('tok')||'';let BASE='';
const msg=(t,cls)=>{const m=$('msg');m.textContent=t;m.className=cls||'';if(t){setTimeout(()=>{m.className='';m.textContent=''},4000)}};
const api=async(p,opt={})=>{const r=await fetch(BASE+p,{...opt,headers:{'Content-Type':'application/json',...(TOKEN?{Authorization:'Bearer '+TOKEN}:{}),...(opt.headers||{})}});const j=await r.json().catch(()=>({}));if(!r.ok)throw new Error(j.error||('HTTP '+r.status));return j};
const brl=v=>v==null?'—':Number(v).toLocaleString('pt-BR',{style:'currency',currency:'BRL',maximumFractionDigits:0});
function saveTok(t){TOKEN=t;t?sessionStorage.setItem('tok',t):sessionStorage.removeItem('tok')}
function showApp(){ $('authView').hidden=!!TOKEN; $('appView').hidden=!TOKEN; if(TOKEN){loadAll()} }
async function loadAll(){ try{
  const [props,leads,leases,chan,usage]=await Promise.all([api('/properties'),api('/leads'),api('/leases'),api('/channel-settings'),api('/usage')]);
  renderKpis(props,leads,leases,usage); renderProps(props); renderLeads(leads); renderLeases(leases);
  $('leProp').innerHTML=props.map(p=>'<option value="'+p.id+'">'+(p.ref||'?')+' · '+(p.area||'')+'</option>').join('')||'<option value="">cadastre um imóvel</option>';
  $('chanList').innerHTML=chan.channels.map(c=>'<span class="pill '+(c.mode==='off'?'warn':'ok')+'">'+c.channel+': '+c.mode+'</span> ').join('');
  $('usageBox').textContent='Uso do mês ('+usage.month+'): zona '+usage.zone+' · manuais '+usage.manualSends+' · automáticas '+usage.autoPosts+' · '+(usage.detail||'');
 }catch(e){msg(e.message,'err')}}
function renderKpis(p,l,ls,u){$('kpis').innerHTML=[['Imóveis',p.length],['Leads',l.length],['Contratos',ls.length],['Zona de custo',u.zone]].map(([k,v])=>'<div class="card"><div class="kpi">'+v+' <small>'+k+'</small></div></div>').join('')}
function renderProps(rows){$('propList').innerHTML=rows.length?'<table><tr><th>Ref</th><th>Bairro</th><th>Tipo</th><th>Preço</th><th>Detalhes</th><th>R$/m²</th><th>Score</th><th>Status</th></tr>'+rows.map(p=>{
const det=[p.beds?p.beds+'q':'',p.bathrooms?p.bathrooms+'b':'',p.suites?p.suites+' suíte':'',p.parking_spaces?p.parking_spaces+'v':'',p.area_m2?p.area_m2+'m²':'',p.condo?'cond '+brl(p.condo):'',p.rent?'aluguel '+brl(p.rent):'',p.furnished?'mob.':'',p.pet_friendly?'pets':'',p.balcony?'var.':'',p.condition==='novo'?'novo':''].filter(Boolean).join(' · ');
return '<tr><td>'+(p.ref||'')+'</td><td>'+(p.area||'')+'</td><td>'+(p.type||'')+'</td><td>'+brl(p.price)+'</td><td class="mut">'+(det||'—')+'</td><td>'+(p.price_per_m2?brl(p.price_per_m2):'—')+'</td><td>'+(p.score!=null?'<strong>'+p.score+'</strong>/100'+((p.matched||p.whyNot)?'<br><span class="mut" style="font-size:.75rem">'+[...(p.matched||[]).slice(0,2),...(p.whyNot||[]).slice(0,1)].join('; ')+'</span>':''):'—')+'</td><td>'+(p.status||'')+'</td></tr>'}).join('')+'</table>':'<p class="mut">Nenhum imóvel ainda.</p>'}
function renderLeads(rows){$('leadList').innerHTML=rows.length?'<table><tr><th>Nome</th><th>Cidade</th><th>Procura</th><th>Perfil</th><th>Consent.</th><th></th></tr>'+rows.map(l=>{
const prof=l.profile||{};const busca=[prof.purpose==='locacao'?'alugar':prof.purpose==='venda'?'comprar':'',prof.areas?.length?prof.areas.join('/'):'',prof.max_price?'≤'+brl(prof.max_price):'',prof.max_rent?'aluguel ≤'+brl(prof.max_rent):'',prof.min_beds?prof.min_beds+'+q':'',prof.furnished?'mob.':''].filter(Boolean).join(' · ')||'—';
return '<tr><td>'+(l.name||'')+'</td><td>'+(l.city||'—')+'</td><td>'+(l.source||'')+'</td><td class="mut">'+busca+'</td><td>'+(l.consent?'sim':'não')+'</td><td>'+(l.consent?'<button class="sec" onclick="leadMatches(\\\''+l.id+'\\\',\\\''+(l.name||'').replace(/'/g,'')+'\\\')">Imóveis p/ este lead</button> ':'<span class="mut">sem consent.</span>')+'</td></tr>'}).join('')+'</table>':'<p class="mut">Nenhum lead ainda.</p>'}
window.leadMatches=async(id,name)=>{try{const r=await api('/leads/'+id+'/matches?minScore=60');if(!r.matches.length)return msg('Nenhum imóvel compatível (score ≥ 60) para '+name+'.','info');renderProps(r.matches);$('searchMeta').textContent='Imóveis compatíveis com '+name+' (score ≥ '+r.minScore+') — '+r.matches.length+' resultado(s)';window.scrollTo({top:0,behavior:'smooth'})}catch(e){msg(e.message,'err')}}
window.propLeadMatches=async(id,ref)=>{try{const r=await api('/properties/'+id+'/lead-matches?minScore=60');const box=document.getElementById('propMatchBox');if(!r.matches.length){box.innerHTML='<p class="mut">Nenhum lead compatível com '+ref+' ainda. Cadastre leads com perfil e consentimento.</p>';return}
box.innerHTML='<table><tr><th>Lead</th><th>Score</th><th>Aderência</th><th>Contato (manual)</th></tr>'+r.matches.map(m=>'<tr><td>'+(m.name||'')+'</td><td><strong>'+m.score+'</strong>/100</td><td class="mut">'+((m.matched||[]).slice(0,3).join('; ')||'—')+'</td><td><a class="pill ok" style="text-decoration:none" href="'+m.waLink+'" target="_blank" onclick="fetch(\'/manual-actions/x\',{method:\'POST\'})">Abrir WhatsApp</a></td></tr>').join('')+'</table><p class="mut">Revise a mensagem e envie manualmente. Só leads com consentimento aparecem.</p>'}catch(e){msg(e.message,'err')}}
function renderLeases(rows){$('leaseList').innerHTML=rows.length?'<table><tr><th>Locatário</th><th>Imóvel</th><th>Valor</th><th>Início</th><th>Status</th><th>Parcelas</th><th></th></tr>'+rows.map(l=>'<tr><td>'+(l.applicant_name||'')+'</td><td>'+(l.property_ref||'')+'</td><td>'+brl(l.value)+'</td><td>'+(l.start_date||'')+'</td><td>'+(l.status||'')+'</td><td>'+(l.pending_charges!=null?l.pending_charges+' em aberto · '+brl(l.paid_total)+' pago':'—')+'</td><td>'+rentalActions(l)+'</td></tr>').join('')+'</table>':'<p class="mut">Nenhum contrato ainda.</p>'}
function rentalActions(l){let h='';if(l.status==='rascunho')h+='<button class="sec" onclick="leaseAct(\\\''+l.id+'\\\',\\\'activate\\\')">Ativar</button> ';if(l.status==='ativa')h+='<button class="sec" onclick="payFirst(\\\''+l.id+'\\\')">Registrar 1º pagamento</button>';return h}
window.leaseAct=async(id,act)=>{try{await api('/leases/'+id+'/'+act,{method:'POST',body:JSON.stringify({})});msg('Contrato atualizado.','info');loadAll()}catch(e){msg(e.message,'err')}}
window.payFirst=async id=>{try{const ls=await api('/leases');const l=ls.find(x=>x.id===id);msg('Abra /leases para registrar pagamento da cobrança.','info');loadAll()}catch(e){msg(e.message,'err')}}
$('btnLogin').onclick=async()=>{try{const r=await api('/auth/login',{method:'POST',body:JSON.stringify({email:$('email').value,password:$('pass').value})});saveTok(r.token);showApp();msg('Bem-vinda(o)!','info')}catch(e){msg(e.message,'err')}};
$('btnSignup').onclick=async()=>{try{const r=await api('/auth/signup',{method:'POST',body:JSON.stringify({email:$('email').value,password:$('pass').value,role:'owner'})});saveTok(r.token);showApp();msg('Conta criada.','info')}catch(e){msg(e.message,'err')}};
$('btnLogout').onclick=()=>{saveTok('');showApp()};
$('btnProp').onclick=async()=>{try{await api('/properties',{method:'POST',body:JSON.stringify({ref:$('pRef').value,area:$('pArea').value,price:Number($('pPrice').value),city:$('pCity').value||'Itapetininga',area_m2:Number($('pM2').value)||null,beds:Number($('pBeds').value)||0,bathrooms:Number($('pBath').value)||0,parking_spaces:Number($('pPark').value)||0,condo:Number($('pCondo').value)||null,purpose:$('pPurpose').value,furnished:$('pFurnished').checked,pet_friendly:$('pPets').checked,balcony:$('pBalcony').checked})});msg('Imóvel cadastrado.','info');loadAll()}catch(e){msg(e.message,'err')}};
function renderInsights(ins){if(!ins)return;$('insightBox').innerHTML='<details><summary>Insights do catálogo ('+ins.summary.available+' disponíveis)</summary><div style="padding:.5rem 0">'+(ins.suggestions||[]).map(s=>'• '+s).join('<br>')+(ins.pricePerM2.median?'<br>• Mediana preço/m²: '+brl(ins.pricePerM2.median):'')+'</div></details>'}
$('btnInsights').onclick=async()=>{try{renderInsights(await api('/insights'))}catch(e){msg(e.message,'err')}};
async function runSearch(){try{const q=new URLSearchParams();if($('qNote').value.trim())q.set('note',$('qNote').value.trim());if($('qPurpose').value)q.set('purpose',$('qPurpose').value);if($('qMinBeds').value)q.set('min_beds',$('qMinBeds').value);if($('qMinArea').value)q.set('min_area_m2',$('qMinArea').value);if($('qMaxPrice').value)q.set('max_price',$('qMaxPrice').value);if($('qFurnished').checked)q.set('furnished','true');if($('qPets').checked)q.set('pet_friendly','true');if($('qSort').value)q.set('sort',$('qSort').value);const r=await api('/search?'+q);renderProps(r.results);renderInsights(r.insights);
const c=r.criteria||{};const crit=[c.areas?.length?'bairro: '+c.areas.join(', '):'',c.types?.length?'tipo: '+c.types.join('/'):'',c.min_price?'mín '+brl(c.min_price):'',c.max_price?'máx '+brl(c.max_price):'',c.max_rent?'aluguel ≤ '+brl(c.max_rent):'',c.max_condo?'cond ≤ '+brl(c.max_condo):'',c.min_beds?c.min_beds+'+ quartos':'',c.min_suites?c.min_suites+'+ suítes':'',c.min_parking?c.min_parking+'+ vagas':'',c.min_area_m2?c.min_area_m2+'+ m²':'',c.furnished===true?'mobiliado':c.furnished===false?'sem mobília':'',c.pets===true?'pets ok':'',c.balcony===true?'varanda':'',c.purpose?'finalidade: '+c.purpose:''].filter(Boolean).join(' · ');
$('searchMeta').textContent='Critérios interpretados: '+(crit||'nenhum — use o texto livre')+' · '+r.results.length+' resultado(s)';
if(c.purpose)$('qPurpose').value=c.purpose;
if(c.min_beds!=null&&!$('qMinBeds').value)$('qMinBeds').value=c.min_beds;
if(c.min_area_m2!=null&&!$('qMinArea').value)$('qMinArea').value=c.min_area_m2;
if(c.max_price!=null&&!$('qMaxPrice').value)$('qMaxPrice').value=c.max_price;
if(c.furnished===true)$('qFurnished').checked=true;
if(c.pets===true)$('qPets').checked=true;}catch(e){msg(e.message,'err')}}
$('btnSearch').onclick=runSearch;
let searchTimer; $('qNote').addEventListener('input',()=>{clearTimeout(searchTimer);if($('qNote').value.trim().length>=4)searchTimer=setTimeout(runSearch,650)});
['qPurpose','qMinBeds','qMinArea','qMaxPrice','qFurnished','qPets','qSort'].forEach(id=>$(id).addEventListener('change',runSearch));
$('btnLead').onclick=async()=>{try{const purpose=$('lPurpose').value;const profile={purpose:purpose==='proprietario'?null:purpose,areas:$('lAreas').value.split(',').map(x=>x.trim()).filter(Boolean),max_price:Number($('lMaxPrice').value)||null,min_beds:Number($('lBeds').value)||null};await api('/leads',{method:'POST',body:JSON.stringify({name:$('lName').value,phone:$('lPhone').value.replace(/\\D/g,''),city:$('lCity').value,consent:$('lConsent').checked,source:'painel',profile})});msg('Lead registrado com perfil de busca.','info');loadAll()}catch(e){msg(e.message,'err')}};
$('btnLease').onclick=async()=>{try{await api('/leases',{method:'POST',body:JSON.stringify({property_id:$('leProp').value,applicant_name:$('leApp').value,value:Number($('leVal').value),start_date:$('leStart').value,months:12})});msg('Contrato criado em rascunho com 12 cobranças.','info');loadAll()}catch(e){msg(e.message,'err')}};
$('pass').addEventListener('keydown',e=>{if(e.key==='Enter')$('btnLogin').click()});
showApp();
</script>
</body></html>`)
})

/* ── IA Local (Anthropic via Ollama) com seleção automática de modelo ── */
app.get('/ai/status', authenticateToken, async (req, res) => {
  try {
    const { listModels } = require('./ai-local')
    const models = await listModels()
    res.json({
      ok: models.ok,
      models: models.models || [],
      autoModel: {
        generate: autoModel('generate'),
        code: autoModel('code'),
        legal: autoModel('legal'),
        analysis: autoModel('analysis'),
        match: autoModel('match'),
        quick: autoModel('quick'),
      },
      note: 'IA local rodando no Ollama — nenhum dado sai para APIs externas.',
    })
  } catch (e) { res.status(500).json({ error: e.message }) }
})

app.post('/ai/generate', authenticateToken, authorize('property:read'), async (req, res) => {
  const { prompt, model = 'auto', system = '', task = 'generate' } = req.body || {}
  if (!prompt || String(prompt).trim().length < 3) return res.status(400).json({ error: 'Informe um prompt (mín. 3 caracteres).' })
  try {
    const result = await generate({ prompt: String(prompt).slice(0, 4000), model, system, temperature: 0.3, task })
    res.json({ model: result.model, response: result.response, duration_ms: result.totalDuration })
  } catch (e) { res.status(500).json({ error: e.message }) }
})

app.post('/properties/:id/ai-description', authenticateToken, authorize('property:write'), async (req, res) => {
  const { tone = 'profissional', model = 'auto' } = req.body || {}
  try {
    const { rows } = await pool.query(`SELECT * FROM properties WHERE id = $1 AND tenant_id = $2`, [req.params.id, req.user.tenant_id])
    if (rows.length === 0) return res.status(404).json({ error: 'Imóvel não encontrado neste tenant.' })
    const p = rows[0]
    const result = await generatePropertyDescription({ property: p, tone, model })
    res.json({ propertyId: p.id, ref: p.ref, description: result.description, model: result.model })
  } catch (e) { res.status(500).json({ error: e.message }) }
})

app.post('/ai/analyze-legal', authenticateToken, authorize('property:read'), async (req, res) => {
  const { text, model = 'auto' } = req.body || {}
  if (!text || String(text).trim().length < 20) return res.status(400).json({ error: 'Informe o texto jurídico (mín. 20 caracteres).' })
  try {
    const result = await analyzeLegalText({ text: String(text).slice(0, 4000), model })
    res.json({ analysis: result.analysis, model: result.model })
  } catch (e) { res.status(500).json({ error: e.message }) }
})

app.get('/leads/:id/ai-match-explain/:propertyId', authenticateToken, authorize('lead:read'), async (req, res) => {
  const { model = 'auto' } = req.query
  try {
    const lead = await pool.query(`SELECT id, name, profile FROM leads WHERE id = $1 AND tenant_id = $2`, [req.params.id, req.user.tenant_id])
    if (lead.rows.length === 0) return res.status(404).json({ error: 'Lead não encontrado neste tenant.' })
    const prop = await pool.query(`SELECT * FROM properties WHERE id = $1 AND tenant_id = $2`, [req.params.propertyId, req.user.tenant_id])
    if (prop.rows.length === 0) return res.status(404).json({ error: 'Imóvel não encontrado neste tenant.' })
    const profile = lead.rows[0].profile || {}
    const { matchPropertiesForLead } = require('./lead-match')
    const matches = matchPropertiesForLead(buildLeadProfile(profile), [prop.rows[0]], 0)
    const score = matches[0]?.score ?? 0
    const result = await explainMatch({ lead: { name: lead.rows[0].name, profile }, property: prop.rows[0], score, model })
    res.json({ leadId: lead.rows[0].id, propertyId: prop.rows[0].id, score, explanation: result.explanation, model: result.model })
  } catch (e) { res.status(500).json({ error: e.message }) }
})

app.get('/ai/market-insights', authenticateToken, authorize('property:read'), async (req, res) => {
  const { model = 'auto' } = req.query
  try {
    const { rows } = await pool.query(`SELECT ${PROP_FIELDS} FROM properties WHERE tenant_id = $1`, [req.user.tenant_id])
    const insights = computeInsights(rows)
    const result = await marketInsights({ insights, model })
    res.json({ summary: result.summary, model: result.model, insights })
  } catch (e) { res.status(500).json({ error: e.message }) }
})

/* ── Complementos: campanhas, upload de fotos, feeds, cobranças, triagem, calendário, tenants ── */
app.get('/campaigns', authenticateToken, authorize('campaign:read'), async (req, res) => {
  try {
    const { rows } = await pool.query(`SELECT id, name, kind, status, goal, created_at FROM campaigns WHERE tenant_id = $1 ORDER BY created_at DESC`, [req.user.tenant_id])
    res.json(rows)
  } catch (e) { res.status(500).json({ error: e.message }) }
})

app.post('/campaigns', authenticateToken, authorize('campaign:write'), async (req, res) => {
  const { name, kind = 'venda', goal = 'lead' } = req.body || {}
  if (!name || String(name).trim().length < 3) return res.status(400).json({ error: 'Informe o nome da campanha (mín. 3 caracteres).' })
  try {
    const { rows } = await pool.query(
      `INSERT INTO campaigns (tenant_id, name, kind, goal) VALUES ($1,$2,$3,$4) RETURNING id, name, kind, status, goal, created_at`,
      [req.user.tenant_id, String(name).trim(), String(kind).slice(0, 50), String(goal).slice(0, 50)])
    res.status(201).json(rows[0])
  } catch (e) { res.status(500).json({ error: e.message }) }
})

// Upload de foto via base64 (até 2 MB decodificados), fica não autorizada por padrão
app.post('/properties/:id/photos', authenticateToken, authorize('property:write'), async (req, res) => {
  const { filename, mime, dataBase64 } = req.body || {}
  if (!filename || !/^[\w.\- ]{1,120}$/.test(String(filename))) return res.status(400).json({ error: 'filename inválido.' })
  if (!['image/jpeg', 'image/png', 'image/webp'].includes(mime)) return res.status(400).json({ error: 'mime precisa ser image/jpeg, image/png ou image/webp.' })
  const buf = Buffer.from(String(dataBase64 || ''), 'base64')
  if (!buf.length || buf.length > 2 * 1024 * 1024) return res.status(400).json({ error: 'Imagem precisa ter entre 1 byte e 2 MB.' })
  try {
    const owner = await pool.query(`SELECT id FROM properties WHERE id = $1 AND tenant_id = $2`, [req.params.id, req.user.tenant_id])
    if (owner.rows.length === 0) return res.status(404).json({ error: 'Imóvel não encontrado neste tenant.' })
    const dir = process.env.PHOTOS_DIR || '/tmp/imob-photos'
    const fs = require('node:fs')
    fs.mkdirSync(dir, { recursive: true })
    const name = require('node:crypto').randomUUID() + '-' + String(filename).replace(/[^\w.\-]/g, '_')
    fs.writeFileSync(require('node:path').join(dir, name), buf)
    // URL relativa servida por /public/photos/:file
    const url = `/public/photos/${encodeURIComponent(name)}`
    const { rows } = await pool.query(
      `INSERT INTO property_media (tenant_id, property_id, url, authorized) VALUES ($1,$2,$3,FALSE) RETURNING id, property_id, url, authorized, created_at`,
      [req.user.tenant_id, req.params.id, url])
    res.status(201).json({ ...rows[0], note: 'Foto salva e não autorizada. Use /properties/:id/media/:mediaId/authorize para liberar.' })
  } catch (e) { res.status(500).json({ error: e.message }) }
})

app.get('/public/photos/:file', async (req, res) => {
  try {
    const dir = process.env.PHOTOS_DIR || '/tmp/imob-photos'
    const name = require('node:path').basename(String(req.params.file))
    res.sendFile(require('node:path').join(dir, name), { maxAge: '1h' }, err => { if (err && !res.headersSent) res.status(404).send('Foto não encontrada.') })
  } catch { res.status(404).send('Foto não encontrada.') }
})

// Feed CSV (planilhas) — só disponíveis com versão aprovada
app.get('/public/feed.csv', async (req, res) => {
  const tenant = String(req.query.tenant || 'piloto')
  try {
    const t = await pool.query(`SELECT id FROM tenants WHERE slug = $1`, [tenant])
    if (t.rows.length === 0) return res.status(404).send('Catálogo não encontrado.')
    const catalog = await approvedCatalog(t.rows[0].id)
    const lines = ['ref;tipo;bairro;cidade;uf;preco;quartos;condominio;elevador;vaga;conferido_em']
    for (const { facts } of catalog) {
      lines.push([facts.ref, facts.type, facts.area, facts.city, facts.uf, facts.price ?? '', facts.beds ?? '', facts.fee ?? '', facts.elevator ?? '', facts.garage ?? '', facts.conferenceDate ?? ''].join(';'))
    }
    res.set('Content-Type', 'text/csv; charset=utf-8').set('Content-Disposition', 'attachment; filename="catalogo.csv"').send('﻿' + lines.join('\n'))
  } catch { res.status(500).send('Não foi possível gerar o feed.') }
})

// Feed XML (integrações) — mesma política do catálogo
app.get('/public/feed.xml', async (req, res) => {
  const tenant = String(req.query.tenant || 'piloto')
  const escX = s => String(s ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
  try {
    const t = await pool.query(`SELECT id FROM tenants WHERE slug = $1`, [tenant])
    if (t.rows.length === 0) return res.status(404).send('Catálogo não encontrado.')
    const catalog = await approvedCatalog(t.rows[0].id)
    const items = catalog.map(({ facts }) =>
      `  <listing>\n    <ref>${escX(facts.ref)}</ref>\n    <type>${escX(facts.type)}</type>\n    <area>${escX(facts.area)}</area>\n    <city>${escX(facts.city)}</city>\n    <price>${escX(facts.price)}</price>\n    ${facts.photos.map(u => `<photo>${escX(u)}</photo>`).join('\n    ')}\n  </listing>`).join('\n')
    res.type('application/xml').send(`<?xml version="1.0" encoding="UTF-8"?>\n<listings tenant="${escX(tenant)}">\n${items}\n</listings>`)
  } catch { res.status(500).send('Não foi possível gerar o feed.') }
})

// Cobranças atrasadas com dias de atraso
app.get('/charges/overdue', authenticateToken, authorize('lease:read'), async (req, res) => {
  try {
    const { rows } = await pool.query(`
      SELECT c.id, c.seq, c.due_date, c.amount, c.status, l.applicant_name, p.ref AS property_ref,
        (CURRENT_DATE - c.due_date) AS days_overdue
      FROM charges c JOIN leases l ON l.id = c.lease_id JOIN properties p ON p.id = l.property_id
      WHERE c.tenant_id = $1 AND c.status = 'pendente' AND c.due_date < CURRENT_DATE
      ORDER BY c.due_date ASC`, [req.user.tenant_id])
    res.json(rows)
  } catch (e) { res.status(500).json({ error: e.message }) }
})

// Lembrete manual de cobrança via wa.me (mesmo fluxo assistido dos leads)
app.post('/charges/:id/remind', authenticateToken, authorize('lease:write'), async (req, res) => {
  try {
    const c = await pool.query(`
      SELECT c.id, c.amount, c.due_date, l.applicant_name, l.applicant_phone, l.id AS lease_id
      FROM charges c JOIN leases l ON l.id = c.lease_id
      WHERE c.id = $1 AND c.tenant_id = $2 AND c.status = 'pendente'`, [req.params.id, req.user.tenant_id])
    if (c.rows.length === 0) return res.status(404).json({ error: 'Cobrança não encontrada ou já paga.' })
    const row = c.rows[0]
    if (!row.applicant_phone) return res.status(400).json({ error: 'Contrato sem telefone do locatário.' })
    const text = `Olá, ${row.applicant_name}. Lembrete: a parcela ${row.due_date} de ${Number(row.amount).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL', maximumFractionDigits: 0 })} está em aberto. Qualquer dúvida, estamos à disposição.`
    const link = buildWaMeLink({ phone: row.applicant_phone, text })
    await pool.query(`INSERT INTO manual_actions (tenant_id, lead_id, channel, action, created_by) VALUES ($1, NULL, 'whatsapp', 'link_gerado', $2)`, [req.user.tenant_id, req.user.sub || null])
    res.json({ link, mode: 'manual', message: 'Revise e envie manualmente. O app não confirma o envio.' })
  } catch (e) { res.status(400).json({ error: e.message }) }
})

// Triagem objetiva do locatário — registra checklist, decisão fica sempre com o humano
app.post('/leases/:id/screening', authenticateToken, authorize('lease:write'), async (req, res) => {
  const { checklist = {}, consent, notes = '' } = req.body || {}
  if (consent !== true) return res.status(400).json({ error: 'Triagem exige consent=true do candidato.' })
  const boolKeys = ['renda_comprovada', 'documentos_ok', 'fiador_ou_caucao', 'referencias_ok']
  const clean = {}
  for (const k of boolKeys) clean[k] = checklist[k] === true
  try {
    const l = await pool.query(`SELECT id FROM leases WHERE id = $1 AND tenant_id = $2`, [req.params.id, req.user.tenant_id])
    if (l.rows.length === 0) return res.status(404).json({ error: 'Contrato não encontrado neste tenant.' })
    const passed = boolKeys.every(k => clean[k])
    const { rows } = await pool.query(
      `INSERT INTO audit_events (tenant_id, user_id, action, target_type, target_id, details) VALUES ($1,$2,'lease:screening','lease',$3,$4) RETURNING id, created_at`,
      [req.user.tenant_id, req.user.sub || null, req.params.id, JSON.stringify({ checklist: clean, consent, notes: String(notes).slice(0, 500), passed, decidedBy: 'humano' })])
    res.status(201).json({ screeningId: rows[0].id, checklist: clean, passed, decision: 'pendente — decisão final é humana' })
  } catch (e) { res.status(500).json({ error: e.message }) }
})

// Calendário ICS privado — vistorias, início/fim de contrato e vencimentos
app.post('/me/calendar-token', authenticateToken, async (req, res) => {
  try {
    const ct = require('node:crypto').randomBytes(24).toString('hex')
    await pool.query(`UPDATE users SET calendar_token = $3 WHERE id = $1 AND tenant_id = $2`, [req.user.sub, req.user.tenant_id, ct])
    const base = process.env.PUBLIC_BASE_URL || `https://${req.headers.host}`
    res.json({ url: `${base}/calendar.ics?ct=${ct}`, message: 'Adicione no Google Calendar: Outras agendas → + → Do URL.' })
  } catch (e) { res.status(500).json({ error: e.message }) }
})

app.get('/calendar.ics', async (req, res) => {
  try {
    const u = await pool.query(`SELECT id, tenant_id FROM users WHERE calendar_token = $1`, [String(req.query.ct || '')])
    if (u.rows.length === 0) return res.status(404).send('Token de calendário inválido.')
    const tenantId = u.rows[0].tenant_id
    const events = []
    const insp = await pool.query(`SELECT i.*, p.ref FROM inspections i JOIN properties p ON p.id = i.property_id WHERE i.tenant_id = $1 AND i.scheduled_at IS NOT NULL`, [tenantId])
    for (const i of insp.rows) events.push({ dt: i.scheduled_at, uid: i.id, sum: `Vistoria ${i.kind} · ${i.ref}` })
    const leases = await pool.query(`SELECT l.*, p.ref FROM leases l JOIN properties p ON p.id = l.property_id WHERE l.tenant_id = $1`, [tenantId])
    for (const l of leases.rows) {
      if (l.start_date) events.push({ dt: (l.start_date instanceof Date ? l.start_date.toISOString().slice(0, 10) : l.start_date) + 'T09:00:00Z', uid: 'start-' + l.id, sum: `Início contrato · ${l.ref}` })
      if (l.end_date) events.push({ dt: (l.end_date instanceof Date ? l.end_date.toISOString().slice(0, 10) : l.end_date) + 'T09:00:00Z', uid: 'end-' + l.id, sum: `Fim contrato · ${l.id}` })
    }
    const ch = await pool.query(`SELECT c.*, l.applicant_name FROM charges c JOIN leases l ON l.id = c.lease_id WHERE c.tenant_id = $1`, [tenantId])
    for (const c of ch.rows) { const due = c.due_date instanceof Date ? c.due_date.toISOString().slice(0, 10) : c.due_date; events.push({ dt: due + 'T12:00:00Z', uid: 'chg-' + c.id, sum: `Vencimento parcela · ${c.applicant_name}` }) }
    const fmt = d => { const iso = (d instanceof Date ? d.toISOString() : new Date(d).toISOString()); return iso.replace(/[-:]/g, '').slice(0, 15) + 'Z' }
    const ics = ['BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//ImobSmart//PT-BR', 'CALSCALE:GREGORIAN',
      ...events.flatMap(e => ['BEGIN:VEVENT', `UID:${e.uid}@imobsmart`, `DTSTAMP:${fmt(new Date().toISOString())}`, `DTSTART:${fmt(e.dt)}`, `SUMMARY:${String(e.sum).replace(/[,;]/g, ' ')}`, 'END:VEVENT']),
      'END:VCALENDAR'].join('\r\n')
    res.type('text/calendar').send(ics)
  } catch { res.status(500).send('Não foi possível gerar o calendário.') }
})

// Multi-tenant: owner cria nova imobiliária com admin próprio
app.post('/tenants', authenticateToken, authorize('user:write'), async (req, res) => {
  const { slug, name, adminEmail, adminPassword } = req.body || {}
  if (!/^[a-z0-9-]{3,60}$/.test(String(slug || ''))) return res.status(400).json({ error: 'slug precisa ser letras minúsculas, números e hífen (3–60).' })
  if (!name || String(name).trim().length < 3) return res.status(400).json({ error: 'Informe o nome da imobiliária.' })
  if (!/^\S+@\S+\.\S+$/.test(String(adminEmail || ''))) return res.status(400).json({ error: 'E-mail do administrador inválido.' })
  if (String(adminPassword || '').length < 8) return res.status(400).json({ error: 'Senha do administrador precisa ter ao menos 8 caracteres.' })
  try {
    const exists = await pool.query(`SELECT 1 FROM tenants WHERE slug = $1`, [slug])
    if (exists.rows.length) return res.status(409).json({ error: 'Já existe uma imobiliária com esse slug.' })
    const t = (await pool.query(`INSERT INTO tenants (slug, name) VALUES ($1,$2) RETURNING id, slug, name`, [slug, String(name).trim()])).rows[0]
    const hash = await hashPassword(adminPassword)
    await pool.query(`INSERT INTO users (tenant_id, email, password_hash, role) VALUES ($1,$2,$3,'owner')`, [t.id, String(adminEmail).toLowerCase(), hash])
    for (const channel of ['instagram', 'facebook', 'whatsapp']) {
      const settings = defaultChannelSettings(channel)
      await pool.query(`INSERT INTO channel_settings (tenant_id, channel, mode, daily_limit, approval_required, window_start, window_end, paid_templates_ack) VALUES ($1,$2,$3,$4,$5,$6,$7,$8) ON CONFLICT DO NOTHING`,
        [t.id, channel, settings.mode, settings.dailyLimit, settings.approvalRequired, settings.windowStart, settings.windowEnd, settings.paidTemplatesAck])
    }
    res.status(201).json({ tenant: { id: t.id, slug: t.slug, name: t.name }, admin: { email: adminEmail.toLowerCase(), role: 'owner' }, message: 'Imobiliária criada com admin owner e canais desligados.' })
  } catch (e) { res.status(500).json({ error: e.message }) }
})

/* ── Sincronização de migração simples ── */
// Locação completa (Sprint 5): contratos, cobranças, manutenção, vistorias, renovações
const rentals = registerRentalsRoutes({ app, pool, authenticateToken, authorize })
// Node CLI: `node src/migrations-runner.js up`
// Para este demo, basta rodar initDB uma vez.

app.listen(PORT, async () => {
  console.log(`🚀 Servidor rodando em http://localhost:${PORT}`)
  await initDB()
  try {
    await pool.query(`ALTER TABLE users ADD COLUMN IF NOT EXISTS calendar_token TEXT`)
    await pool.query(`CREATE UNIQUE INDEX IF NOT EXISTS users_calendar_token_idx ON users(calendar_token) WHERE calendar_token IS NOT NULL`)
    await pool.query(`ALTER TABLE leases ADD COLUMN IF NOT EXISTS applicant_phone VARCHAR(20)`)
    await pool.query(`ALTER TABLE saved_searches ADD COLUMN IF NOT EXISTS alert_settings JSONB NOT NULL DEFAULT '{}'`)
    console.log('✅ Colunas complementares prontas')
  } catch (e) { console.error('Colunas:', e.message) }
  try { await rentals.ensureTables(); console.log('✅ Tabelas de locação prontas') } catch (e) { console.error('Locação:', e.message) }
  console.log('✅ Migração e seed concluídas')
})

module.exports = { app, pool }
