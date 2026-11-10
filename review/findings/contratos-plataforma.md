# Revisão de contratos de API — Documentos, Financeiro, Plataforma (prefixo CTB)

> Revisão concluída em 2026-11-10. Contagem: 0 crítica, 0 alta, 3 média (CTB-01, CTB-04, CTB-07), 4 baixa (CTB-02, CTB-03 herdado, CTB-05, CTB-06).

## 1. Escopo coberto

- **Cruzamento rota × validação (todos os módulos da área)**: as 284 rotas dos módulos documents, signatures, publications, monitors, search-api, calculations, financial, billing, charges, asaas, efi, plans, coupons, subscription, acquisition, superadmin, ops, install e health que têm `bodySchema`/`querySchema`/`upload` no inventário original (`docs/inventario/rotas.json`) foram ligadas ao método PHP mapeado em `review/routes.raw` (script `review/contratos-plataforma/cross_schemas.py`, saída em `cross_schemas.out`/`cross_condensed.txt`). Resultado: todas existem e todas chamam `$this->body(...)`/`$this->query(...)` com o schema homônimo (ou `Common::flatQuerySchema`), ou leem o corpo cru exatamente nos casos em que o original também usa `raw` (calculations, install/complete, ops/cli, expenses multipart). Nenhuma rota sem validação.
- **Teste diferencial de entrada (Zod original × Schema PHP)**: harness em `review/contratos-plataforma/harness/` roda os schemas Zod **originais** (cópia de `/root/orvya/packages/shared/src`, zod 4.6.7) e os schemas PHP sobre os mesmos ~64 mil casos (base válida + mutação campo a campo com paleta de bordas: ausente, `null`, `''`, espaços, números como texto, `1e3`, `0x10`, booleanos, listas, objetos, datas inválidas, datas com `\n`, textos de 1 a 16385 caracteres). Cobertos: financial (14 schemas), billing (6), coupons (2), plans (4), subscription/charges/asaas/efi (34), documents (12), signatures (12), publications (4), monitors (4), search-api (5), superadmin (24), database (3), acquisition (2), ops (14) — 145 schemas, ~142 mil casos (`cases1.json`, `cases2.json`). Fora as causas de núcleo já registradas por outro revisor (CTA-01 code points, CTA-02 `{}`×`[]`, CTA-04 `\\n` final, CTA-05 mensagens), sobraram apenas os itens CTB-01..06 abaixo; o restante dos schemas aceita e transforma igual ao original. Casos numéricos extras (`cases_num.json`) para dinheiro como número JSON.
- **Saída**: 94 GETs sem parâmetro dos módulos (exceto ops) chamados no demo com `coordenador@silva.demo`/`superadmin@orvya.demo` (respostas em `review/contratos-plataforma/resp/`) e varridos por `scan.py` (datas sem ms/`Z`, chaves snake_case, `[]` no lugar de `{}`, decimais). Mapeamentos de saída de contas, lançamentos (paginação `items/nextCursor/total` + `totals`), conta de cobrança (`view`/`connect`) e criação de cobrança parcelada no gateway simulado comparados linha a linha com o TS: iguais.
- Downloads de financeiro (PDF da fatura, XLSX do fluxo de caixa): `Content-Type`, `Content-Disposition: attachment; filename*=UTF-8''…` e `Content-Length` iguais ao `sendFile` original.
- Upload de despesas (`files.<linha>`): o PHP aceita `files.0`, `files_0` (PHP converte ponto em sublinhado) e `files[0]` — compatível com o frontend (`BillingFormModal.tsx:157`). Limites de upload iguais (nginx `client_max_body_size 30m`, `upload_max_filesize=30M`, `post_max_size=32M`, limites por arquivo/quantidade nos controllers iguais aos interceptors).
- Downloads de documentos (`/documents/:id/download`: `Content-Security-Policy: sandbox`, `nosniff`, `Cache-Control: private, no-store`; `/documents/:id/export?format=pdf|docx`: nome `descrição.pdf/.docx`) e CSVs do Super Admin (`tenants`, `users`, `audit-logs`, `subscriptions`, `invoices`, `billing/metrics`: BOM UTF-8, `;`, `text/csv; charset=utf-8`, `orvya-<nome>-AAAAMMDD-HHMM.csv`) iguais ao original.
- Respostas conferidas campo a campo com o TS: `GET /financial/accounts`, `/financial/entries` (+`totals`), `/financial/accounts/:id/charge-provider` (view/test/connect SIMULATED), `POST /financial/charges` (parcelamento 100,10/3 = 33,36+33,36+33,38 como o simulador original), `GET /subscription` (`current()`/`subscriptionView`), `/healthz`, `/readyz`, `/version`, `/install/status`, `/install/context` (401 `INSTALL_TOKEN_REQUIRED`), BigInt (`storageBytes` como texto onde o original usa `String()`, número onde usa `Number()`), paginação do Super Admin (`adminPaging`: `pageSize` fora de 20/30/50/60/100 → 30, `page<1` → 1), `flatQuerySchema` (parâmetro repetido → 422).
- Erros: 404 `NOT_FOUND` com as mesmas mensagens em lançamentos, faturas, documentos, envelopes, cálculos, buscas e publicações; 422 `VALIDATION_ERROR` com `details.fieldErrors` no mesmo formato.
- Chamadas do frontend com prefixo em variável (fim de `review/fase2_frontend_calls.txt`) dos meus módulos: todas têm rota (`charge-provider/{connect,test,settings,webhook/verify}`, `efi/:id/certificate[/test]`, `charges/:id/{resend,notes,due-date,settle}`, `charges/carnets/:id/{resend,notes}`, `superadmin/subscriptions/:id/{abandon-checkout,billing-type,reactivate,sync,scheduled-change,checkout/preview,change-plan/preview}`, `superadmin/tenants/:id/change-plan/preview`, `superadmin/database/{connections,connections/:id,connections/:id/credentials,connections/:id/transfer,operations/:id/recover}`, `superadmin/coupons/:id`, `honoraries/:id`, `expenses/:id`). `charges/carnets/:id/{due-date,settle}` não existem nem no original, e o `BulkChargeActions.tsx:41` bloqueia essas ações para carnê antes de chamar.

### Não verificado

- Ops: só leitura de código e harness de schemas; nenhum GET de Ops chamado (os de servidor/docker falam com agentes e podem tocar hosts reais).
- Fluxos públicos de assinatura (`/public/signatures/:token/*`) e PDFs finais de envelopes: exigiriam criar e enviar envelope; ficaram fora (cobertos por fluxos/webhooks). Os schemas desses endpoints foram cobertos no harness.
- Escritas em `superadmin/database/*`, `install/*`, exclusão de escritório e operações de Ops (vetadas pelo briefing).
- Saída detalhada de monitors, search-api, publications, calculations e da maior parte do superadmin: só varredura automática das respostas dos GETs (`scan.py`), sem comparação linha a linha com o TS.
- Webhooks Asaas/Efí (outro revisor).

## 2. Problemas

### CTB-01 — Dinheiro enviado como número JSON é arredondado diferente do original e números enormes geram 500 (média)

- Módulos: financial, billing, asaas/charges, subscription, plans (todo campo `money`/`fMoney`/`bMoney`/`fSignedMoney`).
- PHP: `backend/app/Core/Shared/Schemas/Common.php:64` (`money`), `backend/app/Modules/Financial/Schemas.php` (`fMoney`, `fSignedMoney`), `backend/app/Modules/Billing/Schemas.php:50` (`bMoney`), e `Core/Shared/Money.php:51` — todos usam `number_format((float) $v, 2, '.', '')`. TS: `packages/shared/src/schemas/{common,financial,billing}.ts` usam `v.toFixed(2)`.
- O que acontece: `number_format` arredonda "decimalmente" (pré-arredondamento do PHP), `toFixed` arredonda pelo valor binário exato. Para `1.005`, `1.015`, `2.675`, `-1.005`, `99999999999.995` o PHP grava um centavo a mais (em módulo) que o original. Além disso, `toFixed` devolve notação exponencial para `>= 1e21` (`"1e+21"`, recusado pela regex → 422), enquanto `number_format` devolve `"1000000000000000000000.00"`, que passa na validação e estoura a coluna `numeric(14,2)` → **500**.
- Deveria: mesmo valor gravado que o original (`1.005` → `"1.00"`) e 422 para `1e21`.
- Evidência:
  - Harness: `python3 diff.py cases_num.json` → 26 divergências de dados (`entrySchema.value 1.005`: TS `"1.00"`, PHP `"1.01"`; `2.675`: TS `"2.67"`, PHP `"2.68"`; `99999999999.995`: TS `"99999999999.99"`, PHP `"100000000000.00"`) e 7 de aceitação (`1e21`).
  - Demo: `req POST /financial/entries '{"direction":"IN","dueDate":"2026-12-01","counterpartId":"cmw9u1kg24i0v07pfcn7vwm31","description":"REV-valor 1.005","value":1.005,"categoryId":"cmw9u1jsu4hwq07pfmggl4t3t","accountId":"cmw9u1jt34hx907pf13jk873n"}'` → 201 com `"value":"1.01"`; `SELECT value FROM "FinancialEntry" WHERE description='REV-valor 1.005'` → `1.01`. Com `"value":1e21` → `HTTP 500 {"error":{"code":"INTERNAL",...}}`.
- Impacto: o frontend envia dinheiro como texto (máscara), então a UI não é afetada; afeta integrações/API que enviem número, com diferença de 1 centavo em valores de cobrança/lançamento/plano e 500 em vez de 422.
- Correção: um helper `Js::toFixed(float $n, int $d)` que reproduza `Number.prototype.toFixed` (usar `sprintf('%.20e')`/BCMath sobre a representação binária exata, ou `rtrim(sprintf('%.17g'))` + arredondamento meio-para-cima sobre os dígitos exatos; devolver notação exponencial para `abs >= 1e21`) e usá-lo em todos os schemas de dinheiro e em `Money::toFixed2`. Risco baixo; cobrir com testes `1.005`, `2.675`, `1e21`, negativos.

### CTB-02 — Mensagens de limite de texto do cadastro de planos em inglês (baixa)

- Módulo: plans (Super Admin › Planos). PHP `backend/app/Modules/Plans/Schemas.php:17-20` (`optText` sem mensagem); TS `packages/shared/src/schemas/superadmin.ts:7` (`max(max, \`Máximo de ${max} caracteres.\`)`).
- O que acontece: `description` (>500), `audience` (>120) e `highlightTag` (>40) devolvem `"Too big: expected string to have <=40 characters"`; o original devolve `"Máximo de 40 caracteres."`, exibido ao lado do campo em `PlanFormPage.tsx`.
- Evidência: harness `out1.txt` (`planInputSchema highlightTag`, 33 casos; `audience` 21; `description` 11).
- Correção: `->max($max, "Máximo de $max caracteres.")` no `optText` de Plans. Risco nenhum.
- Relacionado (núcleo, já registrado como CTA-05 em `contratos-rotina.md`): erro definido no construtor (`Z::string('…')`) não vale para os checks no PHP. Na minha área aparece em `chargeResendSchema.email` (>200: original "Informe o e-mail.") e `chargeInvoiceSchema.municipalServiceName` (>500: original "Selecione o serviço municipal."), e o `length(64)` de `quoteToken` (checkout/change-plan) responde "…>=64 characters" em vez de "…exactly 64 characters".

### CTB-03 — Valor acima da precisão da coluna devolve 500 (baixa, defeito herdado)

- Módulos: financial/billing/charges. `"value":"1000000000000"` (texto) passa na regex `^\d+(\.\d{1,2})?$` (igual no original) e estoura `numeric(14,2)` → 500 `INTERNAL`. O original tem o mesmo comportamento (Prisma P2020 não é mapeado). Evidência: `req POST /financial/entries '{…,"value":"1000000000000",…}'` → `HTTP 500`.
- Correção (opcional, nos dois): limitar a parte inteira a 12 dígitos no schema de dinheiro. Risco baixo.

### CTB-04 — Validação de URL do núcleo aceita endereços que o original recusa (média)

- Núcleo: `backend/app/Core/Validation/Schema.php:675-683` (`isUrl`: só exige `esquema:` e `parse_url` não falhar). O Zod 4 (`z.string().url()`) usa o parser WHATWG (`new URL`), que recusa host com espaço, IPv4 inválido, IPv6 sem `]`, `xn--` vazio e byte nulo.
- Rotas afetadas na área: `POST /documents/link`, `PUT /documents/:id` (`url`), `POST/PATCH /superadmin/ops/http-checks` (`url`), `POST/PATCH /superadmin/ops/servers` e `POST /superadmin/ops/servers/test` (`agentUrl`), `PATCH /superadmin/tenants/:id` (`website`), e qualquer outro `->url()`.
- O que acontece × deveria: `https://999.1.1.1/contrato`, `52998224725` (vira `https://52998224725` — um CPF colado no campo de link), `https://exa mple.com`, `http://a b`, `https://[::1`, `https://a\u0000b.com` são aceitos; o original responde 422 "Link inválido"/"Informe uma URL válida.". No sentido oposto, `https:///a.com` é aceito pelo original e recusado pelo PHP.
- Evidência:
  - Harness `cases_url.json` (40 URLs × 4 schemas) → 22 divergências (`out_url.txt`).
  - Demo: `req POST /documents/link '{"url":"https://999.1.1.1/contrato","description":"REV-link IPv4 inválido"}'` → **201**; `req POST /documents/link '{"url":"52998224725","description":"REV-link só números"}'` → **201** (link salvo `https://52998224725`). Original: 422 nos dois.
- Impacto: links quebrados gravados como documento; em Ops, checagem HTTP/servidor cadastrado com URL que o agente/cliente HTTP não consegue usar.
- Correção: validar com um parser WHATWG (por exemplo `league/uri` + regras de host: IPv4 de 4 octetos ≤255 ou número ≤ 2^32−1 só como inteiro, IPv6 entre colchetes, sem espaço/controle; ou reproduzir as regras de `new URL` usadas pelo Zod: `hostname` obrigatório e `URL.canParse`). Risco médio: afeta todos os schemas com `url()`; rodar o harness depois.

### CTB-05 — `caCertificate: "0"` passa sem validação de PEM (baixa)

- Módulo superadmin › banco. PHP `backend/app/Modules/Superadmin/Schemas.php:350` usa `! empty($v['caCertificate'])`; TS `packages/shared/src/schemas/database.ts:35` usa `v.caCertificate &&` (em JS `"0"` é verdadeiro). Resultado: `"0"` é aceito e gravado como certificado; original: 422 "Informe os certificados de autoridade no formato PEM.".
- Evidência: harness `out2.txt` (`databaseConnectionSchema caCertificate = "0"`). Não chamado no demo (escrita em `superadmin/database/*` vetada).
- Correção: `Js::truthy($v['caCertificate'] ?? null)`. Risco nenhum.

### CTB-06 — `PATCH /superadmin/tenants/:id` grava `address` com chaves `null` que o original omite (baixa)

- PHP `backend/app/Modules/Superadmin/Schemas.php:78-81` (`Z::object([...optText...])->partial()`); TS `packages/shared/src/schemas/superadmin.ts:59-71`. Causa no núcleo: `Schema::parseOptional` (`Core/Validation/Schema.php:353-368`) executa o esquema interno quando ele aceita `undefined` (aqui `optText` termina em `transform`), e o `transform` devolve `null`; no Zod 4.6.7 o campo ausente continua ausente.
- O que acontece: enviar `address: {"city":"SP"}` grava `{"type":null,"postalCode":null,…,"city":"SP",…}`; o original grava `{"city":"SP"}`. A leitura (`address.x ?? ''`) é equivalente; o JSON gravado e o retorno diferem.
- Evidência: harness `out2.txt`, classe DADOS (`tenantUpdateSchema address.*`, 10 casos).
- Correção: em `parseOptional`, devolver ausência quando a entrada for `Undefined` e o interno não tiver `default`. Risco médio (núcleo; rodar os harnesses das duas áreas).

### CTB-07 — Multipart com o mesmo campo repetido (`files`, `files`, …) guarda só o último arquivo, sem erro (média)

- Afeta todas as rotas de upload múltiplo da área: `POST /financial/entries/:id/attachments` (`FilesInterceptor('files', 20)`), `POST /documents` (`files`), `POST /signatures/upload` (`files`, até 5), `POST /expenses` e `/expenses/:id/attachments` (`AnyFilesInterceptor`), além das de atividades.
- Causa: o PHP monta `$_FILES` mantendo só a última ocorrência de um nome sem `[]`; o multer do original recebe todas. `backend/app/Core/Http/UploadFile.php:31` (`many`) e `backend/app/Modules/Documents/Files.php:201` (`anyFiles`) leem `$request->allFiles()` e não têm como recuperar as anteriores. O frontend do PHP contorna isso em `frontend/apps/web/src/lib/api.ts:124-140` (`multipartForm` renomeia campos repetidos para `nome[]`), mudança que não existe no frontend original — ou seja, o contrato HTTP mudou e só o cliente oficial foi adaptado.
- O que acontece × deveria: dois arquivos enviados como `files` → 201 com **um** anexo (o segundo); o original anexa os dois. Nenhum erro é devolvido, então o cliente acha que enviou tudo.
- Evidência (demo, lançamento `REV-valor 2.675`, id `08f9d2d0-86e0-4d3b-ad35-82e96c4f5cce`):
  - `req POST /financial/entries/08f9d2d0-…/attachments '' -F files=@rev-a.txt -F files=@rev-b.txt` → `HTTP 201`, `attachments: ["rev-b.txt"]`.
  - `req POST … -F 'files[]=@rev-a.txt' -F 'files[]=@rev-b.txt'` → `HTTP 201`, `attachments: ["rev-b.txt","rev-a.txt","rev-b.txt"]` (os dois entram).
- Impacto: integrações, apps ou scripts que usem o contrato original (e o próprio frontend se alguém chamar `request()` direto com `FormData` em vez de `api.upload`) perdem arquivos silenciosamente. Com o frontend atual (todas as 17 chamadas com `FormData` passam por `api.upload`) a UI não perde arquivos.
- Correção: no `ParseRequest`, para `multipart/form-data`, reparsear o corpo bruto (`php://input` não está disponível com `enable_post_data_reading=On`; alternativa: desligar `enable_post_data_reading` nas rotas de upload e usar um parser de multipart, ou exigir `[]` e devolver 400 quando o mesmo nome chegar repetido — o PHP não informa isso, então seria preciso contar as partes no corpo). Risco médio. No mínimo, documentar o contrato `nome[]` e manter o ajuste do frontend.

## 3. Divergências de contrato

| rota | campo | original/frontend | Laravel |
|---|---|---|---|
| `POST /financial/entries` (e todos os campos de dinheiro) | `value: 1.005` (número) | `"1.00"` | `"1.01"` (CTB-01) |
| idem | `value: 1e21` | 422 "Valor inválido" | 500 (CTB-01) |
| `POST/PATCH /superadmin/plans` | `highlightTag` > 40 | "Máximo de 40 caracteres." | "Too big: expected string to have <=40 characters" (CTB-02) |
| `POST /financial/charges/:id/resend` | `email` > 200 | "Informe o e-mail." | "Too big: …<=200 characters" (CTA-05) |
| `POST /subscription/checkout`, `change-plan`, `superadmin/subscriptions/:id/change-plan` | `quoteToken` ≠ 64 | "…exactly 64 characters" | "…>=64 characters" / "…<=64 characters" (CTA-05) |
| `POST /financial/accounts/:id/charge-provider/*` | `provider` inválido | "Invalid discriminator value. Expected 'ASAAS' \| 'EFI'" | "Invalid input" |
| `POST /superadmin/coupons` | `validFrom` inválido | só "Data inválida." | também "O fim da validade deve ser posterior ao início." |
| `POST /documents/link`, `PUT /documents/:id` | `url` = `https://999.1.1.1`, `52998224725` | 422 "Link inválido" | 201 (CTB-04) |
| `POST /superadmin/ops/http-checks`, `/servers` | `url`/`agentUrl` = `http://a b` | 422 "Informe uma URL válida." | aceito (CTB-04) |
| `POST /superadmin/database/connections` | `caCertificate: "0"` | 422 PEM | aceito (CTB-05) |
| `PATCH /superadmin/tenants/:id` | `address` parcial | só as chaves enviadas | todas as chaves, `null` (CTB-06) |
| `POST /lawsuit-monitors`, `POST /signatures/batch`, `/public/signatures/:token/sign` | discriminador inválido | "Invalid discriminator value. Expected …" | "Invalid input" |
| `PUT /signatures/:id`, `POST /signatures`, `cancel`, `batch`, `publications/:id/assign` | texto acima do limite | "Obrigatório" (erro do construtor) | "Too big: …" (CTA-05) |
| `POST /financial/entries/:id/attachments`, `/documents`, `/signatures/upload`, `/expenses` | `files` repetido no multipart | todos os arquivos | só o último (CTB-07) |
| todos com data (financial, billing, charges, subscription) | `"AAAA-MM-DD\n"` | 422 | aceito (núcleo, CTA-04) |

Observação: `couponCreateSchema` do original tem `assistantEnabled`/`assistantGuidance`; o PHP não, de propósito (assistente removido em `backend/database/migrations/2026_11_10_000000_remove_ai_assistant.php`). Não é defeito.

## 4. Suspeitas a confirmar

- Upload com nome de campo inesperado (ex.: `file` em `POST /financial/entries/:id/attachments`): o original (multer `FilesInterceptor('files')`) responde 400 "Unexpected field"; o PHP ignora o arquivo e responde 422 "Selecione ao menos um arquivo". Só o código e o status diferem; não confirmei o texto exato do multer no original.
- `Money::toFixed2`/`number_format` também é usado em cálculos de serviço (ex.: `TenantAsaasService.php:932`, `ProviderChargeMirrorService.php:217`, `SimulatedAsaasGateway.php:357`); valores com três casas vindos do provedor seriam arredondados como em CTB-01. Os valores do Asaas/Efí costumam vir com duas casas, então não deve aparecer na prática.
- `lawsuitMonitorListQuery.status` no PHP lista valores repetidos na mensagem de enum ("…PAUSED|FOUND|…|PAUSED|FOUND…"); aceitação igual, só a mensagem.

## 5. Dívidas de teste observadas

- Não há teste dos schemas de dinheiro com número JSON (`1.005`, `1e21`) nem de valor acima de `numeric(14,2)`.
- Não há teste de upload com o mesmo campo repetido sem `[]` (CTB-07), nem de nome de campo inesperado.
- Não há teste de `Schema::url()` com URLs inválidas pelo WHATWG (CTB-04).
- Faltam testes de paridade automática Zod × PHP; o harness desta revisão (e o de `contratos-rotina`) pode virar teste de CI rodando `diff.py` sobre um conjunto reduzido de casos.

## 6. Arquivos criados

- `review/contratos-plataforma/cross_schemas.py`, `cross_schemas.out`, `cross_condensed.txt` (cruzamento rota × validação)
- `review/contratos-plataforma/harness/` (`gen_cases.py`, `pairs1.py`, `diff.py`, `classify.py`, `run_ts.cjs`, `run_php.php`, `shared.cjs`, `cases*.json`, `out*.txt`) — harness diferencial adaptado do de `contratos-rotina`
- `review/contratos-plataforma/scan.py`, `gets.txt`, `resp/` (respostas dos GETs)
- `review/contratos-plataforma/harness/pairs2.py`, `cases2.json`, `out2.txt`, `cases_url.json`, `out_url.txt`, `cases_num.json`, `introspect.cjs`
- Dados no demo (Silva): conta `REV-Conta Cobrança` (`cmw9wy3t51sai9eqyxarzma8r`, credenciada no Asaas SIMULATED), 3 cobranças simuladas `REV-cobrança parcelada`, lançamentos `REV-valor 1.005` e `REV-valor 2.675` (este com 4 anexos `rev-a.txt`/`rev-b.txt`), documentos LINK `REV-link IPv4 inválido` e `REV-link só números`. Nenhum teste PHPUnit criado (a evidência é por harness e curl).
