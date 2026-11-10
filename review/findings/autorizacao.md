# Revisão: autorização e isolamento multiescritório (prefixo AUT)

Resumo: **0 críticas, 0 altas, 0 médias, 2 baixas** (uma delas é defeito herdado). Nenhum vazamento entre escritórios, entre perfis, entre portal e escritório ou via impersonação foi encontrado. Fiz mais de 200 requisições reais contra o demo e criei 7 testes PHPUnit novos (todos passam). O porte do guard, da matriz de permissões, das regras de visibilidade, do RLS e dos limites de tentativa é fiel ao original linha a linha.

## 1. Escopo coberto e o que não foi verificado

### Coberto

**Guard global** (`backend/app/Core/Http/Middleware/AuthGuard.php` × `/root/orvya/apps/api/src/core/auth.guard.ts`)
- A ordem das verificações é a mesma: instalação (503 `INSTALL_REQUIRED`), CSRF, rota pública (sessão opcional), sessão (401 e limpeza do cookie), `X-Orvya-Context` (409), portal × escritório (404), plataforma (sessão impersonada 404, papel `NONE` 404, outros 403, IP allowlist 403 `IP_NOT_ALLOWED` depois da permissão, áreas 403), impersonação READ_ONLY (403), escritório e vínculo, `TENANT_READ_ONLY`/`TENANT_BLOCKED`, `NO_TENANT`, ação de escritório (403).
- Códigos e mensagens são idênticos, e as exceções (`PublicRoute`, `NoTenant`, `PortalRoute`, `AnySession`, `AllowReadOnly`, `AllowImpersonationWrite`, `DuringInstall`, `SkipCsrf`) têm a mesma semântica.
- Diferenças estruturais sem impacto negativo: o original guarda vínculo e sessão em cache por 3 s, e o PHP relê a cada requisição, o que é mais estrito. A única divergência observável está em AUT-02.

**Matriz de permissões** (`Core/Shared/Permissions.php` × `packages/shared/src/permissions.ts`)
- `can`, `canCreateActivity`, `canEditActivity`, `canCompleteActivity`, `canDeleteActivity`, `canViewMatter`, `canEditRecord`, `canDeleteRecord`, `PLATFORM_ROLE_PERMISSIONS` (`SUPER_ADMIN`/`SUPPORT`), `hasPlatformPermission` e `hasPlatformArea` são equivalentes.

**Visibilidade**
- `Core/Support/MatterAccess.php` × `core/matter-access.ts`, e `Modules/Activities/ActivityUtils.php` × `activity-utils.ts` (`visibleMatterWhere`, `visibleConsultationWhere`, `visibleActivityWhere`, `visibleDocumentWhere`, `visibleEnvelopeDocumentsWhere`, `visibleBillingWhere`): equivalentes.

**Banco e RLS**
- `PgConnection` reaplica `app.tenant_id` antes de cada consulta quando o contexto muda e o zera em rollback, commit recusado ou reconexão. O PDO não é persistente e cada job roda em `Ctx::run` com contexto novo.
- O vazamento entre jobs no Horizon já é coberto por `tests/Feature/Review/RobustezReviewTest.php`, de outra área.
- `database/sql/rls.sql` só difere do original nas tabelas do módulo Assistente, que não existe no PHP.
- As 10 tabelas com `tenantId` sem RLS (`Session`, `Subscription`, `PlatformInvoice`, `WebhookEvent`, `OutboundMessage`, `CouponRedemption`, `ConversionOutbox`, `PublicCollectionUse`, `PublicLookupEvent`, `ReconciliationItem`) não têm nenhum GRANT para `orvya_app`.
- As policies `platform_admin_access` valem só para `orvya_admin`, e as restrições condicionais (`*_tenant_check`, `HearingSuggestionFeedback_alertId_tenant_fkey`) existem e estão validadas.
- O teste PHPUnit prova que o papel app isola os escritórios em SQL cru, sem filtro de aplicação, que sem contexto nada aparece e que o WITH CHECK recusa inserir com `tenantId` de outro escritório.

**FKs compostas por escritório**
- A consulta `review/autorizacao/fk_sem_tenant.sql` não achou nenhuma FK simples entre tabelas com `tenantId` sem a FK composta `(tenantId, col)` correspondente. Ou seja, o banco recusa vincular um registro de outro escritório mesmo que a validação do serviço falhe (ver AUT-01).

**`::admin()` em fluxos de usuário**
- Revisei os serviços de fluxo comum: Office, Members, Teams, Documents, Dashboards, Billing, Activities, Contacts, Consultations, Movements, Search/Suggest, Portal, Ical, Me, Monitors, Calculations e Financial.
- Todos os usos com dado da requisição filtram por `Ctx::tenantId()` ou validam antes pelo RLS. Exemplo: `MembersService::remove` só chama `MemberRemoval` depois de `findMember` pela conexão app.
- Todos correspondem a um `prisma.admin` no original.

**Entre escritórios (coordenador Silva × IDs reais do Oliveira)**
- Leitura: 41 rotas (processo e sub-recursos, contato, documento e download, modelo, honorário, despesa e anexo, conta, atividade e checklists/comentários/histórico, workflow, kanban, equipe, atendimento, foto de usuário). Todas respondem igual a um ID inexistente (404 com o mesmo corpo, ou lista vazia).
- Escrita: duas rodadas. A segunda usa corpos válidos com um único ID estrangeiro por vez, e as linhas de controle deram 201.
  - O ID estrangeiro foi testado no corpo em atividade (`matterId`, `responsibleId`, `taskListId`, `titleItemId`, `consultationId`, `parentActivityId`, `kanbanColumnId`, `participantIds`, `responsibleTeamId`), honorário, despesa (inclusive PUT), fatura (`honoraryIds`/`expenseIds`/`clientId`), documento-link (`matterId`/`contactId`/`consultationId`/`responsibleId`), from-template, render de modelo, atendimento, merge de contatos, attach, bulk (`CHANGE_CLIENT`/`CHANGE_RESPONSIBLE`/`CLOSE`), equipe e portal-client.
  - O ID estrangeiro também foi testado na URL: PATCH/DELETE/resend de membro, portal-client, equipe, kanban, lista de tarefas e `switch-tenant`.
  - Resultado: nenhum 2xx, e nenhuma linha estrangeira foi alterada (conferido no banco).

**Perfis no Silva**
- Testei colaborador, supervisionado e autônomo contra processos PRIVATE: detalhe, atividades e atendimento ligados, busca global, sugestão, exportação e impressão, listas, kanban, painel e documentos. O resultado bate com a regra.
- As flags `canAccessFinancial`/`canAccessHonoraries` (403 sem flag), `publications.access` (403 para colaborador), `admin.access` e edição/exclusão de atividade de outro usuário (403) também batem.

**Portal** (`cliente@silva.demo`)
- `/portal/matters` traz só os processos em que o contato é cliente.
- No detalhe, só aparecem as 4 movimentações `shareWithClient` (há 9 no total) e o documento compartilhado.
- O download responde 200 para o documento compartilhado e 404 para o não compartilhado e para o do Oliveira. Processo de outro cliente ou do Oliveira: 404.
- Fatura: só a do próprio contato (1 de 3).
- Sessão de portal em 14 rotas de escritório: 404. Sessão de escritório em rotas de portal: 404.

**Plataforma e impersonação**
- Com usuário comum, `/superadmin/*` e `impersonate` respondem 404.
- Com impersonação READ_ONLY do Oliveira, as escritas, inclusive em rotas `AllowReadOnly` e `NoTenant`, dão 403 `IMPERSONATION_READ_ONLY`.
- `/superadmin/*` com a sessão impersonada responde 404.
- O processo do Silva não é visível pela sessão impersonada.
- `/superadmin/impersonation/end` restaura a sessão do painel, e o código é idêntico ao de `impersonation.service.ts`.
- Não testei READ_WRITE em requisição real, para não gravar no Oliveira.

**Escritório somente leitura** (teste PHPUnit), para suspenso, cancelado e trial vencido:
- O admin lê, mas a escrita dá `TENANT_READ_ONLY`.
- `AllowReadOnly` e `NoTenant` continuam liberadas.
- O membro comum recebe `TENANT_BLOCKED` até na leitura, exceto nas rotas `NoTenant`.
- Trial em dia permite escrita.
- Vínculo INACTIVE, sessão apontando para escritório sem vínculo e sessão PORTAL com vínculo de escritório dão `NO_TENANT`, ou 404 nas rotas de escritório.

**CSRF**
- Sem cabeçalho, com token errado e no login sem cookie: 403 `CSRF_INVALID`. iCal (`SkipCsrf`, GET) não exige o token.

**Limites de tentativa**
- As chaves, limites e janelas são idênticos ao original: login (por IP, par e-mail+IP 5/15 min, e-mail 50/h), código de login (IP, e-mail, cooldown de 60 s, verificação), esqueci a senha, convite, signup, Google, assinatura pública (IP 1200/120, token 60, OTP 5/h + 60 s, verify), install (5/15 min) e aquisição.
- O `RateLimitService` é idêntico (script Lua, falha fechada com 503).
- Provado com requisições reais: a 6ª tentativa do mesmo par dá 429 `ACCOUNT_LOCKED`, e o 2º código de login em 60 s dá 429.
- Usei `X-Forwarded-For` com IP de documentação (o host é rede privada, portanto proxy confiável, como no original) para não esgotar o balde por IP dos outros revisores.

**iCal e SSE**
- iCal: o token resolve só o próprio usuário e aplica `visibleActivityWhere` por escritório, com o mesmo filtro de escritório somente leitura do original. Token inválido dá 404.
- SSE: o canal é `events:tenant:<t>:user:<u>`, com reautorização da sessão a cada mensagem e heartbeat. Sessão de portal em `events/stream` dá 404.

### Não verificado

- Assinaturas (envelopes) entre escritórios: o demo não tem envelopes no Oliveira. Só li o código (`visibleEnvelopeDocumentsWhere` equivalente; o token público resolve o escritório por `admin` e o resto roda com RLS, como no original).
- Impersonação READ_WRITE e `targetUserId` com requisição real: não gravei no Oliveira. O código foi comparado.
- Áreas da plataforma com usuário SUPPORT ou de área restrita: não criei operadores. O código é idêntico e já existe `SuperadminAccessTest.php`.
- IP allowlist do painel com lista preenchida: não alterei `security` no demo. `Network::ipAllowed` foi comparado com `network.ts` (restam diferenças só em CIDR IPv4 mapeado em IPv6, sem uso real).

## 2. Problemas

### AUT-01 — baixa (defeito herdado) — `sourceMovementId` estrangeiro não é validado fora de audiência e a resposta diz `IN_USE` ("não pode ser removido") ao criar

- Módulo: Atividades, `POST /activities` (e PUT). PHP `backend/app/Modules/Activities/ActivitiesService.php:382` (o campo é gravado sem conferência; só HEARING passa por `saveHearingSuggestion`, linha 408). Original `apps/api/src/modules/activities/activities.service.ts:308-314`, igual.
- **O que acontece:** uma TASK com `sourceMovementId` de uma movimentação do Oliveira chega ao banco. A FK composta diferida `Activity_sourceMovementId_tenant_fkey` barra no commit, e o `ExceptionRenderer.php:61` (como o P2003 de `exception.filter.ts:42`) responde `409 IN_USE` "Este registro está vinculado a outros dados e não pode ser removido.". Não há vazamento nem gravação, mas a mensagem é enganosa e a proteção depende só do banco.
- **O que deveria acontecer:** 422 no campo `sourceMovementId`, como acontece com os outros vínculos da atividade em `assertRefs`.
- **Evidência:**
  ```
  source review/lib.sh; use coordenador@silva.demo
  req POST /activities '{"type":"TASK","title":"REV-aut sourceMovement","titleItemId":"task_title_a887b16fc0a30602240c703da34227ca","responsibleId":"cmw9u1jri4hwd07pfpwkhhj0c","taskListId":"cmw9u1jtd4hxe07pf8uv13lf2","sourceMovementId":"cmw9u1vr04jpd07pfagcurs2a"}'
  → HTTP 409 {"error":{"code":"IN_USE","message":"Este registro está vinculado a outros dados e não pode ser removido."}}
  ```
- **Correção sugerida:** em `assertRefs`, validar `sourceMovementId` (existe no escritório e pertence ao `matterId`) para qualquer tipo, ou descartá-lo fora de HEARING. Risco baixo.

### AUT-02 — baixa — `X-Orvya-Context` vazio responde 409 no Laravel; no original é ignorado

- Módulo: guard global. PHP `AuthGuard.php:100` (`$expected !== null`) × original `auth.guard.ts:89` (`if (expected && ...)`, string vazia é falsa).
- **O que acontece:** uma requisição com `X-Orvya-Context:` vazio recebe `409 SESSION_CONTEXT_CHANGED`; no original segue normalmente. O frontend só envia o cabeçalho quando há identidade (`frontend/apps/web/src/lib/api.ts:71`), então a SPA atual não é afetada. Só clientes de terceiros, proxies que normalizam cabeçalhos ou integrações seriam.
- **Evidência:**
  ```
  req GET '/contacts?pageSize=1' "" -H 'X-Orvya-Context;'  → HTTP 409
  req GET '/contacts?pageSize=1'                            → HTTP 200
  ```
- **Correção sugerida:** `if ($expected !== null && $expected !== '' && ! $isAuthMe)`. Risco nulo, já que o cabeçalho só restringe e nunca concede.

## 3. Divergências de contrato

| rota | campo | original/frontend | Laravel |
|---|---|---|---|
| todas as autenticadas | cabeçalho `X-Orvya-Context` vazio | ignorado (200) | 409 `SESSION_CONTEXT_CHANGED` (AUT-02) |
| `GET /portal/matters/{id}` | `documents[].sizeBytes` quando 0 | `null` (`d.sizeBytes ? Number(...) : null`) | `0` (`PortalService.php`, `!== null`) — caso raro, arquivo vazio |

## 4. Suspeitas a confirmar

- **IP do cliente atrás de CDN ou outro proxy.** `TrustProxies` confia em todas as faixas privadas, igual ao `trust proxy 'loopback, linklocal, uniquelocal'` do original. Atrás de um proxy privado adicional que repasse `X-Forwarded-For` do cliente sem sobrescrevê-lo, o cliente consegue variar o IP visto pela aplicação, como demonstrei a partir do host (rede privada): os limites por par e-mail+IP passam a valer por IP inventado e sobra o teto de 50/h por e-mail. Atrás de CDN com IP público (Cloudflare, por exemplo), todos os clientes passam a compartilhar o IP da CDN. Isso é defeito herdado e de infraestrutura; depende da topologia da produção, que não verifiquei.
- **Canal do pub/sub no SSE.** O canal pode receber o `OPT_PREFIX` do phpredis de forma diferente na publicação e na assinatura. Se só um dos lados tiver o prefixo, o SSE não entrega eventos. Isso não é vazamento (o canal continua por escritório+usuário), mas pode ser falha funcional; fica para a área de alertas/tempo real.

## 5. Dívidas de teste observadas

- Não há teste sistemático de IDs estrangeiros no corpo por rota. A defesa real é a validação do serviço mais a FK composta, e quando só a FK pega, o erro é genérico (AUT-01). Vale um teste em tabela por rota com "ID de outro escritório → 422/404".
- O isolamento do papel `orvya_app` em SQL cru não tinha teste dedicado; agora está coberto em `AutorizacaoReviewTest::test_rls_do_papel_app_isola_escritorios_mesmo_sem_filtro`.
- O `X-Orvya-Context` vazio ou malformado não tem teste.

## 6. Arquivos criados

- `backend/tests/Feature/Review/AutorizacaoReviewTest.php` — 7 testes, 47 asserções, todos passando (`docker compose exec -T app php artisan test tests/Feature/Review/AutorizacaoReviewTest.php`).
- `review/autorizacao/routes_office.txt` — rotas não públicas e não de plataforma, com metadados.
- `review/autorizacao/cross_tenant_get.sh` / `.out` — leitura entre escritórios.
- `review/autorizacao/cross_tenant_write.sh` / `.out` — 1ª rodada de escrita (vários corpos param no schema; mantida como registro).
- `review/autorizacao/cross_tenant_write2.sh` / `.out` — 2ª rodada, com corpos válidos e controles.
- `review/autorizacao/intra_tenant.sh` / `.out` — perfis × processos PRIVATE.
- `review/autorizacao/perfis.sh` / `.out` — flags e ações por perfil.
- `review/autorizacao/portal.sh` / `.out` — portal do cliente.
- `review/autorizacao/impersonation.sh` / `.out` — impersonação READ_ONLY e acesso à plataforma.
- `review/autorizacao/csrf_rate.sh` / `.out` — CSRF e limites de tentativa.
- `review/autorizacao/fk_sem_tenant.sql` — FKs sem a contraparte composta por escritório (resultado vazio).
- Dados no demo (Silva):
  - controles: atividade `cmw9wz6x6p60f9eqyyp7e2lss` (o título foi sobrescrito pelo item de título, "Responder e-mail do perito"), honorário `181df85e-a72e-4fbb-8746-01a68b248f7d`, despesa `cmw9wz8q8iqlf9eqyzpfb02b5`, documento-link `cmw9wz9uidc219cqy1fyv2l80` ("REV-aut2 link");
  - uma impersonação READ_ONLY de 5 min no Oliveira, iniciada e encerrada, com auditoria `tenant.impersonate.start`;
  - um código de login para o e-mail inexistente `rev-aut-inexistente3@example.test`.
