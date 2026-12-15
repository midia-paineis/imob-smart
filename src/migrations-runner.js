const pool = require('./src/db/Database').pool

;(async () => {
  const client = await pool.connect()
  try {
    await client.query('BEGIN')

    // idêntico ao initDB do server.js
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

    await client.query(`CREATE UNIQUE INDEX IF NOT EXISTS users_email_tenant_idx ON users(tenant_id, lower(email))`)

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

    await client.query(`CREATE INDEX IF NOT EXISTS idx_audit_tenant_created ON audit_events(tenant_id, created_at DESC)`)

    // seed tenant
    const t = await client.query(`SELECT id FROM tenants WHERE slug = 'piloto'`)
    if (t.rows.length === 0) {
      await client.query(`INSERT INTO tenants (slug, name, plan) VALUES ('piloto', 'Piloto Imob Smart', 'free')`)
      console.log('✓ Tenant "piloto" criado via migrations-runner')
    } else {
      console.log('✓ Tenant "piloto" já existe')
    }

    await client.query('COMMIT')
    console.log('✅ Migrações aplicadas com sucesso')
  } catch (err) {
    await client.query('ROLLBACK')
    console.error('❌ Erro ao aplicar migrações:', err.message)
    process.exit(1)
  } finally {
    client.release()
  }
})()
