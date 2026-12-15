# Imob Smart — Sprint 0

Base de engenharia para evoluir o piloto Chave-Certa-IA 4.0 (extraído em `../_extracted/Chave-Certa-IA-4/Chave-Certa`) para a plataforma Imob Smart. Veja a análise completa em `../ANALISE_MERCADO_EVOLUTION_IMOB_SMART.md`.

## O que há aqui

| Pasta/arquivo | Conteúdo |
|---|---|
| `src/smart-automation/` | Adaptador da API `analisboa-smart-automation` (contrato v1, dry-run por padrão) |
| `tests/` | Testes de contrato do adaptador |
| `docs/smart-automation-spec.md` | Especificação do contrato pendente de confirmação |
| `docs/sprints/` | Specs de cada sprint (0 a 5) |
| `.github/workflows/ci.yml` | CI: testes + lint + verificação de segredos |
| `eslint.config.mjs` | Lint (flat config, Node built-ins apenas) |

## Uso rápido

```bash
npm install        # instala eslint (devDependency)
npm test           # roda os testes de contrato (node:test)
npm run lint       # roda o ESLint
npm run secrets    # verifica que nenhum segredo foi commitado
```

## Princípios herdados do piloto

- Nenhum segredo em código, log ou URL.
- Toda chamada externa começa em `DRY_RUN=true`.
- Erros retornam mensagem acionável, nunca stack trace.
- Idempotência por chave de evento (`Idempotency-Key`).
- Auditoria de cada decisão automatizada.
- Painel/administração nunca público sem autenticação.
