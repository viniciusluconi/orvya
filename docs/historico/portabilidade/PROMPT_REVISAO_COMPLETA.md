# Prompt — Revisão funcional completa do Orvya (Laravel/PHP)

> Cole o texto abaixo (a partir de "Você vai fazer…") numa sessão nova do Claude Code aberta em `/root/orvya-php`.
> A revisão é longa: peça para ela rodar por fases e entregar o relatório ao final de cada uma.

---

Você vai fazer uma **revisão funcional completa** do Orvya, um SaaS jurídico multiescritório reconstruído em Laravel 13 / PHP 8.4 a partir de uma API Node original. O objetivo é descobrir **o que não funciona, funciona errado ou quebra o contrato** — bugs, falhas de integração, módulos incompletos, erros de autorização, regressões em relação ao original. Não é uma revisão de estilo.

Responda e escreva o relatório em Português Brasil.

## 0. Regras de segurança (leia antes de qualquer comando)

- **Este servidor também roda a produção** (`app.orvya.net` e `orvya.net`, projeto Docker `orvya`). Você só pode tocar no projeto Docker `orvya-php` (pasta `/root/orvya-php`, demo em `https://demo.orvya.net`, nginx interno em `127.0.0.1:8088`). Nunca pare, reinicie, inspecione com escrita ou chame APIs dos containers `orvya-*` que não sejam `orvya-php-*`, nem a porta 7070 (ops-agent de produção).
- **Nenhuma chamada real a provedores externos**: Asaas, Efí, Google, conectores judiciais, SMTP real. Use os gateways simulados (`SimulatedAsaasGateway`, `SimulatedEfiGateway`), o Mailpit (`127.0.0.1:18025`) e mocks. Webhooks devem ser simulados com `curl` contra o demo ou por testes.
- **Revisão primeiro, correção depois.** Não altere código de produção do app durante as fases 1–6. Pode criar scripts de diagnóstico e testes novos em `/tmp` ou numa pasta `review/` na raiz; ao final, liste o que criou.
- Não há git. Antes de qualquer correção (fase 7, só se eu autorizar), faça backup: `tar --exclude=frontend/node_modules -czf /root/orvya-php-backup-$(date +%Y%m%d-%H%M).tgz -C /root orvya-php`.
- Contas fictícias (senha `Orvya-Dev-2026!`): `coordenador@silva.demo`, `autonomo@silva.demo`, `supervisionado@silva.demo`, `colaborador@silva.demo`, `coordenador@oliveira.demo` (segundo escritório), `cliente@silva.demo` / `cliente@oliveira.demo` (portal), `superadmin@orvya.demo`.

## 1. Contexto do sistema (verifique, não assuma)

Leia primeiro: `README.md`, `docs/historico/portabilidade/DOCUMENTO_MESTRE.md` (arquitetura, decisões e §14 critérios de equivalência), `docs/historico/portabilidade/MATRIZ_DE_COBERTURA.md`, `docs/historico/portabilidade/GUIA_DE_PORTABILIDADE.md` e `docs/modulos/*.md`.

Peças principais:

| Área | Onde |
| --- | --- |
| Rotas e controllers por módulo (37 módulos, ~753 rotas `/api/v1`) | `backend/app/Modules/*/routes.php`, `*Controller.php` |
| Autorização por atributos (`PublicRoute`, `NoTenant`, `PortalRoute`, `RequireOffice`, `RequirePlatform`, `RequirePlatformAreas`, `AllowReadOnly`, `SkipCsrf`, `DuringInstall`, `AnySession`, `AllowImpersonationWrite`). **Rota sem atributo exige sessão + escritório.** | `backend/app/Core/Http/Middleware/AuthGuard.php`, `Core/Http/RouteMeta.php`, `Core/Shared/Permissions.php` |
| Validação (porte do Zod) e contratos compartilhados | `backend/app/Core/Validation`, `backend/app/Core/Shared/Schemas/*` (PHP) ↔ `frontend/packages/shared/src/schemas/*` (TS) |
| Isolamento por escritório: RLS + `TenantScope`; conexões `pgsql` (RLS), `admin` (BYPASSRLS), `owner` | `Core/Database/PgConnection.php`, `Model.php`, `TenantScope.php`, `database/sql/rls.sql` |
| Sessão, CSRF double-submit, impersonação, rate limit | `Core/Services/SessionService.php`, `RateLimitService.php`, `Modules/Superadmin/Impersonation*` |
| Jobs: 64 crons do original, enfileirados pelo scheduler e executados no Horizon | `backend/routes/console.php`, `Core/Jobs/JobsService.php`, registros nos `*Module.php` |
| Webhooks | `POST /api/v1/webhooks/asaas`, `/webhooks/asaas/platform`, `/webhooks/asaas/tenant/{tenantId}`, `/webhooks/efi/tenant/{tenantId}/{token}` |
| Rotas públicas | assinatura (`/public/signatures/*`), iCal (`/ical/{token}.ics`), aquisição (`/public/acquisition*`), convite, signup, login por código/link, Google OIDC, install, health |
| SSE / conexões longas (pool PHP-FPM separado `app:9001`) | `events/stream`, logs e streams do Ops (`infra/nginx/default*.conf`, `infra/php/sse.conf`) |
| Serviços auxiliares | `services/engine` (Node: PDF, DOCX, OCR, conectores, terminal), `services/pades` (Java, selo PAdES), `services/court-browser` (Chromium), `services/ops-agent` |
| Frontend (React/Vite) que consome a API | `frontend/apps/web/src` (`lib/api.ts`, módulos em `modules/*`) |
| Inventário do sistema original (fonte de verdade do contrato) | `docs/historico/portabilidade/inventario/rotas.json`, `jobs.json`, `models.json`, `telas.json`, `estados.json` |

Como rodar (tudo em container; não há PHP/Node no host):

```bash
cd /root/orvya-php && bash scripts/orvya.sh status          # use bash, não sh
docker compose exec -T app php artisan orvya:cli ...        # comandos operacionais
docker compose exec -T -e DB_DATABASE=orvya_test app php artisan orvya:test-db   # prepara o banco de testes
docker compose exec -T app php artisan test                 # suíte do backend (~1137 testes, ~80 s)
docker compose exec -T app php artisan test tests/Feature/XTest.php
docker compose exec -T web-dev sh -c 'cd /repo/apps/web && npx vitest run <arquivos>'
docker run --rm --volumes-from orvya-php-web-dev-1 -w /repo/apps/web -e NODE_OPTIONS=--max-old-space-size=4096 node:22-bookworm-slim /repo/node_modules/.bin/tsc --noEmit -p .
```

Problemas de ambiente já conhecidos (não reporte como bug do app, só registre):
- O bucket de testes `orvya-test-files` precisa existir no MinIO: `docker compose exec -T -e S3_BUCKET=orvya-test-files app php artisan tinker --execute='app(App\Core\Services\StorageService::class)->ensureBucket();'`.
- `orvya:test-db` só recria o banco do zero a partir de 256 MB (`--max-size`) ou com `--recreate`; entre as recriações os dados se acumulam, e `GlobalSeederTest` só passa em banco virgem porque outros testes criam planos (isolamento de teste — pode registrar como dívida de teste).
- `phpstan` tem 12 erros pré-existentes e o projeto não passa no `pint --test`; só reporte o que for bug real.

## 2. Fase 1 — Mapa e linha de base

1. Gere a lista real de rotas com metadados de autorização (rode dentro do container `app` um script que percorra `app('router')->getRoutes()` e aplique `App\Core\Http\RouteMeta::of($route)`), salvando método, URI, atributos e ação.
2. Compare com `docs/historico/portabilidade/inventario/rotas.json` (original): rotas faltando, sobrando, método diferente, **autorização diferente** (pública × autenticada × plataforma × portal × permissão de escritório), código HTTP de sucesso diferente (`HttpCode`). Confira se `scripts/tools/coverage.mjs` diz a verdade.
3. Compare os 64 jobs (`docs/historico/portabilidade/inventario/jobs.json`) com os registrados (`JobsService::listCrons()` e os handlers): nome, cron, fuso, se o handler existe e se faz o que o original fazia.
4. Rode a suíte completa do backend e os testes do frontend; registre a linha de base (passam/falham/por quê).

## 3. Fase 2 — Contratos de API (backend ↔ frontend ↔ original)

Para **cada módulo** (`acquisition, activities, alerts, asaas, auth, billing, calculations, consultations, contacts, coupons, dashboards, documents, efi, financial, health, ical, install, kanban, matters, me, monitors, office, ops, plans, portal, publications, reports, search, search-api, signatures, subscription, superadmin, workflows, workspace`):

- **Entrada**: o schema PHP (`Core/Shared/Schemas/*`) aceita/rejeita o mesmo que o schema TS (`packages/shared/src/schemas/*`)? Campos obrigatórios, defaults, `trim`, `lowercase`, limites, enums, coerção de número/data, `nullable` × `optional`, campos desconhecidos.
- **Saída**: o formato de resposta bate com o que o frontend lê (tipos em `apps/web/src/modules/**`)? Nomes de campos (camelCase), datas em ISO UTC com milissegundos e `Z`, decimais como string (`"1234.56"`), BigInt como string, paginação (`items`/`nextCursor`/`total`, cursor opaco), formato de erro (`{error:{code,message,requestId,fields?}}`) e códigos (`VALIDATION_ERROR`, `NOT_FOUND`, `FORBIDDEN`, `CSRF_INVALID`…).
- **Chamadas do frontend sem rota**: extraia todos os caminhos usados em `api.get/post/patch/put/delete/response` no `frontend/apps/web/src` e cruze com as rotas do Laravel. Toda chamada sem rota correspondente é um bug (tela quebrada).
- **Rotas sem uso**: rotas que nem o frontend nem o original usam.
- Use o demo para provar divergências com `curl` (login: `GET /api/v1/auth/csrf`, depois envie o cookie `orvya_csrf` no header `X-CSRF-Token`).

## 4. Fase 3 — Autorização e isolamento (multiescritório)

Teste, com requisições reais contra o demo ou testes novos, usando as contas fictícias:
- **Entre escritórios**: um usuário do escritório Silva acessando IDs do Oliveira (processo, contato, documento, cobrança, atividade, assinatura, anexo, relatório, exportação, busca, iCal, SSE). Tem que dar 404 — sem vazar existência.
- **Perfis dentro do escritório**: coordenador × autônomo × supervisionado × colaborador; flags `canAccessFinancial` e `canAccessHonoraries`; visibilidade por responsável/equipe (`ActivityUtils::visibleActivityWhere`, `MatterAccess`).
- **Portal do cliente**: só os dados do próprio contato (`portalContactId`); documentos e movimentações com `shareWithClient`.
- **Plataforma**: rotas `superadmin/*` (`RequirePlatform` + áreas), papéis `SUPER_ADMIN`/`SUPPORT`/…, allowlist de IP, impersonação `READ_ONLY` × `READ_WRITE`, retorno da impersonação.
- **Escritório suspenso, cancelado ou com trial vencido**: modo somente leitura, bloqueio de não administradores, rotas com `AllowReadOnly`.
- **RLS de verdade**: procure consultas na conexão `admin` (BYPASSRLS) que usam dados vindos da requisição sem filtrar `tenantId`; `Model::admin()` em fluxo de usuário comum; `Ctx::runAsTenant` com tenant errado; jobs que esquecem o contexto.
- CSRF em toda mutação, exceto as `SkipCsrf` (webhooks, iCal); rate limits de login, código, convite, assinatura pública, install.

## 5. Fase 4 — Webhooks e integrações

Para cada webhook (Asaas plataforma, Asaas escritório, Efí escritório):
- Autenticação (token no header/URL comparado em tempo constante; allowlist de IP), resposta a token inválido, escritório inexistente/excluído.
- **Idempotência**: o mesmo evento duas vezes, eventos fora de ordem (`PAYMENT_CONFIRMED` depois de `PAYMENT_RECEIVED`, `PAYMENT_DELETED` depois de pago, `REFUNDED`, `RECEIVED_IN_CASH_UNDONE`, `OVERDUE` atrasado), concorrência (dois webhooks simultâneos do mesmo pagamento).
- **Efeito no domínio**: fatura (`Bill`), lançamento financeiro (`FinancialEntry`), honorários (`Honorary.receivedValue` com retenções), despesas reembolsadas, tarifa bancária, assinatura da plataforma (`Subscription`, `PlatformInvoice`, cupom, upgrade/downgrade pró-rata), notificações e e-mails (Mailpit).
- Persistência e reprocessamento (`WebhookEvent`), payload malformado, tamanho máximo (256 KB), `Content-Type` form × JSON.
- Gateways simulados × reais: o simulado se comporta como o real nos campos usados? (`SimulatedAsaasGateway` × `RealAsaasGateway`, idem Efí). Espelhamento de cobranças (`ProviderChargeMirrorService`), carnês, PIX, boleto, reenvio.
- Outras integrações: Google OIDC (state, nonce, PKCE, vínculo de conta), SMTP/fila de e-mail (`OutboundMessage`, reenvio, falha), MinIO/S3 (upload, quota, download, exclusão), engine (PDF/DOCX/OCR, timeouts), PAdES, conectores judiciais e monitoramento de processos/publicações.

## 6. Fase 5 — Fluxos de negócio ponta a ponta

Execute e verifique (API + banco + e-mail no Mailpit), apontando onde quebra:
1. Instalação (`DEV_DATA_PROFILE=empty` num ambiente descartável, se possível) e primeiro Super Admin.
2. Cadastro de escritório (signup com código), convite de membro, aceite com senha e com Google, login por senha, por código e por link, esqueci a senha, troca de senha, sessões e revogação, troca de escritório.
3. Processos/casos: criação, número CNJ, partes, movimentações (manuais e automáticas), publicações, monitoramento, prazos e audiências gerados, alertas.
4. Atividades: tarefas, prazos, eventos, recorrência, participantes, anexos (quota), kanban, workflows, iCal.
5. Contatos e atendimentos (consultations), portal do cliente.
6. Documentos e modelos, geração de PDF/DOCX, assinatura digital completa (envelope sequencial, código por e-mail, fotos de documento, recusa, selo PAdES, verificação pública).
7. Financeiro: honorários, despesas, faturamento com retenções (PCC/IRRF/Simples), contas, conciliação, fluxo de caixa, cobranças Asaas/Efí do escritório, régua de cobrança.
8. Assinatura da plataforma: planos, preços, addons, cupons, trial, upgrade/downgrade, faturas, cancelamento, suspensão por inadimplência, reativação.
9. Relatórios, dashboards, busca global, cálculos (índices econômicos).
10. Super Admin: escritórios, usuários, impersonação, auditoria, manutenção, troca de banco (`DatabaseControl`/`DatabaseRuntime`), Ops (servidores, Docker, alertas, HTTP checks, terminal) — **somente leitura** no Ops; não execute comandos no host.

## 7. Fase 6 — Robustez e erros silenciosos

- `catch (Throwable)` que engole erro e devolve sucesso; operações que retornam 200 sem efeito.
- Transações: efeito colateral externo (e-mail, S3, provedor) dentro de transação que pode dar rollback; `ResponseCookies`/cookie publicado antes do commit; locks em ordem diferente (risco de deadlock); `FOR UPDATE` ausente em contadores e saldos.
- Concorrência: duplo clique/retry em criação, aceite de convite, uso de cupom, emissão de fatura, assinatura de documento, consumo de quota.
- Datas e fusos: `America/Sao_Paulo` × UTC, colunas `@db.Date`, vencimentos, dias úteis/feriados, horário de verão histórico.
- Dinheiro: float × centavos, arredondamento (`Money::round` é half-up), somas de parcelas, descontos de cupom.
- Jobs: falha de um handler derruba os outros? Retentativa, idempotência e `onOneServer`; jobs que dependem de contexto de escritório.
- SSE: conexão que não fecha, autorização revalidada durante o stream (`canStream`), consumo do pool `app:9001`.
- Limites e paginação: cursores inválidos, `limit` enorme, consultas N+1 em listagens grandes, exportações.
- Mensagens de erro em PT-BR corretas e sem vazar dados internos (stack, SQL, segredos); logs sem tokens (veja `orvya_safe` no nginx).

## 8. Fase 7 — Correções (só após minha aprovação)

Não corrija nada sem eu aprovar a lista. Quando eu aprovar: backup primeiro, uma correção por vez, teste que reproduz o bug **antes** da correção e passa **depois**, e rode a suíte do módulo afetado. Migrations novas vão em `backend/database/migrations` (Laravel); as SQL de `backend/database/sql/migrations` são histórico e não se editam.

## 9. Formato do relatório

Entregue em `docs/historico/portabilidade/REVISAO_FUNCIONAL.md` (e um resumo no chat), com:

1. **Resumo executivo**: quantos problemas por gravidade, os 10 mais graves, e o estado de cada módulo (`funciona`, `funciona com ressalvas`, `quebrado`, `não verificado`).
2. **Tabela por módulo**: rotas, cobertura de testes, problemas encontrados, o que não foi possível verificar e por quê.
3. **Cada problema** com:
   - ID (`REV-001`…), gravidade (**crítica**: perda/vazamento de dados, cobrança errada, acesso indevido; **alta**: fluxo principal quebrado; **média**: fluxo secundário ou caso de borda; **baixa**: inconsistência sem impacto direto);
   - módulo, `arquivo:linha`, rota/job/tela afetada;
   - o que acontece × o que deveria acontecer (citando o original no inventário, o schema compartilhado ou a regra de negócio);
   - **evidência reproduzível** (comando `curl`, teste ou passo a passo) — problema sem evidência vai para uma seção separada de "suspeitas a confirmar";
   - correção sugerida e risco da correção.
4. **Divergências de contrato** numa tabela própria (rota, campo, original/frontend × Laravel).
5. **Dívidas de teste**: módulos e fluxos sem teste, testes que dependem de ordem ou de ambiente.
6. **O que ficou de fora** e por quê.

Seja honesto sobre o que verificou de fato e o que apenas leu no código. Prefira um problema bem comprovado a três especulativos.
