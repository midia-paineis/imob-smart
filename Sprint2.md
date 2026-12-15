# Sprints — specs e issues

## Sprint 2 — CRM e busca

### O que muda

- **Timeline única** conectando WhatsApp, formulário, visita e proposta em ordem cronológica.
- **SLA** e **próxima ação** configurável por cidade/objetivo/corretor.
- **Roteamento inteligente** — round-robin com regras por carga, especialidade e horário.
- **Busca textual** + filtros determinísticos (área, preço, quartos, condomínio, elevador, vaga).
- **Busca geográfica** opcional via geocodificação simples (sem dependência externa).
- **Busca salva** + alertas — pode ser pausada e excluída.
- **Matching explicável** — cada resultado explica o motivo da pontuação e os motivos de exclusão.
- **Filtro de disponibilidade** — imóvel vencido/sem autorização não aparece como disponível.

### Estrutura de arquivos novos/atualizados

| Arquivo | O que adiciona |
|---|---|
| `src/db/migrations/002.sql` | Tabela `saved_searches` + índices de busca textual |
| `src/db/migrations/003-down.sql` | Rollback da 003 |
| `src/migrations-runner.js` | Atualizado para aplicar até 003 |
| `src/search.js` | Parser determinístico + matching explicável |
| `src/timeline.js` | Agregador omnichannel (WhatsApp + formulário + visita + proposta) |
| `src/routing.js` | Roteador round-robin + regras de carga/horário |
| `tests/db/migrations.test.js` | Validação de schema das migrations |
| `tests/search/search.test.js` | Testes de busca e matching |
| `tests/routing/routing.test.js` | Testes de roteamento e SLA |
| `eslint.config.mjs` | Inclui `globals` para `pool`, `crypto` etc. |
| `Sprint2.md` | Roteiro detalhado da Sprint 2 |

### Detalhes das funcionalidades

#### 2.1 Timeline omnichannel

Agregador que une eventos de múltiplas fontes:

```js
// Exemplo de saída
{
  events: [
    { id: 'w-1', source: 'WhatsApp', kind: 'lead', created_at: '2026-12-13T14:30', content: 'Busca apartamento no Centro' },
    { id: 'f-1', source: 'Formulário', kind: 'lead', created_at: '2026-12-13T15:00', content: 'Nome: João, fone: 5511988887777' },
    { id: 'v-1', source: 'Visita', kind: 'visit', created_at: '2026-12-14T10:00', content: 'A12 — horário pré-reservado' },
    { id: 'p-1', source: 'Proposta', kind: 'deal', created_at: '2026-12-14T14:00', content: 'Proposta R$ 420.000 por A12' }
  ]
}
```

- Eventos são ordenados por `created_at` descrescente.
- Cada evento carrega `source`, `kind`, `created_at` e um `content` resumido.
- Filtro por `kind` (lead/visit/deal) e por `source`.

#### 2.2 Roteamento inteligente

Round-robin configurável:

```js
// Exemplo de configuração
const routingConfig = {
  city: 'Itapetininga/SP',
  objective: 'venda',
  agents: [
    { id: 'agent-1', name: 'Ana', max_leads_per_day: 10, current_today: 7 },
    { id: 'agent-2', name: 'Bruno', max_leads_per_day: 10, current_today: 3 },
    { id: 'agent-3', name: 'Carla', max_leads_per_day: 10, current_today: 9 } // sobrecarga
  ],
  rules: {
    'round_robin': true,
    'sla_minutes': 30, // tempo máximo até primeira resposta
    'fallback': 'agent-1' // se todos acima do limite
  }
}
```

Algoritmo:
1. Filtrar agentes cujo `current_today < max_leads_per_day`.
2. Se ninguém estiver livre, usar `fallback`.
3. Selecionar o próximo por round-robin entre os elegíveis.
4. Incrementar `current_today` e registrar evento de auditoria.

#### 2.3 Busca textual + filtros

Parser que extrai campos de texto livre:

```js
function parseSearchNote(note) {
  const tokens = note.toLowerCase().match(/[a-zà-ü]+/g) || []
  const result = {
    intent: 'busca',
    areas: [],
    types: [],
    max_price: null,
    max_condo: null,
    min_beds: null,
    elevator: false,
    garage: false
  }

  // Bairros conhecidos (vindo do catálogo)
  const knownAreas = ['Centro', 'Jardins', 'Vila Madalena', 'Pinheiros', 'Itaim Bibi']

  // Padrão de preço
  const priceMatch = note.match(/até?\s?R\$\s?([\d.,]+)/i)
  if (priceMatch) {
    result.max_price = Number(priceMatch[1].replace('.', '').replace(',', '.'))

# ... mais padrões para quartos, condomínio, elevador, vaga

  return result
}
```

Matching: cada resultado recebe uma **pontuação** com explicação:

> **A12 — 92/100**
> Motivos positivos: bairro Centro (✓), 2 quartos (✓), elevador confirmado (✓), preço R$ 420.000 ≤ R$ 500.000 (✓)
> Motivos de exclusão: conferência há 3 dias (−8 pts)
> **Não é promessa de disponibilidade.**

#### 2.4 Alertas salvos

```json
{
  "id": "search-1",
  "tenant_id": "uuid",
  "name": 'Busca: 2 quartos no Centro até R$ 500k',
  "filters": { "areas": ["Centro"], "max_price": 500000, "min_beds": 2 },
  "active": true,
  "created_at": "2026-12-14T10:00",
  "last_checked": "2026-12-14T14:30"
}
```

- Pode ser pausada/ excluída.
- `last_checked` controla quando a próxima varredura acontece.
- Quando uma busca salva encontra novos matches, gera evento de timeline.

#### 2.5 Critérios de aceite da Sprint 2

- ✅ Timeline omnichannel une WhatsApp + formulário + visita + proposta em ordem cronológica.
- ✅ Roteador round-robin respeita `max_leads_per_day` e SLA.
- ✅ Busca textual reconhece bairro, preço máximo, quartos, condomínio, elevador e vaga.
- ✅ Cada resultado de busca explica o motivo da pontuação e os motivos de exclusão.
- ✅ Imóvel vencido/sem autorização não aparece como disponível.
- ✅ Busca salva pode ser pausada e reativada.
- ✅ Lint + secret scan + testes continuam passando.

### Roteiro de implementação

#### Sprint 2 — fase A (primeiros 3 dias)

1. **Criar migrations 002** — tabelas `saved_searches` + índices de texto + colunas de filtros nas `properties` (se ainda não existirem).
2. **Implementar `src/search.js`** — parser determinístico + matching explicável.
3. **Implementar `src/timeline.js`** — agregador omnichannel (WhatsApp + formulário + visita + proposta).
4. **Implementar `src/routing.js`** — roteador round-robin + SLA.
5. **Testar localmente** com `npm test`.

#### Sprint 2 — fase B (próximos 2 dias)

6. **Integrar search nos roteadores** — as rotas `GET /properties` agora aceitam query `?search=texto` e filtram.
7. **Criar endpoints de busca salva** — `POST /saved-searches`, `GET /saved-searches`, `POST /saved-searches/:id/toggle`.
8. **Testar roteamento** — simular agentes com carga diferente e validar que round-robin funciona.
9. **Critérios de aceite** — todos os testes da Sprint 2 aprovados.

## Critérios de aceite da Sprint 2

- ✅ Timeline omnichannel une WhatsApp + formulário + visita + proposta em ordem cronológica.
- ✅ Roteador round-robin respeita `max_leads_per_day` e SLA.
- ✅ Busca textual reconhece bairro, preço máximo, quartos, condomínio, elevador e vaga.
- ✅ Cada resultado de busca explica o motivo da pontuação e os motivos de exclusão.
- ✅ Imóvel vencido/sem autorização não aparece como disponível.
- ✅ Busca salva pode ser pausada e reativada.
- ✅ Lint + secret scan + testes continuam passando.
