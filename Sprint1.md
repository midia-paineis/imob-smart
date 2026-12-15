# Sprint 1 — Produção segura

## O que muda

- Migração **001**: tabela `tenants` com `UUID`, slug, nome e plano (free/pro). Isola todos os dados por `tenant_id` nas tabelas principais.
- **Autenticação JWT** via header `Authorization: Bearer <token>` com payload `tenant_id` (segredo via env `JWT_SECRET`).
- **RBAC** via roles `viewer < agent < manager < owner` com permissões granulares (ver `src/auth/index.js`).
- **Middleware** `authorize(permission)` em `src/middleware/auth.js`.
- **Health check** e readiness probe (GET `/health`, GET `/ready`).
- **Migrations versionadas** via `pg-migrate` ou CLI manual.
- **Lims**: lint + secret scan + testes ainda passam.

## Estrutura de arquivos modificados/novos

| Arquivo | O que faz |
|---|---|
| `src/db/migrations/001.sql` | Cria tabela `tenants` (e `001-down.sql` a reverse) |
| `src/db/migrations/002.sql` | Cria tabelas de núcleo: `users`, `properties`, `leads`, `campaigns` com `tenant_id` FK |
| `src/db/migrations/002-down.sql` | Rollback das tabelas de núcleo |
| `src/db/migrations/003.sql` | Cria tabela `sessions` (tokens ativos, validade, fingerprint) |
| `src/migrations-runner.js` | Script simples: `node src/migrations-runner.js up|down` |
| `src/server.js` | Servidor Express (ou Fastify/Hono) com DB, auth, RBAC, health checks |
| `config/env.js` | Lê `DATABASE_URL`, `JWT_SECRET`, `NODE_ENV`; valida em início |
| `tests/db/connection.test.js` | Teste de conexão PG, rollback e health check |
| `tests/auth/auth.test.js` | Testes de hashPassword/verifyPassword e createToken/verifyToken |
| `tests/middleware/auth.middleware.test.js` | Testes de autorização de roles e permissões |

## Roteiro de implementação

### Sprint 1 — fase A (primeiros 2 dias)

1. **Rodar migração**: `npm run migrate up` → cria `tenants`, depois `users`, `properties`, `leads`, `campaigns` (todas com `tenant_id`, `created_at`, `updated_at`, `updated_by`).
2. **Usuário admin bootstrap** via fluxo manual ou seed script:
   - Inserir linha `tenants` com slug `piloto`, plano `free`.
   - Criar usuário via `bcrypt`/`scrypt` do password + salt.
   - Gerar JWT `admin-token` com `tenant_id`.
3. **Validar health checks**:
   - `GET /health` → `{"status":"ok","db":"connected"}`.
   - `GET /ready` → verifica migrations e DB.
4. **Lint + secret scan + testes**: `npm run lint` e `npm test` devem continuar passando.

### Sprint 1 — fase B (próximos 2 dias)

5. **Autenticação JWT** nos rotas principais:
   - `POST /auth/login` → validar credenciais, emitir token.
   - `GET /auth/me` → retorna `role`, `tenant_id` a partir do payload.
6. **RBAC** nas rotas CRUD principais:
   - Verificar `hasPermission(role, permission)` antes de `INSERT`/`UPDATE`/`DELETE`.
   - Endpoints protegidos por `authorize('property:read')`, `authorize('lead:assign')`, etc.
7. **Migrações idempotentes**: scripts confirmam que rodar `up` duas vezes não falha nem duplica dados.

## Critérios de aceite da Sprint 1

- ✅ Dois tenants (mesmos scripts, bancos separados) conseguem rodar o código sem acesso cruzado.
- ✅ Um usuário `manager` de um tenant não consegue ler ou editar propriedades de outro tenant.
- ✅ Um usuário `viewer` pode apenas consultar (GET) imóveis e leads do próprio tenant.
- ✅ Health checks retornam JSON estruturado sem stack trace de erro interno.
- ✅ Login com credenciais válidas emite um JWT válido por 1h; token expirado ou assinado com chave errada é rejeitado.
- ✅ Lint passa (`npm run lint`) e secret scan passa (`npm run secrets`).
- ✅ Migrações 001 e 002 podem ser aplicadas e revertidas (`npm run migrate down`).

## Próximos passos (Sprint 2 — CRM e busca)

- Timeline omnichannel única.
- SLA, tarefas, escalonamento e roteamento por regras.
- Busca textual e filtros.
- Busca salva e alertas.
- Matching explicável.
- Deduplicação por contato/origem/idempotência.
