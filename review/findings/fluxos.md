# Revisão FLX — Fluxos de negócio ponta a ponta

Revisor: fluxos. Ambiente: demo `http://127.0.0.1:8088/api/v1` + Mailpit `127.0.0.1:18025` + `sql` (só SELECT). Scripts em `review/fluxos/` (`env.sh` usa jars próprios em `review/fluxos/.jars` para não sobrescrever os jars compartilhados de `review/.jars`).

> Estado: os 7 fluxos foram executados (com as lacunas listadas em "Não verificado").
>
> Resumo: **0 crítica, 0 alta, 0 média, 1 baixa** (FLX-01). Os fluxos principais funcionaram no demo, e o comportamento observado bate com o original nos pontos comparados.

## 1. Escopo coberto e não verificado

### Fluxo 1 — Acesso (concluído)

| Passo | Resultado | Evidência |
|---|---|---|
| Signup de novo escritório com código | **não executado no demo** (`signup.enabled=false`; ligar a configuração global foi negado pela política de recursos compartilhados). Coberto pelo `tests/Feature/SignupTest.php` existente: 8 testes, 104 asserções, todos passam (código de 6 dígitos, reenvio, expiração/bloqueio após 5 erros, sessão e cookie na confirmação, e-mail existente/convidado). | `POST /auth/signup` → `403 SIGNUP_DISABLED`; `php artisan test tests/Feature/SignupTest.php` → `8 passed` |
| Convite de membro pelo coordenador Silva | ok. `POST /office/members` (perfil `AUTONOMOUS_LAWYER`) → 201, `status=INVITED`, `inviteExpiresAt` +7 dias; e-mail "Convite para o escritório Silva & Associados" no Mailpit com link `/invite/<token>` | Mailpit ID `5EbRWuMkxUUKjkoncY329Q` |
| Informações do convite | ok. `GET /auth/invite/{token}` → `{email,name,gender:null,tenantName,hasPassword:false,requiresGoogle:false,portal:false}` | — |
| Aceite com senha | ok. `POST /auth/accept-invite` → 200 `{"redirectTo":"/app/workspace"}` (igual ao original `activateInvite`), sessão aberta, `welcomeOabPending:true`; reuso do token → 422 `TOKEN_INVALID` | — |
| Login por senha | ok. 200 `{"redirectTo":"/app/workspace"}` | — |
| Login por código | ok. `POST /auth/login/code` → `{token,email,expiresAt(+10min),resendAt(+60s)}`; e-mail com código de 6 dígitos e link `#access=<token>.<secret>`; código errado → 422 `LOGIN_CODE_INVALID`; código certo → 200; depois o link do mesmo desafio → 422 (uso único) | — |
| Login por link | ok (após cooldown de 60s). `POST /auth/login/link/verify` com `remember:true` → 200, cookie `orvya_sid` persistente (~30 dias, `ABSOLUTE_REMEMBER_MS` do original) | — |
| Esqueci a senha → redefinição | ok. `forgot-password` → 204 e e-mail "Redefinição de senha" (link `/reset-password/<token>`, 1 h); `reset-password` → 204; reuso → 422 `TOKEN_INVALID`; as 3 sessões abertas do usuário passaram a 401 e `Session.revokedAt IS NULL` = 0; senha antiga → 401, nova → 200. Código PHP idêntico ao `resetPassword` do original (inclui rotação do token iCal) | — |
| Troca de senha | ok. `PUT /auth/password` → 204; a sessão atual continua 200 e a outra sessão do usuário passa a 401 | — |
| Listar sessões e revogar | ok. `GET /auth/sessions` lista `current`; `DELETE /auth/sessions/{id}` → 204 e a sessão revogada passa a 401; repetir → 404; id inexistente → 404 | — |
| Troca de escritório | **não executado**: nenhum usuário do demo tem mais de um vínculo (inclusive `superadmin@orvya.demo`, só Silva). Tentativa de convidar o usuário novo no Oliveira → `402 PLAN_LIMIT_REACHED` (5/5 usuários do plano Smart, contando ACTIVE+INVITED) | `sql` em `Membership` |
| Logout | ok. `POST /auth/logout` → 204, depois `/auth/me` → 401 | — |
| Google | apenas leitura de código (fora do escopo de execução) | — |

Observação de ambiente (não é bug do app): o limite `login:ip:` (10 logins/5 min por IP) é compartilhado por todos os revisores, pois todas as chamadas chegam do mesmo IP (`172.23.0.1`); logins falham com `429 RATE_LIMITED` em rajadas.

### Fluxo 2 — Processos (em andamento)

| Passo | Resultado | Evidência |
|---|---|---|
| Criação com CNJ válido | ok. `POST /matters` com `9912345-68.2024.8.26.0100` (dígito verificador calculado por `review/fluxos/cnj.py`), cliente e parte contrária criados na hora (`contactName`/`roleName`) → 201, `title` derivado das partes ("REV-Cliente Processo e Outro"), `cnjNumber` só dígitos, `cnjFormatted` correto | matter `cmw9wh1sg9wnz1mqy6n4cp925` |
| Criação com CNJ inválido | ok. → 422 `cnjNumber: "Número CNJ inválido"` | — |
| Movimentação manual | ok. `POST /matters/{id}/movements` → 201; `<script>` removido do HTML; `occurredAt` 14:30 local → 17:30Z; `lastMovementAt` do processo atualizado | — |
| Publicação (importação manual) | ok. `POST /publications/import` → 201 `{"imported":1}`; vinculada automaticamente ao processo pelo CNJ (`matterId` preenchido, status `RECEIVED`); alerta "1 nova publicação recebida" (mesmo texto do original) | pub `cmw9whu6xka949cqyq8dxho6a` |
| Sugestões da publicação | ok. `GET /publications/{id}/suggestions` → audiência em 20/11/2026 17:00Z extraída do texto ("20/11/2026 às 14h") | — |
| Tratar publicação gerando prazo e audiência | ok. `POST /publications/{id}/assign` com DEADLINE (27/11) e HEARING → status `ASSIGNED`, `treatedBy`, 2 atividades com `sourcePublicationId`; HEARING com `endAt` = início + 1 h | `sql` em `Activity` |
| Visão geral, encerrar e reabrir | ok. `GET /matters/{id}/overview` 200; `close`/`reopen` 200 | — |

### Fluxo 3 — Atividades (concluído)

| Passo | Resultado | Evidência |
|---|---|---|
| Tarefa | ok. Exige `titleItemId` de título cadastrado (igual ao original `resolveTitle`); com título criado em `POST /activity-title-items/TASK` → 201 | task `cmw9wq6hhes1o9eqycqxykl93` |
| Evento recorrente com participante, alerta e convidado externo | ok. WEEKLY até 10/12 → raiz + 4 ocorrências (12/11 a 10/12, 16:00Z), `alertAt` = início − 2 h em todas; participante recebeu alertas "Você foi envolvido em uma atividade". Ocorrências com id UUID: igual ao original (`randomUUID()`). Nenhum e-mail ao convidado externo — o original também não envia (o campo só é armazenado) | `sql` em `Activity`/`ActivityParticipant`/`Alert` |
| Anexos (upload, download, quota) | ok pelo frontend. `files[]` múltiplo → 201 com todos; download 200 com bytes idênticos e `Content-Disposition` correto; Oliveira → 404; remoção devolve a quota (`Tenant.storageUsedBytes` 6382 → 6098, −284 bytes). Ver FLX-01 para campo repetido sem `[]` | — |
| Concluir / reabrir | ok. `status` DONE ↔ OPEN | — |
| Kanban | ok. Mover para "Fazendo" mantém OPEN; para "Concluído" (`mapsToStatus=DONE`) → DONE com `completedAt`; de volta para "A Fazer" → OPEN e `completedAt` nulo; `summary` 200 | — |
| Workflow | ok. `apply-workflow` "Contestação — rito comum" sobre o prazo de 27/11 → 4 tarefas filhas em 12/11, 19/11, 25/11 e 27/11 (dias úteis, pulando o feriado de 20/11) | — |
| iCal | ok. `GET /ical/{token}.ics` → 200 `text/calendar`, CRLF, `X-WR-TIMEZONE:America/Sao_Paulo`, dobra de linhas correta; contém o evento recorrente (todas as ocorrências), o prazo (`DTSTART;VALUE=DATE`) e a audiência com "Processo/caso" e origem da publicação; tarefas ficam fora (filtro `EVENT/HEARING/DEADLINE`, como no original) | `review/fluxos/out_ical.ics` |

### Fluxo 4 — Contatos, atendimentos e Portal do Cliente (concluído)

| Passo | Resultado | Evidência |
|---|---|---|
| Contato | ok. `POST /contacts` → 201 | contato `cmw9wwxyuho489eqygz6z4gu1` |
| Atendimento com notas | ok. `POST /consultations` → 201 (1ª nota no corpo); `POST /consultations/{id}/notes` com `occurredAt` → 201 | atendimento `cmw9wwy47fk5k9cqyrbz93hzx` |
| Converter em caso | ok. `convert` devolve o pré-preenchimento com a nota de menor `occurredAt` (igual ao original); `POST /matters` com `fromConsultationId` vincula o atendimento (`matterId` preenchido) | — |
| Relatório PDF do atendimento | ok. 200 `application/pdf` | — |
| Portal: lista de processos | ok. Depois de incluir o contato do `cliente@silva.demo` como cliente no processo REV, `GET /portal/matters` lista o processo com `sharedMovements=1` (só o andamento com `shareWithClient=true`; o andamento interno não conta) | — |
| Portal: detalhe | ok. `movements` só com o andamento compartilhado; `hearings` com a audiência futura; `documents` vazio; rotas do app (`/matters/{id}`, `/activities`) → 404 para a sessão PORTAL. Regras iguais a `clientMatterWhere` do original | `review/fluxos/out_portal_matter.json` |

### Fluxo 5 — Documentos, modelos e assinatura digital (concluído, menos o selo PAdES no demo)

| Passo | Resultado | Evidência |
|---|---|---|
| Modelo HTML → PDF | ok. `POST /documents/generated` (Procuração PF, PDF) → 201; o PDF baixado traz as variáveis do cliente e do processo preenchidas | `review/fluxos/gen.pdf`, `review/fluxos/pdftext.py` |
| Modelo DOCX (upload) | ok. `POST /document-templates/docx` (multipart com `customVariables` JSON) → 201 | modelo `cmw9wyvow85p39eqyndwie91o` (`review/fluxos/rev-modelo.docx`) |
| DOCX → DOCX e DOCX → PDF (engine) | ok. DOCX com `${Nome_pessoa}`, `${Numero_processo}`, `${Nome_escritório}` e a variável própria `rev_valor` substituídos; PDF 1.6 de 14.733 bytes. O nome do arquivo segue o `title` do pedido, como no original | `review/fluxos/dl/gen.docx`, `review/fluxos/dl/gen2.pdf` |
| Upload/download (MinIO) | ok. `POST /documents` (`files[]`, `shareWithClient=true`) → 201, `storageKey` em `tenants/<id>/documents/...`; download com bytes idênticos | — |
| Documento no portal | ok. O cliente vê e baixa só o documento compartilhado (200, idêntico); o documento gerado e não compartilhado → 404 | — |
| Envelope sequencial (A) com código e fotos | ok até a recusa. Criação 201 (DRAFT, hashes ORIGINAL/PREPARED, `chainIntact:true`); `send` → IN_PROGRESS e convite só para o grupo 1 (o grupo 2 não recebe e-mail); estado público com e-mail mascarado; código errado → 422 `SIGNATURE_CODE_INVALID`, certo → `verified:true` (prova em cookie restrito ao caminho do token); foto sintética → 422 `ID_PHOTO_REJECTED` (engine respondeu); assinar sem fotos → 422 `SIGNATURE_PHOTOS` | envelope `cmw9x0bk1s4jbc3qyezimolvi` |
| Recusa | ok. "Outro motivo" sem comentário → 422; recusa válida → envelope `REFUSED` com `refusedReason`, signatário 2 fica `WAITING_TURN` e não é convidado. Sem alerta/e-mail ao escritório: o original também não notifica | — |
| Envelope sequencial (B) assinado por todos | ok. Campos (`PUT /fields` versão 0 → 1); signatário 1 com código e campo TEXT assinou; o convite do grupo 2 saiu na hora; CPF diferente do cadastrado → 422; signatário 2 com localização assinou → envelope `COMPLETED` | envelope `cmw9x2909tikr9eqy0afjn3qh` |
| Selo PAdES e verificação pública | **não verificável no demo**: `sealStatus=PENDING`, `lastError` "Instale o certificado do selo em Integrações da plataforma." (`GET /platform/signature-certificate` → `awaiting_certificate`; instalar certificado é escrita de plataforma, fora do permitido). Sem selo, `POST /public/signatures/verify` e `/final` → 404 "A via assinada ainda não está disponível" (regra "não publica sem selo"). O selo, a verificação por código/hash, a recusa e as fotos estão cobertos pelo `tests/Feature/SignaturesTest.php`: 21 testes, 257 asserções, todos passam | `php artisan test tests/Feature/SignaturesTest.php` |

### Fluxo 6 — Relatórios, dashboards, busca global e cálculos (concluído)

| Passo | Resultado | Evidência |
|---|---|---|
| Dashboards | ok. `overview`, `strategic`, `personal`, `activities` e `onboarding-status` → 200. Conferi `overview.overdue.totals` (TASK 12, EVENT 6, DEADLINE 5, HEARING 5) com um SELECT equivalente: os números batem | `sql` em `Activity` |
| Busca global | ok. `GET /search?q=` encontra processo (por título, CNJ só com dígitos e CNJ formatado), contato, tarefa e atendimento REV; o coordenador do Oliveira recebe `[]` para o mesmo termo; `suggest` 200 | — |
| Relatórios | ok. `count` + `print` (PDF) de activities/matters/contacts/consultations; contagens conferidas por SQL (matters 91 ativos, contacts 165, consultations 33 ativos); `parties` com `filters={"matterId":…}` → 3 partes e PDF com as partes; export XLSX de atendimentos 200 | — |
| Cálculos | ok com o que existe no banco. `MonetaryIndexValue` está vazio no demo (só `EconomicIndexValue` tem 81 linhas de IPCA), então IPCA e Taxa Legal → 422 `SERIES_LOADING` (resposta correta, nada inventado). Sem índice: multa 10% + honorários 10% sobre a multa → 1.210,00; juros simples de 1% a.m. por 6 meses → 1.060,00 (fator 1,06, 181 dias). Salvar, `run`, PDF e `save-pdf` (gera documento) → 201/200 | calc `cmw9x8oeh8liyc3qy6yb4rseb` |

### Fluxo 7 — Instalação (só leitura do código + GET/POST sem cookie)

| Passo | Resultado | Evidência |
|---|---|---|
| Estado | ok. `GET /install/status` → `{"completed":true}`; `InstallationState`: `completedAt` preenchido, `installTokenHash` nulo, `firstSuperAdminId` preenchido | `sql` |
| Reinstalação bloqueada | ok. `GET /install/context`, `POST /install/validate` e `POST /install/complete` → 401 `INSTALL_TOKEN_REQUIRED` (o cookie é assinado sobre o `installTokenHash`, que é nulo após a conclusão); `POST /install/verify-token` → 410 `INSTALL_ALREADY_COMPLETED` antes do limitador. `complete` também faz `UPDATE ... WHERE completedAt IS NULL` e responde 409 se outra conclusão ganhou. Mesmas chamadas a `assertPending` do original (`install.service.ts:122-205`) | — |

### Extras executados

- Convite do Portal do Cliente (`POST /office/portal-clients`) → e-mail "Acesso ao Portal do Cliente"; aceite → `{"redirectTo":"/portal"}`; o novo cliente vê só o caso convertido do seu contato; `/matters` → 404.
- Edição de série recorrente com `?scope=following` a partir da 2ª ocorrência: só ela e as seguintes mudam; a raiz fica intacta.
- Reagendar prazo (`preset DATE`) ok; tirar o compartilhamento de um andamento o remove do portal na hora.
- Esqueci a senha e o pedido de código para e-mail inexistente → 204/200 com o mesmo formato (sem revelar se o usuário existe).
- Testes existentes rodados um por vez como evidência complementar: `SignupTest` (8/8), `SignaturesTest` (21/21), `AuthTest` (38/38, cobre a troca de escritório com dois vínculos).

### Não verificado (e por quê)

- Signup no demo: `signup.enabled=false`, e ligar a configuração global foi negado (recurso compartilhado). Coberto por `SignupTest`.
- Troca de escritório real no demo: nenhum usuário tem dois vínculos e o Oliveira está no limite do plano (5/5). Testei só os casos negativo (404) e mesmo escritório (204); o caso positivo é coberto por `AuthTest`.
- Selo PAdES no demo: o certificado da plataforma não está instalado (`awaiting_certificate`), e instalar é escrita de plataforma. Coberto por `SignaturesTest`.
- Fotos de documento aceitas: precisaria de foto real de RG/CNH (OCR + rosto no engine). Só o caminho de rejeição foi exercitado.
- Cotas no limite (armazenamento cheio, envios de assinatura): exigiriam encher a cota do escritório de demo.
- Google: fora de escopo de execução.

## 2. Problemas

### FLX-01 — Upload com campo repetido sem `[]` grava só o último arquivo, sem erro (baixa)

- Módulo: upload multipart (todos os endpoints com `files`): `backend/app/Core/Http/UploadFile.php:31` (`many()` lê `$request->file('files')`), usado por `ActivitiesController::uploads` (`backend/app/Modules/Activities/ActivitiesController.php:20`), anexos financeiros etc. Rota testada: `POST /activities/{id}/attachments`.
- O que acontece: o PHP só monta array de arquivos quando o campo se chama `files[]`. Um multipart com dois campos `files` (o formato que o multer do original aceita e o que o frontend monta com `form.append('files', f)`) chega ao Laravel só com o último arquivo; a resposta é 201 com um anexo e os outros somem sem erro.
- O frontend contorna isso em `frontend/apps/web/src/lib/api.ts:128` (`multipartForm` renomeia campos repetidos para `name[]`), então **a tela funciona**. O problema fica para clientes diretos da API e para quem usa o contrato original.
- Evidência: `curl -F files=@anexo.pdf -F files=@cnj.py .../activities/<id>/attachments` → 201 `[{"fileName":"cnj.py"...}]` (só um); com `files[]=` duas vezes → 201 com os dois. O mesmo em `POST /documents`: `-F files=@rev-a.pdf -F files=@rev-b.pdf` → 201 só com `rev-b.pdf`. O original usa `AnyFilesInterceptor` (`/root/orvya/apps/api/src/modules/activities/activities.controller.ts:140`, `documents.controller.ts:2`), que aceita campos repetidos e qualquer nome.
- Correção sugerida: retornar 400 quando o corpo bruto tiver o campo repetido sem `[]`, ou documentar `files[]` como contrato. Risco baixo.

## 3. Divergências de contrato

| Rota | Campo | Original/frontend | Laravel |
|---|---|---|---|
| `POST /activities/{id}/attachments` (e demais uploads com `files`) | `files` repetido | multer aceita N campos `files` | só o último; precisa de `files[]` (o frontend já converte) |

## 4. Suspeitas a confirmar

- `GET /auth/sessions` devolve `lastSeenAt` alguns ms **anterior** a `createdAt` na mesma sessão (ex.: `createdAt 23:32:08.803Z`, `lastSeenAt 23:32:08.777Z`). Sem impacto funcional aparente; não comparado com o original.
- Defeito herdado provável (sem efeito observável): `ActivitiesService::create` (`backend/app/Modules/Activities/ActivitiesService.php:712`) só põe a atividade na coluna "A Fazer" do quadro padrão quando `kanbanColumnId`/`kanbanBoardId` estão **ausentes**. Mas `nullableId()` transforma o ausente em `null` (tinker: `array_key_exists('kanbanColumnId', …) === true`), então o ramo nunca roda via HTTP. O original tem o mesmo esquema (`nullableId` com `.transform(v => v ? v : null)`, zod 4), e o frontend sempre manda o campo. Confirmar no original se o comportamento é intencional.
- Defeito herdado (inconsistência menor): a audiência criada ao tratar a publicação (`PublicationsService::assign`) fica com `dueDate` nulo, enquanto uma audiência criada por `POST /activities` recebe `dueDate` = dia do início. O original faz o mesmo. Filtros por `dueDate` podem tratar as duas de jeito diferente; não comprovei impacto em tela.
- `POST /signatures`: o `title` enviado é ignorado (o título vem do nome do arquivo). É o comportamento do original e é coberto pelo teste "título vem do arquivo"; fica só a observação de que o esquema aceita um campo sem efeito.

## 5. Dívidas de teste observadas

- O seed do demo não tem usuário com dois escritórios nem espaço no plano do Oliveira, o que impede testar a troca de escritório ponta a ponta no demo.
- Nenhum teste cobre upload multipart com campo repetido sem `[]` (FLX-01). Os testes usam `files[]` ou um único arquivo.
- O demo não tem séries em `MonetaryIndexValue` nem certificado de selo: cálculos com índice e selo PAdES só são exercitados pelos testes.

## 6. Arquivos criados

- `review/fluxos/env.sh` — wrapper do `lib.sh` com jars próprios (`review/fluxos/.jars`) e helpers do Mailpit.
- `review/fluxos/cnj.py` — gera número CNJ com dígito verificador válido.
- `review/fluxos/pdftext.py` — extrai texto aproximado dos PDFs gerados.
- `review/fluxos/docx_src/`, `review/fluxos/rev-modelo.docx` — modelo DOCX mínimo usado no teste.
- `review/fluxos/fake_id.png`, `fake_id.json`, `sig.b64`, `anexo.pdf`, `calc_default.json`, `calc_inputs.txt`, `tokens.env`, `out_*.json`, `out_ical.ics`, `dl/` — insumos e saídas das execuções.
- `review/findings/fluxos.md` — este arquivo.
- Nenhum teste PHPUnit novo (`backend/tests/Feature/Review/` não foi criado); rodei só os arquivos existentes `SignupTest`, `SignaturesTest` e `AuthTest`, um por vez.

Dados criados no demo (prefixo REV/rev-): usuário `rev-membro1@example.test` (Silva, AUTONOMOUS_LAWYER, senha trocada só nele), portal `rev-portal1@example.test`, processo `cmw9wh1sg9wnz1mqy6n4cp925` (0101) e caso `cmw9wxbrqu8n0c3qy7wnvp45d` (0102), contatos REV, atendimento, publicação importada, atividades, títulos REV de TASK/EVENT, modelo DOCX, documentos, envelopes `cmw9x0bk1s4jbc3qyezimolvi` (REFUSED) e `cmw9x2909tikr9eqy0afjn3qh` (COMPLETED, selo PENDING), cálculo. O `cliente@silva.demo` foi incluído como cliente no processo 0101.
