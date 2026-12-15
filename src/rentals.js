'use strict'

/**
 * Sprint 5 — Locação completa: contratos, cobranças, pagamentos,
 * manutenção, vistorias e renovações. Valores em reais inteiros.
 *
 * Estados:
 *   lease       : rascunho → ativa → encerrada
 *   charge      : pendente → paga
 *   ticket      : aberto   → resolvido
 *   inspection  : agendada → realizada
 *   renewal     : proposta → aceita | recusada
 */

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/

/** Gera cobranças mensais: count parcelas a partir do mês da data inicial. */
function buildMonthlyCharges(startDate, value, count) {
  if (!DATE_RE.test(String(startDate || ''))) throw new Error('Data inicial precisa estar no formato AAAA-MM-DD.')
  const v = Number(value)
  const n = Number(count)
  if (!Number.isInteger(v) || v <= 0) throw new Error('Valor do aluguel precisa ser inteiro positivo (reais).')
  if (!Number.isInteger(n) || n < 1 || n > 60) throw new Error('Quantidade de parcelas precisa ser inteiro entre 1 e 60.')
  const [y, m] = startDate.split('-').map(Number)
  const charges = []
  for (let i = 0; i < n; i++) {
    const dt = new Date(Date.UTC(y, m - 1 + i, 1))
    const due = `${dt.getUTCFullYear()}-${String(dt.getUTCMonth() + 1).padStart(2, '0')}-01`
    charges.push({ seq: i + 1, due_date: due, amount: v, status: 'pendente' })
  }
  return charges
}

/** Valida payload de criação de contrato. Retorna mensagem de erro ou null. */
function validateLeaseInput({ property_id, applicant_name, value, start_date, months }) {
  if (!property_id) return 'property_id é obrigatório.'
  if (!applicant_name || String(applicant_name).trim().length < 3) return 'Informe o nome do locatário (mín. 3 caracteres).'
  if (!Number.isInteger(Number(value)) || Number(value) <= 0) return 'Valor do aluguel precisa ser inteiro positivo (reais).'
  if (!DATE_RE.test(String(start_date || ''))) return 'start_date precisa estar no formato AAAA-MM-DD.'
  if (months !== undefined && (!Number.isInteger(Number(months)) || Number(months) < 1 || Number(months) > 60)) {
    return 'months precisa ser inteiro entre 1 e 60.'
  }
  return null
}

function registerRentalsRoutes({ app, pool, authenticateToken, authorize }) {
  async function ensureTables() {
    await pool.query(`
      CREATE TABLE IF NOT EXISTS leases (
        id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
        tenant_id UUID NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
        property_id UUID NOT NULL REFERENCES properties(id) ON DELETE CASCADE,
        lead_id UUID REFERENCES leads(id) ON DELETE SET NULL,
        applicant_name VARCHAR(200) NOT NULL,
        value INTEGER NOT NULL,
        start_date DATE NOT NULL,
        end_date DATE,
        months INTEGER,
        status VARCHAR(20) NOT NULL DEFAULT 'rascunho',
        created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
      )
    `)
    await pool.query(`CREATE INDEX IF NOT EXISTS idx_leases_tenant ON leases(tenant_id, status)`)
    await pool.query(`
      CREATE TABLE IF NOT EXISTS charges (
        id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
        tenant_id UUID NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
        lease_id UUID NOT NULL REFERENCES leases(id) ON DELETE CASCADE,
        seq INTEGER NOT NULL,
        due_date DATE NOT NULL,
        amount INTEGER NOT NULL,
        status VARCHAR(20) NOT NULL DEFAULT 'pendente',
        created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        UNIQUE (lease_id, seq)
      )
    `)
    await pool.query(`
      CREATE TABLE IF NOT EXISTS payments (
        id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
        tenant_id UUID NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
        charge_id UUID NOT NULL REFERENCES charges(id) ON DELETE CASCADE,
        amount INTEGER NOT NULL,
        method VARCHAR(40) NOT NULL DEFAULT 'pix',
        paid_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        created_by UUID REFERENCES users(id) ON DELETE SET NULL
      )
    `)
    await pool.query(`
      CREATE TABLE IF NOT EXISTS maintenance_tickets (
        id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
        tenant_id UUID NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
        property_id UUID NOT NULL REFERENCES properties(id) ON DELETE CASCADE,
        lease_id UUID REFERENCES leases(id) ON DELETE SET NULL,
        description TEXT NOT NULL,
        priority VARCHAR(10) NOT NULL DEFAULT 'normal',
        status VARCHAR(20) NOT NULL DEFAULT 'aberto',
        opened_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        resolved_at TIMESTAMPTZ,
        created_by UUID REFERENCES users(id) ON DELETE SET NULL
      )
    `)
    await pool.query(`
      CREATE TABLE IF NOT EXISTS inspections (
        id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
        tenant_id UUID NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
        property_id UUID NOT NULL REFERENCES properties(id) ON DELETE CASCADE,
        lease_id UUID REFERENCES leases(id) ON DELETE SET NULL,
        kind VARCHAR(30) NOT NULL DEFAULT 'entrada',
        scheduled_at TIMESTAMPTZ,
        done_at TIMESTAMPTZ,
        result TEXT NOT NULL DEFAULT '',
        status VARCHAR(20) NOT NULL DEFAULT 'agendada',
        created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
      )
    `)
    await pool.query(`
      CREATE TABLE IF NOT EXISTS renewals (
        id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
        tenant_id UUID NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
        lease_id UUID NOT NULL REFERENCES leases(id) ON DELETE CASCADE,
        proposed_value INTEGER NOT NULL,
        proposed_months INTEGER,
        decision VARCHAR(20) NOT NULL DEFAULT 'proposta',
        decided_at TIMESTAMPTZ,
        created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
      )
    `)
  }

  // rotas
  app.post('/leases', authenticateToken, authorize('lease:write'), async (req, res) => {
    const { property_id, lead_id, applicant_name, applicant_phone, value, start_date, months = 12, create_charges = true } = req.body || {}
    const err = validateLeaseInput({ property_id, applicant_name, value, start_date, months })
    if (err) return res.status(400).json({ error: err })
    try {
      const p = await pool.query(`SELECT id FROM properties WHERE id = $1 AND tenant_id = $2`, [property_id, req.user.tenant_id])
      if (p.rows.length === 0) return res.status(404).json({ error: 'Imóvel não encontrado neste tenant.' })
      const lease = (await pool.query(
        `INSERT INTO leases (tenant_id, property_id, lead_id, applicant_name, applicant_phone, value, start_date, months, status) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,'rascunho') RETURNING *`,
        [req.user.tenant_id, property_id, lead_id || null, String(applicant_name).trim(), applicant_phone ? String(applicant_phone).replace(/\D/g, '').slice(0, 20) : null, Number(value), start_date, Number(months)]
      )).rows[0]
      if (create_charges) {
        const charges = buildMonthlyCharges(start_date, Number(value), Number(months))
        for (const c of charges) {
          await pool.query(`INSERT INTO charges (tenant_id, lease_id, seq, due_date, amount) VALUES ($1,$2,$3,$4,$5)`, [req.user.tenant_id, lease.id, c.seq, c.due_date, c.amount])
        }
      }
      res.status(201).json(lease)
    } catch (e) { res.status(500).json({ error: e.message }) }
  })

  app.get('/leases', authenticateToken, authorize('lease:read'), async (req, res) => {
    try {
      const { rows } = await pool.query(`
        SELECT l.*, p.ref AS property_ref,
          (SELECT count(*)::int FROM charges c WHERE c.lease_id = l.id AND c.status = 'pendente') AS pending_charges,
          (SELECT COALESCE(sum(amount),0)::int FROM charges c WHERE c.lease_id = l.id AND c.status = 'paga') AS paid_total
        FROM leases l JOIN properties p ON p.id = l.property_id
        WHERE l.tenant_id = $1 ORDER BY l.created_at DESC`, [req.user.tenant_id])
      res.json(rows)
    } catch (e) { res.status(500).json({ error: e.message }) }
  })

  app.post('/leases/:id/activate', authenticateToken, authorize('lease:write'), async (req, res) => {
    try {
      const { rows } = await pool.query(
        `UPDATE leases SET status = 'ativa', updated_at = NOW() WHERE id = $1 AND tenant_id = $2 AND status = 'rascunho' RETURNING *`,
        [req.params.id, req.user.tenant_id])
      if (rows.length === 0) return res.status(409).json({ error: 'Contrato não encontrado ou não está em rascunho.' })
      // marca imóvel como reservado durante vigência
      await pool.query(`UPDATE properties SET status = 'reservado', updated_at = NOW() WHERE id = $1 AND tenant_id = $2`, [rows[0].property_id, req.user.tenant_id])
      res.json(rows[0])
    } catch (e) { res.status(500).json({ error: e.message }) }
  })

  app.post('/leases/:id/terminate', authenticateToken, authorize('lease:write'), async (req, res) => {
    const { end_date } = req.body || {}
    if (!DATE_RE.test(String(end_date || ''))) return res.status(400).json({ error: 'Informe end_date no formato AAAA-MM-DD.' })
    try {
      const { rows } = await pool.query(
        `UPDATE leases SET status = 'encerrada', end_date = $3, updated_at = NOW() WHERE id = $1 AND tenant_id = $2 AND status = 'ativa' RETURNING *`,
        [req.params.id, req.user.tenant_id, end_date])
      if (rows.length === 0) return res.status(409).json({ error: 'Contrato não encontrado ou não está ativo.' })
      await pool.query(`UPDATE properties SET status = 'disponivel', updated_at = NOW() WHERE id = $1 AND tenant_id = $2 AND status = 'reservado'`, [rows[0].property_id, req.user.tenant_id])
      res.json(rows[0])
    } catch (e) { res.status(500).json({ error: e.message }) }
  })

  app.post('/charges/:id/pay', authenticateToken, authorize('lease:write'), async (req, res) => {
    const { method = 'pix' } = req.body || {}
    try {
      const c = await pool.query(`SELECT * FROM charges WHERE id = $1 AND tenant_id = $2 AND status = 'pendente'`, [req.params.id, req.user.tenant_id])
      if (c.rows.length === 0) return res.status(409).json({ error: 'Cobrança não encontrada ou já paga.' })
      const pay = (await pool.query(
        `INSERT INTO payments (tenant_id, charge_id, amount, method, created_by) VALUES ($1,$2,$3,$4,$5) RETURNING *`,
        [req.user.tenant_id, req.params.id, c.rows[0].amount, String(method).slice(0, 40), req.user.sub || null])).rows[0]
      const upd = await pool.query(`UPDATE charges SET status = 'paga' WHERE id = $1 RETURNING id, seq, due_date, amount, status`, [req.params.id])
      res.json({ charge: upd.rows[0], payment: pay })
    } catch (e) { res.status(500).json({ error: e.message }) }
  })

  app.get('/maintenance', authenticateToken, authorize('maintenance:read'), async (req, res) => {
    try {
      const { rows } = await pool.query(`
        SELECT t.*, p.ref AS property_ref FROM maintenance_tickets t
        JOIN properties p ON p.id = t.property_id
        WHERE t.tenant_id = $1 ORDER BY (t.status = 'aberto') DESC, t.opened_at DESC`, [req.user.tenant_id])
      res.json(rows)
    } catch (e) { res.status(500).json({ error: e.message }) }
  })

  app.post('/maintenance', authenticateToken, authorize('maintenance:write'), async (req, res) => {
    const { property_id, lease_id, description, priority = 'normal' } = req.body || {}
    if (!property_id || !description || String(description).trim().length < 5) {
      return res.status(400).json({ error: 'Informe property_id e description (mín. 5 caracteres).' })
    }
    if (!['baixa', 'normal', 'alta'].includes(priority)) return res.status(400).json({ error: 'priority precisa ser baixa, normal ou alta.' })
    try {
      const own = await pool.query(`SELECT id FROM properties WHERE id = $1 AND tenant_id = $2`, [property_id, req.user.tenant_id])
      if (own.rows.length === 0) return res.status(404).json({ error: 'Imóvel não encontrado neste tenant.' })
      const { rows } = await pool.query(
        `INSERT INTO maintenance_tickets (tenant_id, property_id, lease_id, description, priority, created_by) VALUES ($1,$2,$3,$4,$5,$6) RETURNING *`,
        [req.user.tenant_id, property_id, lease_id || null, String(description).trim(), priority, req.user.sub || null])
      res.status(201).json(rows[0])
    } catch (e) { res.status(500).json({ error: e.message }) }
  })

  app.post('/maintenance/:id/resolve', authenticateToken, authorize('maintenance:write'), async (req, res) => {
    try {
      const { rows } = await pool.query(
        `UPDATE maintenance_tickets SET status = 'resolvido', resolved_at = NOW() WHERE id = $1 AND tenant_id = $2 AND status = 'aberto' RETURNING *`,
        [req.params.id, req.user.tenant_id])
      if (rows.length === 0) return res.status(409).json({ error: 'Chamado não encontrado ou já resolvido.' })
      res.json(rows[0])
    } catch (e) { res.status(500).json({ error: e.message }) }
  })

  app.get('/inspections', authenticateToken, authorize('inspection:read'), async (req, res) => {
    try {
      const { rows } = await pool.query(`SELECT * FROM inspections WHERE tenant_id = $1 ORDER BY scheduled_at DESC NULLS LAST`, [req.user.tenant_id])
      res.json(rows)
    } catch (e) { res.status(500).json({ error: e.message }) }
  })

  app.post('/inspections', authenticateToken, authorize('inspection:write'), async (req, res) => {
    const { property_id, lease_id, kind = 'entrada', scheduled_at } = req.body || {}
    if (!property_id) return res.status(400).json({ error: 'property_id é obrigatório.' })
    if (!['entrada', 'saida', 'periodica'].includes(kind)) return res.status(400).json({ error: 'kind precisa ser entrada, saida ou periodica.' })
    try {
      const own = await pool.query(`SELECT id FROM properties WHERE id = $1 AND tenant_id = $2`, [property_id, req.user.tenant_id])
      if (own.rows.length === 0) return res.status(404).json({ error: 'Imóvel não encontrado neste tenant.' })
      const { rows } = await pool.query(
        `INSERT INTO inspections (tenant_id, property_id, lease_id, kind, scheduled_at) VALUES ($1,$2,$3,$4,$5) RETURNING *`,
        [req.user.tenant_id, property_id, lease_id || null, kind, scheduled_at || null])
      res.status(201).json(rows[0])
    } catch (e) { res.status(500).json({ error: e.message }) }
  })

  app.post('/leases/:id/renewals', authenticateToken, authorize('lease:write'), async (req, res) => {
    const { proposed_value, proposed_months = 12 } = req.body || {}
    if (!Number.isInteger(Number(proposed_value)) || Number(proposed_value) <= 0) {
      return res.status(400).json({ error: 'proposed_value precisa ser inteiro positivo (reais).' })
    }
    try {
      const l = await pool.query(`SELECT id FROM leases WHERE id = $1 AND tenant_id = $2 AND status = 'ativa'`, [req.params.id, req.user.tenant_id])
      if (l.rows.length === 0) return res.status(409).json({ error: 'Contrato não encontrado ou não está ativo.' })
      const { rows } = await pool.query(
        `INSERT INTO renewals (tenant_id, lease_id, proposed_value, proposed_months) VALUES ($1,$2,$3,$4) RETURNING *`,
        [req.user.tenant_id, req.params.id, Number(proposed_value), Number(proposed_months)])
      res.status(201).json(rows[0])
    } catch (e) { res.status(500).json({ error: e.message }) }
  })

  app.post('/renewals/:id/decision', authenticateToken, authorize('lease:write'), async (req, res) => {
    const { decision } = req.body || {}
    if (!['aceita', 'recusada'].includes(decision)) return res.status(400).json({ error: 'decision precisa ser aceita ou recusada.' })
    try {
      const { rows } = await pool.query(
        `UPDATE renewals SET decision = $3, decided_at = NOW() WHERE id = $1 AND tenant_id = $2 AND decision = 'proposta' RETURNING *`,
        [req.params.id, req.user.tenant_id, decision])
      if (rows.length === 0) return res.status(409).json({ error: 'Renovação não encontrada ou já decidida.' })
      res.json(rows[0])
    } catch (e) { res.status(500).json({ error: e.message }) }
  })

  return { ensureTables }
}

module.exports = { registerRentalsRoutes, buildMonthlyCharges, validateLeaseInput, DATE_RE }
