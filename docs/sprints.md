# Sprints — specs e issues

## Sprint 0 — Fundação (atual)

- [x] Validar testes originais do piloto: 6/6 passando.
- [x] Criar contrato v1 proposto da smart-automation.
- [x] Criar adaptador dry-run com idempotência, timeout e auditoria.
- [x] Criar testes de contrato e segurança do adaptador.
- [x] Configurar lint e CI.
- [ ] Confirmar contrato oficial da API com o proprietário do serviço.

**Aceite:** `npm test`, `npm run lint` e `npm run secrets` passam; nenhuma chave real é usada.

## Sprint 1 — Produção segura

- [ ] Migrar domínio para PostgreSQL.
- [ ] Implementar autenticação, sessão e RBAC.
- [ ] Adicionar `tenant_id` em entidades e queries.
- [ ] Separar web service e worker.
- [ ] Configurar rate limit, CSP, HSTS e headers.
- [ ] Configurar backup criptografado e restauração automática.
- [ ] Health/readiness checks e graceful shutdown.

**Aceite:** dois tenants não conseguem ler ou editar dados um do outro; restauração reproduz uma operação em ambiente vazio.

## Sprint 2 — CRM e busca

- [ ] Timeline única de lead, WhatsApp, formulário, visita e proposta.
- [ ] SLA, tarefas, escalonamento e próxima ação.
- [ ] Roteamento por região, objetivo, horário e carga.
- [ ] Busca textual, filtros e geolocalização opcional.
- [ ] Busca salva, alertas e matching explicável.
- [ ] Deduplicação por contato/origem/idempotência.

**Aceite:** lead recebido gera uma próxima ação auditada e aparece no funil correto em menos de um minuto.

## Sprint 3 — Catálogo e conteúdo

- [ ] Versionar imóvel e mídia.
- [ ] Biblioteca de fotos com autorização e validade.
- [ ] Feed JSON/XML para parceiros autorizados.
- [ ] Landing pages com SEO/Open Graph.
- [ ] Gerar textos apenas a partir de fatos aprovados.
- [ ] UTMs, eventos `view_item`, `search` e `generate_lead`.

**Aceite:** qualquer anúncio publicado informa versão de dados, data de conferência e origem dos fatos.

## Sprint 4 — Social oficial

- [ ] Conectar contas profissionais via OAuth/token oficial.
- [ ] Publicar Instagram/Facebook usando API oficial.
- [ ] Fila de aprovação, agendamento, retry e cancelamento.
- [ ] Respeitar limites por conta e estado do container.
- [ ] Coletar permalink e métricas.
- [ ] Bloquear campanha quando unidade for vendida, reservada ou revogada.

**Aceite:** um imóvel desativado não gera nova publicação e uma falha de API não duplica post.

## Sprint 5 — Locação e escala

- [ ] Applicant, triagem objetiva e consentimento.
- [ ] Contrato, cobrança, manutenção e renovação.
- [ ] Integrações de pagamento sob provedor autorizado.
- [ ] Internacionalização e moedas.
- [ ] Marketplace de adaptadores.
- [ ] Retenção e solicitações de titular.

**Aceite:** ciclo aluguel → contrato → cobrança → manutenção → renovação auditável.
