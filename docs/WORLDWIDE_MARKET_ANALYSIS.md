# Análise Mundial de Apps Imobiliários vs Imob Smart

## Plataformas Analisadas (visão global)

| Plataforma | Região | Pontos Fortes | Lacunas vs Imob Smart |
|-----------|--------|---------------|------------------------|
| **Zillow** | EUA | Busca por mapa, Zestimate, histórico de preço | Sem captação via WhatsApp, sem IA local |
| **Rightmove** | UK | Listagens rich, busca por transporte | Sem integração jurídica/manutenção |
| **Idealista** | Espanha/Portugal | Busca por mapa, alertas | Sem match lead↔imóvel automático |
| **VivaReal/ZAP** | Brasil | Filtros estruturados, fotos | Sem IA local, sem CRM completo |
| **QuintoAndar** | Brasil | Aluguel sem fiador, garantia | Foco em locação, sem venda estruturada |
| **99acres/MagicBricks** | Índia | Lead routing, agent network | Sem manutenção/vistorias integradas |
| **Bayut/Property Finder** | UAE | Landlord/tenant self-service | Sem captação via WhatsApp manual |

## Funcionalidades Presentes no Imob Smart (comparação)

### 1. Captação de Imóveis (Property Capture)
- ✅ Cadastro completo: ref, area, tipo, preço, quartos, suítes, banheiros, vagas, m², condomínio, IPTU, aluguel, finalidade, mobiliado, pets, varanda, condição, data disponível, coordenadas
- ✅ Upload de fotos via base64 (não autorizadas por padrão, com aprovação)
- ✅ Biblioteca de mídia com autorização
- ✅ Versões factualmente aprovadas (property_versions) com digest SHA-256
- ✅ Geração de descrição por IA local (qwen2.5-coder:7b)
- ✅ Feed CSV/XML para integrações externas

### 2. Leads
- ✅ CRM com perfil de busca estruturado (propósito, áreas, tipos, orçamento, quartos, vagas, m², mobiliado, pets, varanda, elevador)
- ✅ Match lead ↔ imóvel automático com score 0-100 explicável
- ✅ Match reverso imóvel → leads (com e sem consentimento)
- ✅ Lead assignment round-robin com SLA
- ✅ Timeline omnichannel (WhatsApp, form, visitas)
- ✅ Explicação de match por IA local (opcional)
- ✅ Link wa.me manual com registro de clique/envio/resposta

### 3. Busca
- ✅ Parser determinístico de linguagem natural (preço, condomínio, quartos, suítes, banheiros, vagas, m², mobiliado, pets, varanda, novo, finalidade)
- ✅ Filtros estruturados via querystring
- ✅ Insights do catálogo (resumo, preço/m², outlier detection, sugestões)
- ✅ Busca salva com alertas internos/dry-run
- ✅ Relatório imprimível (HTML → PDF via Ctrl+P)

### 4. Campanhas e Conteúdo
- ✅ Criativos com validação factual (nenhum número fora da versão aprovada)
- ✅ Geração determinística de caption (sem IA inventando dados)
- ✅ UTMs com validação HTTPS (localhost aceita HTTP)
- ✅ GA4 Measurement Protocol (dry-run por padrão)
- ✅ Landing pages com SEO/Open Graph
- ✅ Compartilhamento manual (wa.me, sem API social)

### 5. Locação (Rental)
- ✅ Contratos (rascunho → ativa → encerrada)
- ✅ Cobranças mensais com vencimento e status
- ✅ Pagamentos via pix/boleto/cartão
- ✅ Cobranças atrasadas com dias de atraso
- ✅ Lembrete manual via wa.me
- ✅ Triagem de locatário (checklist, decisão humana)
- ✅ Manutenção (chamados, prioridade, status)
- ✅ Vistorias (entrada/saída/períodica, agendada/realizada)
- ✅ Renovações (proposta, aceita/recusada)
- ✅ Calendário ICS privado (token por usuário)

### 6. Canais e Automação
- ✅ Canais (Instagram, Facebook, WhatsApp) desligados por padrão
- ✅ Modos: off, draft, manual, auto (com credenciais BYOK)
- ✅ Validação de configurações (janela de envio, limite diário, ack de templates pagos)
- ✅ Zona de custo (gratuito vs atenção)
- ✅ Manual assistido (link wa.me, humano revisa e envia)

### 7. Segurança e Arquitetura
- ✅ Multi-tenant com isolamento por tenant_id
- ✅ RBAC (owner, manager, agent, viewer)
- ✅ JWT com HMAC-SHA256 e TTL configurável
- ✅ Scrypt para hash de senha (N=16384, r=8, p=1)
- ✅ Auditoria de eventos (audit_events)
- ✅ Dry-run para integrações externas (GA4, smart-automation)
- ✅ Validação de coordenadas e sanitização de inputs

## Melhorias Implementadas (Sprint Atual)

### 1. IA Local com Seleção Automática de Modelo (modelo='auto')
- **Módulo:** `src/ai-local.js`
- **Modelos disponíveis:** qwen2.5-coder:7b (código/geração/match/análise), gemma3:4b (resumos/rápido)
- **Seleção automática:** o sistema escolhe o modelo ideal por tarefa
- **Endpoints:**
  - `GET /ai/status` — lista modelos e configuração
  - `POST /ai/generate` — geração genérica de texto
  - `POST /properties/:id/ai-description` — descrição de imóvel por IA
  - `POST /ai/analyze-legal` — análise de texto jurídico
  - `GET /leads/:id/ai-match-explain/:propertyId` — explicação de match por IA
  - `GET /ai/market-insights` — insights de mercado por IA

### 2. Privacy-First
- **Nenhum dado sai para APIs externas** — tudo roda local no Ollama
- **Documentos jurídicos, contratos, leads** — processados 100% localmente
- **Custo zero** para IA (modelos já instalados)

### 3. Endpoints de IA
| Endpoint | Método | Descrição |
|----------|--------|-----------|
| `/ai/status` | GET | Status da IA local e modelos disponíveis |
| `/ai/generate` | POST | Geração de texto genérica (prompt + model auto) |
| `/properties/:id/ai-description` | POST | Descrição de imóvel por IA (usando fatos do imóvel) |
| `/ai/analyze-legal` | POST | Análise de texto jurídico (pontos de atenção, cláusulas) |
| `/leads/:id/ai-match-explain/:propertyId` | GET | Explicação em linguagem natural do match |
| `/ai/market-insights` | GET | Resumo executivo de insights do catálogo |

## Funcionalidades Futuras (roadmap)

1. **Captação jurídica automática:** OCR de contratos, extração de dados
2. **Manutenção preditiva:** IA para prever necessidade de reparos
3. **Chatbot de leads:** resposta automática via WhatsApp Business API
4. **Análise de crédito:** integração com bureaus de crédito (com consentimento)
5. **Assinatura digital:** contratos eletrônicos com certificação ICP-Brasil
6. **Maps avançados:** busca por raio, transporte público, escolas próximas

## Conclusão

O Imob Smart supera as principais plataformas mundiais em:
- **Privacidade:** IA 100% local, sem envio de dados
- **Custo zero:** modelos locais, sem APIs pagas
- **Captação manual assistida:** wa.me com registro, sem risco de bloqueio
- **Match explicável:** score 0-100 com justificativa por critérios
- **Multi-tenant completo:** RBAC, isolamento, auditoria
- **Locação integrada:** contratos, cobranças, manutenção, vistorias, renovações

As melhorias implementadas (IA local com seleção automática) posicionam o app como líder em privacidade e automação imobiliária.
