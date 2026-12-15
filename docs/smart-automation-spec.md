# Contrato `analisboa-smart-automation` — proposta v1

**Status:** proposta local, não confirmada pelo provedor. Não ativar em produção sem validar a especificação oficial.

## Objetivo

Isolar a automação externa atrás de um adaptador com dry-run, idempotência, timeout, auditoria e nenhuma chave no frontend.

## Configuração

```env
SMART_AUTOMATION_BASE_URL=https://api.autorizada.example/
SMART_AUTOMATION_API_KEY=<secret>
SMART_AUTOMATION_TIMEOUT_MS=15000
SMART_AUTOMATION_DRY_RUN=true
```

- `DRY_RUN` default `true`.
- Quando dry-run está ativo, credenciais preenchidas são recusadas para evitar chamada acidental.
- Chamadas reais exigem HTTPS, URL base e chave.
- A chave vai somente no header `Authorization: Bearer ...`; nunca na URL, corpo ou logs.

## Request

`POST {BASE_URL}/v1/call`

Headers:

```http
Content-Type: application/json
Authorization: Bearer <SMART_AUTOMATION_API_KEY>
Idempotency-Key: <chave-estável>
```

Body:

```json
{
  "v": 1,
  "op": "health | plan | run | review | settle | cancel",
  "idempotencyKey": "chave-estável",
  "payload": {}
}
```

## Response

```json
{
  "ok": true,
  "v": 1,
  "requestId": "uuid-do-provedor",
  "op": "run",
  "result": {},
  "error": null
}
```

Erro:

```json
{
  "ok": false,
  "v": 1,
  "requestId": "uuid",
  "op": "run",
  "result": null,
  "error": { "code": "string", "message": "mensagem acionável" }
}
```

## Operações propostas

- `health`: validar conectividade e versão do contrato.
- `plan`: montar plano sem executar.
- `run`: enfileirar automação autorizada.
- `review`: solicitar análise de uma oportunidade/conteúdo.
- `settle`: registrar custo/resultado confirmado.
- `cancel`: cancelar job ainda cancelável.

## Limites locais

- timeout: 15 segundos;
- payload máximo: 512 KiB;
- 60 chamadas/minuto por cliente;
- retry somente para erros transitórios e com backoff;
- nunca repetir `run` sem a mesma chave de idempotência;
- cada operação deve gerar evento de auditoria.

## Perguntas que o provedor precisa confirmar

1. URL oficial e versão vigente.
2. Esquema real de autenticação e rotação de chave.
3. Operações existentes e payloads.
4. Códigos HTTP e códigos de erro.
5. Garantia de idempotência e retenção da chave.
6. Rate limit e cobrança.
7. Retenção e localização dos dados.
8. Webhooks, assinatura e replay protection.
9. SLA, status page e suporte.
10. Ambiente sandbox e dados de teste.
