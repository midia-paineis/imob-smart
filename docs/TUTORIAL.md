# Tutorial do Imob Smart — guia simples passo a passo

Bem-vinda(o)! Este guia explica, em ordem, como usar o app no dia a dia.
Endereço do painel: **https://imob-smart-api.onrender.com/app**

---

## 1. Acessar o app

1. Abra **https://imob-smart-api.onrender.com/app** no navegador (celular ou computador).
2. Digite **e-mail** e **senha** e clique em **Entrar**.
3. Primeiro acesso? Digite e-mail/senha e clique em **Criar conta** — a primeira conta vira administradora (owner).
4. Para sair, clique em **Sair**.

**Instalar no celular (como aplicativo):** no Chrome do celular, abra o endereço acima, toque no menu (⋮) e escolha **"Adicionar à tela inicial"**. O painel abre em tela cheia, como um app.

> Dica: o servidor gratuito "adormece" após ~15 minutos sem uso. A primeira abertura pode demorar até 1 minuto. É normal.

---

## 2. Cadastrar um imóvel

1. No painel, na seção **Imóveis**, preencha:
   - **Ref**: código do imóvel (ex.: `A12`) — sem espaços.
   - **Bairro**: ex.: `Centro`.
   - **Preço**: número inteiro em reais (ex.: `420000`).
   - **Cidade**: ex.: `Itapetininga`.
2. Clique em **Cadastrar**.
3. O imóvel aparece na tabela com status **disponivel**.

---

## 3. Registrar um lead

1. Na seção **Leads**, preencha **Nome** e **Telefone** (com DDI: `5511999998888`).
2. Marque **Consentimento** somente se a pessoa autorizou o contato.
3. Clique em **Registrar**.

> Sem consentimento, o link de WhatsApp fica bloqueado. Isso é de propósito (LGPD).

### Distribuir leads para a equipe

Cada lead pode ser atribuído a um agente por rodízio (round-robin):

```text
POST /leads/ID-DO-LEAD/assign   (com token de manager/owner)
```

O sistema escolhe o próximo agente da fila, respeitando a carga de cada um, e registra quem recebeu e por qual regra.

---

## 4. Falar com o lead pelo WhatsApp (custo zero)

1. Na tabela de leads, clique em **Link WhatsApp** (só aparece com consentimento).
2. O WhatsApp abre com a mensagem pronta. **Revise** e envie.
3. Volte ao painel — o clique já fica registrado.
4. Quando o cliente responder, registre o retorno pelo endpoint:

```text
POST /manual-actions/ID-DA-AÇÃO/responded
```

O app **não envia nada sozinho** — quem envia é você, revisando antes. Por isso não há custo.

---

## 5. Buscar imóveis por texto

Na seção **Imóveis**, use o campo de busca:

```text
apartamento no Centro até 500 mil, 2 quartos, elevador
```

Clique em **Buscar**. O resultado mostra:

- **Pontuação 0–100** de aderência;
- **Por que bateu**: bairro, preço, quartos...
- **Por que perdeu pontos** (quando aplicável).

Formatos de preço aceitos: `R$ 500.000`, `500 mil`, `500k`, `1,5 milhão`.
Negações funcionam: `sem elevador`, `sem vaga`.

---

## 6. Salvar uma busca e receber novidades

```text
POST /saved-searches        { "name": "2q Centro 500k", "note": "apartamento no Centro até 500 mil, 2 quartos" }
POST /saved-searches/ID/run  → executa agora
POST /saved-searches/ID/toggle → pausar/reativar
DELETE /saved-searches/ID    → excluir
```

---

## 7. Preparar um anúncio (criativo)

Um anúncio só usa **fatos aprovados** — nada de "imperdível" ou número inventado.

1. **Crie a versão factual** (com token):

```text
POST /properties/ID/versions
{ "facts": { "beds": 2, "fee": 470, "elevator": "sim", "garage": "sim" },
  "conference_date": "2026-12-15", "approve": true }
```

2. **Cadastre a foto** (URL pública HTTPS):

```text
POST /properties/ID/media
{ "url": "https://exemplo.com/foto1.jpg" }
```

E autorize:

```text
POST /properties/ID/media/ID-DA-FOTO/authorize
```

Você também pode **enviar a foto do computador** (até 2 MB):

```text
POST /properties/ID/photos
{ "filename": "foto1.jpg", "mime": "image/jpeg", "dataBase64": "..." }
```

(Ela entra como não autorizada — use o endpoint de autorizar acima.)

3. **Gere o criativo** dentro de uma campanha:

```text
POST /campaigns            { "name": "Campanha Dezembro" }
POST /campaign-items/generate
{ "campaign_id": "...", "property_id": "..." }
```

4. **Aprove** (precisa de permissão de manager/owner):

```text
POST /campaign-items/ID/approve
```

5. **Compartilhe**: `GET /campaign-items/ID/manual-share` entrega a legenda pronta para copiar no Instagram/Facebook. Também dá para gerar o **link com UTM**:

```text
POST /campaign-items/ID/utm
{ "url": "https://seusite.com/a12", "source": "instagram", "medium": "organic", "campaign": "a12-centro" }
```

---

## 8. Publicar automaticamente (opcional, via API oficial)

O modo automático usa a **API oficial do Meta** com **suas próprias credenciais**. Por padrão está em **dry-run** (nada é publicado; o app mostra o que faria).

1. No painel, seção **Canais**, mude Instagram ou Facebook para `auto`
   (ou via API: `PATCH /channel-settings/instagram` com `{"mode":"auto"}`).
2. No painel do Render (Environment), cadastre:

```text
IG_USER_ID / IG_ACCESS_TOKEN        (conta profissional do Instagram)
FB_PAGE_ID / FB_ACCESS_TOKEN        (página do Facebook)
AUTO_PUBLISH_DRY_RUN=false          ← só quando quiser publicar de verdade
```

3. Publique:

```text
POST /publications
{ "campaign_item_id": "...", "channel": "instagram" }
```

Regras automáticas: criativo aprovado + imóvel disponível + foto autorizada + limite diário + janela de horário. Imóvel vendido → publicação nova é bloqueada.

**Custo:** a API de publicação é gratuita (limite de 100 posts/24h por conta). Cobrança só existe se você impulsionar como anúncio — isso é opcional e fica fora do app.

---

## 9. Canais e zona de custo

No painel, **Canais e uso** mostra:

- Cada canal e seu modo (`off`, `draft`, `manual`, `auto`);
- **Zona de custo do mês**: `gratuito` ou `atenção`;
- Contagem de ações manuais, automáticas e criativos aprovados.

Templates em massa do WhatsApp (pagos por mensagem) só funcionam com modo `auto` **e** reconhecimento de custo (`paidTemplatesAck: true`).

---

## 10. Locação completa

### Criar contrato (gera as 12 cobranças sozinho)

No painel, seção **Locação**: escolha o imóvel, informe **locatário**, **telefone do locatário** (via API), **valor** e **data inicial** → **Criar contrato**.

Via API:

```text
POST /leases
{ "property_id": "...", "applicant_name": "Marina Alves",
  "applicant_phone": "5511999998888", "value": 1800,
  "start_date": "2027-01-10", "months": 12 }
```

### Ciclo do contrato

```text
POST /leases/ID/activate    → ativa (imóvel vira "reservado")
POST /leases/ID/terminate   → encerra (imóvel volta a "disponivel")
```

### Cobrança e pagamento

```text
GET  /leases               → parcelas em aberto e total pago
POST /charges/ID/pay       → registra pagamento { "method": "pix" }
GET  /charges/overdue      → parcelas atrasadas, com dias de atraso
POST /charges/ID/remind    → link wa.me de cobrança educada para o locatário
```

### Triagem do locatário (objetiva, sem decisão automática)

```text
POST /leases/ID/screening
{ "checklist": { "renda_comprovada": true, "documentos_ok": true,
                 "fiador_ou_caucao": true, "referencias_ok": false },
  "consent": true }
```

O sistema guarda a triagem e **sempre deixa a decisão final para o humano** — sem análise de crédito automática.

### Manutenção, vistorias e renovação

```text
POST /maintenance                  { "property_id": "...", "description": "Vazamento na cozinha", "priority": "alta" }
POST /maintenance/ID/resolve
POST /inspections                  { "property_id": "...", "kind": "entrada", "scheduled_at": "2027-01-05T10:00" }
POST /leases/ID/renewals           { "proposed_value": 1950, "proposed_months": 12 }
POST /renewals/ID/decision         { "decision": "aceita" }
```

---

## 11. Agenda no Google Calendar

1. Gere o link privado da agenda:

```text
POST /me/calendar-token     → { "url": "https://.../calendar.ics?ct=SEU-CODIGO" }
```

2. No Google Calendar: **Outras agendas → "+" → Do URL** → cole o link.
3. Vistorias, início/fim de contrato e vencimentos aparecem na sua agenda e se atualizam sozinhos.

Para revogar o link, gere um novo token (o antigo deixa de funcionar).

---

## 12. Feeds para portais e parceiros

```text
GET /public/catalog.json?tenant=piloto   → catálogo completo (JSON)
GET /public/feed.csv?tenant=piloto       → planilha (Excel/Sheets)
GET /public/feed.xml?tenant=piloto       → XML para integrações
GET /public/properties/ID.html?tenant=piloto → página do imóvel (SEO + WhatsApp preview)
```

Todos só incluem imóveis **disponíveis** com **versão aprovada** e **foto autorizada**.

---

## 13. Várias imobiliárias (multi-tenant)

Um owner pode criar outra imobiliária com administrador próprio:

```text
POST /tenants
{ "slug": "filial2", "name": "Imobiliária Filial 2",
  "adminEmail": "dono@filial2.com", "adminPassword": "SenhaForte123" }
```

Os dados nunca se misturam entre tenants.

---

## 14. Solução de problemas

| Problema | Causa provável | O que fazer |
|---|---|---|
| Site demora ~1 min para abrir | Servidor gratuito adormeceu | Aguarde; a 2ª abertura é rápida |
| "Cannot GET /rota" | A rota não existe | Veja a lista em `/` |
| "Token ausente / inválido" | Login expirou (1h) | Entre de novo |
| "Link bloqueado: sem consentimento" | Lead sem autorização | Marque consentimento no cadastro |
| "Criativo reprovado na validação" | Número/termo sem fato | Corrija a versão factual |
| "Sem foto autorizada" | Foto pendente | Autorize em `/properties/ID/media/ID/authorize` |
| Login "Credenciais inválidas" | Usuário criado antes da correção (15/12) | Crie conta nova |
| Erro 403 em ação | Seu papel não tem permissão | Peça upgrade para manager/owner |

---

## 15. Boas práticas

- **Consentimento antes de contato** — sempre.
- **Conferência de dados** — mantenha `conference_date` recente; anúncio usa a versão aprovada.
- **Senhas fortes** — e troque a senha de teste do piloto.
- **Revise antes de enviar** — o WhatsApp manual existe exatamente para isso.
- **Fique de olho na zona de custo** — modo `auto` ativa a coluna "atenção".
- **Backup** — exporte dados importantes; o PostgreSQL gratuito do Render expira em ~30 dias (migrar para plano pago ou exportar antes).

---

*Última atualização: 15/12/2026 · Dúvidas técnicas: `docs/smart-automation-spec.md` e `docs/sprints.md` no repositório.*
