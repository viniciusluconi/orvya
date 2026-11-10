# services/engine

Serviço em Node 22 + TypeScript que concentra o que depende de bibliotecas exclusivas do Node: PDF (`pdfkit`, `pdf-lib`), DOCX (`docxtemplater`, `docx`), LibreOffice, `sharp`, OCR (`tesseract.js`), rosto (`onnxruntime-node`) e os conectores judiciais. Não tem estado de escritório: recebe dados prontos e devolve o resultado. As regras de negócio ficam no Laravel.

No Laravel, use `App\Core\Services\EngineClient`:

```php
$pdf  = app(EngineClient::class)->binary('/v1/reports/pdf', $options);        // corpo binário
$info = app(EngineClient::class)->json('/v1/documents/docx/inspect', [...]);  // JSON
```

## Convenções

- Porta 3300, rede interna do Compose (`http://engine:3300`). Autenticação por `Authorization: Bearer ${ENGINE_TOKEN}` em toda rota, exceto `GET /health`.
- Todas as rotas abaixo são `POST` com corpo JSON (limite de **64 MB**). Binários vão em **base64**, em campos com sufixo `Base64`.
- Sucesso: JSON, ou o binário com o `Content-Type` indicado (`application/pdf`, DOCX, `image/webp`).
- Erro: `{ "error": { "code": "...", "message": "...", "details": null | {...} } }` com o status HTTP correto. O `EngineClient` repassa `code`, `message`, `details` e o status como `AppError`.
- Mapas de primeiro nível (`values`, `parameters`, `options`, `context`, `data`) aceitam `[]` como objeto vazio, como o PHP os serializa. Dentro de `payload` de evidências, objeto vazio precisa ir como objeto (`new \stdClass`): faz diferença no hash.
- Datas em ISO 8601 (qualquer precisão). Campo opcional ausente ou `null` têm o mesmo efeito, salvo indicação.

| Status | `code` | Quando |
| --- | --- | --- |
| 400 | `INVALID_JSON` | Corpo que não é JSON |
| 401 | `UNAUTHENTICATED` | Token ausente ou incorreto |
| 404 | `NOT_FOUND` | Rota ou método inexistente |
| 405 | `METHOD_NOT_ALLOWED` | Método HTTP diferente de POST nas rotas `/v1/*` |
| 413 | `PAYLOAD_TOO_LARGE` | Corpo acima de 64 MB |
| 422 | `VALIDATION_ERROR` | Corpo inválido: `details.fieldErrors = [{ path, message }]` |
| 500 | `INTERNAL` | Falha inesperada |
| 503 | `DATABASE_BUSY` | Banco sem conexão disponível |

Os demais códigos são os do original (`AppError`), citados em cada rota. Erros de banco seguem o filtro de exceções do original: `P2025` → 404 `NOT_FOUND`, `P2002` → 409 `CONFLICT`, `P2003` → 409 `IN_USE`.

### `GET /health`

Sem token. `200 { "status": "ok", "service": "engine", "uptimeSeconds": 12 }`.

## Relatórios e cálculos

### `POST /v1/reports/pdf` → `application/pdf`

Corpo: `{ title, subtitle?, office?, blocks: Block[] }`, o mesmo de `Reports::buildPdf`.

```
Block = { kind: 'heading', text }
      | { kind: 'text', text, muted? }
      | { kind: 'fields', items: [rótulo, valor|null][] }
      | { kind: 'record', items: [rótulo, valor|null][] }
      | { kind: 'table', columns: [{ header, width, align?: 'left'|'right' }], rows: string[][] }
      | { kind: 'spacer' } | { kind: 'pageBreak' }
```

### `POST /v1/calculations/pdf` → `application/pdf`

Corpo: `{ sheet, user }`. `user` é o nome em "Gerado por". `sheet` é o `Sheet` de `packages/shared/src/calc/presentation/sheet.ts`:

```
{ title, description, headerLines: string[],
  columns: [{ key, label, numeric }],     // key: seq|description|date|value|updatedValue|interest|interestPeriod|penalty|total
  rows: [{ seq, isFuture, isPayment, cells: { <key>: string }, memo: string[] }],
  totals: { description?, value?, updatedValue?, interest?, penalty?, total? },
  summary: [{ label, sign: ''|'(+)'|'(−)', value, emphasis: 'normal'|'subtotal'|'total' }],
  vertical?: [...], notes: string[] }
```

## Documentos

| Rota | Corpo | Resposta | Erros |
| --- | --- | --- | --- |
| `POST /v1/documents/docx/inspect` | `{ fileBase64 }` | `{ variables: string[], custom: string[] }` | 422 `VALIDATION_ERROR` em `file` com a mensagem do original (arquivo ilegível ou variável inválida) |
| `POST /v1/documents/docx/validate` | `{ fileBase64 }` | `{ ok: true }` (pacote Word passivo) | 422 `VALIDATION_ERROR` em `file` |
| `POST /v1/documents/docx/fill` | `{ templateBase64, values: { nome: valor }, logo?: { base64, extension: 'png'\|'jpeg'\|'gif' } }` | DOCX (`application/vnd.openxmlformats-officedocument.wordprocessingml.document`) | 422 `INVALID_TEMPLATE` |
| `POST /v1/documents/docx/pdf` | `{ fileBase64 }` | `application/pdf` (LibreOffice) | 422 `INVALID_DOCUMENT`, `PDF_UNAVAILABLE`, `PDF_CONVERSION_FAILED`; 429 `RATE_LIMITED` (duas conversões em andamento) |
| `POST /v1/documents/capabilities` | `{}` | `{ pdf: boolean }` | |
| `POST /v1/documents/html/pdf` | `{ html, title }` (HTML já sanitizado) | `application/pdf` | |
| `POST /v1/documents/html/docx` | `{ html, title }` | DOCX | |

## Assinatura

Funções puras de `modules/signatures`. Consultas, cadeia de evidências no banco, armazenamento, e-mails e selo PAdES ficam no Laravel; o selo chama `services/pades` diretamente.

| Rota | Corpo | Resposta | Origem |
| --- | --- | --- | --- |
| `POST /v1/signatures/prepare` | `{ fileBase64, name }` (`.pdf` ou `.docx`) | `{ pdfBase64, pages: [{ w, h }] }` | `prepareSignaturePdf`. 422 `SIGNATURE_INVALID` |
| `POST /v1/signatures/sanitize` | `{ pdfBase64 }` | `{ pdfBase64, pages }` | `sanitizePdf` |
| `POST /v1/signatures/combine` | `{ filesBase64: string[] }` | `application/pdf` | `combinePreparedPdfs` |
| `POST /v1/signatures/pages` | `{ pdfBase64 }` | `{ pages }` | `openPdf` + `pageSizes` |
| `POST /v1/signatures/compose` | `{ preparedBase64, input: ComposeInput, maxBytes? }` | `application/pdf` | `composeSignatureDocument`; 422 `SIGNATURE_COMPOSE_FAILED` com a mensagem da falha |
| `POST /v1/signatures/report` | `{ input: ComposeInput }` | `application/pdf` | `composeSignatureReport` |
| `POST /v1/signatures/id-document/analyze` | `{ imageBase64 }` | `IdDocumentAnalysis` | `analyzeIdPhoto` (OCR + rosto). 502 `UPSTREAM_ERROR` |
| `POST /v1/signatures/id-document/problem` | `{ analysis, side: 'FRONT'\|'BACK', expectedCpf? }` | `{ problem: string\|null }` | `idPhotoProblem` |
| `POST /v1/signatures/id-document/classify` | `{ text }` | `{ kind, keywords, cpfs, mrz, strong, score, words }` | `classifyIdText` |
| `POST /v1/signatures/image/decode` | `{ data: 'data:image/png;base64,...', photo? }` | `{ base64, mimeType, size }` | `decodeImage`. 422 `IMAGE_INVALID` |
| `POST /v1/signatures/png/validate` | `{ imagesBase64: string[] }` | `{ valid: boolean }` | `embedPng` de `signing.service` (`sign` e `photo`); a mensagem de erro é do Laravel |
| `POST /v1/signatures/auth-points` | `{ signer: { delivery, codeVerifiedAt?, birthDate?, cpf?, idPhotos?, signatureImageSha256?, signedLocationStatus? } }` | `{ points: string[] }` | `authPoints` |
| `POST /v1/signatures/evidence/build` | `{ envelopeId, seq, type, actor?, occurredAt?, prevHash?, payload?, ip?, userAgent? }` | `{ payload, ip, userAgent, occurredAt, prevHash, hash }`: `payload` é o JSON canônico a gravar; sem `prevHash`, usa o hash de gênese | `appendEvidence`, sem o banco |
| `POST /v1/signatures/evidence/verify` | `{ envelopeId, events: [{ seq, type, actor, payload, occurredAt, prevHash, hash }] }` | `{ intact: boolean, brokenSeq: number\|null }` | `verifyChain` |
| `POST /v1/signatures/evidence/log` | `{ evidences: [{ type, text, actor, ip, payload, occurredAt }], publicCode, originalSha256?, signers: [{ id, name, email }], operators: { userId: email }, authPoints: { signerId: string[] } }` | `{ events: [{ at, message }] }` | `evidenceLog` |

`ComposeInput` (campos do `compose.ts`; datas em ISO, imagens em base64 ou `null`):

```
{ envelopeId, title, publicCode, officeName, createdAt, sentAt, completedAt,
  originalSha256, preparedSha256, presentedSha256?,
  documents?: [{ title, publicCode, originalSha256, preparedSha256 }],
  sequential, chainIntact, verifyUrl,
  seal: { level, holder, icpBrasil, isTest, tsa },
  events: [{ at, message }],
  fields: [{ signerIndex, type, page, x, y, w, h, value }],
  signers: [{ name, email, cpf, birthDate?, status, delivery, group, viewedAt, signedAt, refusedAt, refusalReason,
              signedIp, signedUserAgent, consentSha256, consentVersion?, signedLocationStatus?, signedLatitude?,
              signedLongitude?, signedLocationAccuracy?, codeVerifiedAt, signatureImage, signatureImageSha256,
              initialsImage, initialsImageSha256, requireIdPhotos,
              idPhotos: [{ side: 'FRONT'|'BACK', sha256, uploadedAt, image?, reduced? }],
              geo?: { address?, map? } }] }
```

## PDFs simples e imagens

| Rota | Corpo | Resposta |
| --- | --- | --- |
| `POST /v1/pdf/efi-receipt` | `{ line, officeName, accountName }`; `line` = `{ sourceLabel, statusLabel, amount, dateOnly, date, occurredAt, direction: 'IN'\|'OUT', counterpartName, counterpartDoc, counterpartBank, description, endToEndId, txid, chargeId }` | `application/pdf` |
| `POST /v1/pdf/boletos` | `{ items: ({ id, pdfBase64 } \| { id, simulated: { payment: { id, value, dueDate, description? }, customer, line } })[] }`, na ordem do arquivo final | `{ pdfBase64, failed: string[] }`. 422 `BOLETO_UNAVAILABLE` sem nenhuma página |
| `POST /v1/images/assistant-photo` | `{ imageBase64 }` | `image/webp` 256×256. 422 `VALIDATION_ERROR` em `file` |

Em `/v1/pdf/boletos`, o Laravel consulta o provedor e baixa os PDFs; item que falhar ao baixar entra no `failed` do Laravel, e o que falhar ao ser lido volta no `failed` da resposta.

## Conectores judiciais

Código de `modules/search-api` rodando aqui, com o Prisma administrativo (`DATABASE_ADMIN_URL`) e a mesma chave e formato de criptografia (`v1:`). O esquema pertence ao Laravel (sem migrations). Sem credenciais, nenhuma fonte produz resultado fictício.

Todas as rotas aceitam `context`, usado no `Ctx` do original (`Ctx.tenantId()`, auditoria, limites):

```json
{ "context": { "tenantId": "...", "userId": "...", "requestId": "...", "ip": "...", "userAgent": "...", "platformRole": "SUPER_ADMIN" } }
```

`context.tenantId` é obrigatório em `/v1/court/provider/*` (cota do JUS.BR e consultas por escritório). Campos ausentes ficam ausentes no `Ctx`; um cron sem escritório não envia `tenantId`.

Tempo das chamadas: passe um `timeout` alto no `EngineClient` (busca por OAB e jobs podem levar vários minutos). Se o cliente desistir da conexão, as rotas de busca param no próximo ponto de checagem.

### `POST /v1/court/provider/<método>` (`RealCourtDataProvider`)

| Método | Corpo | Resposta |
| --- | --- | --- |
| `searchByCnj` | `{ context, cnj, courtCode?, options? }` | `{ result: CourtLawsuit \| null }` |
| `searchByOab` | `{ context, oabNumber, uf, courtCode?, since?, options?, stream? }` | `{ result: CourtLawsuit[] }` |
| `fetchMovements` | `{ context, cnj, courtCode?, since?, options? }` | `{ result: CourtMovement[], snapshot: CourtLawsuit \| null }` |

`options` (`CourtSearchOptions`/`CourtCollectionOptions`, sem as funções): `idempotencyKey`, `selectedSource`, `modalityId`, `parameters`, `resumeSearchId`, `grade`, `automatic`. As funções do original foram trocadas assim:

- `assertActive`: `options.assertActive = { lawsuitMonitorId, attempt }` confere o `LawsuitMonitor` no banco a cada etapa e encerra com 409 `SEARCH_STOPPED`, como `assertSearchActive`.
- `onSnapshot`: a última capa volta em `snapshot`.
- `onResults` (lotes prontos de `searchByOab`): com `"stream": true`, a resposta é NDJSON (`application/x-ndjson`), uma linha por evento: `{"event":"results","lawsuits":[...]}`, e por último `{"event":"result","result":[...]}` ou `{"event":"error","error":{...}}`. Consumir com `Http::withOptions(['stream' => true])`. Sem `stream`, os lotes não são emitidos e o resultado completo vem no fim.
- `onAccepted`: não é chamado pelo provedor real.

Erros relevantes do original: 422 `SEARCH_NOT_CONFIGURED`, `SEARCH_INVALID`, `SEARCH_SOURCE_UNAVAILABLE`, `JUSBR_QUOTA`; 429 `COURT_CAPACITY`, `RATE_LIMITED`; 502 `UPSTREAM_ERROR`.

### `POST /v1/court/publications/<método>`

| Método | Corpo | Resposta |
| --- | --- | --- |
| `fetchNew` | `{ context?, search: { id, kind, name, oabNumber, oabUf, scope, states, courtCodes, personKind? }, since? }` | `{ result: RawPublication[] }` |
| `capture` | `{ context? }` | `{ result: { searches, added }, alerts: [{ userIds, input }] }` |

`alerts` são as notificações que a captura faria: o Laravel entrega com `AlertsService::notify($a['userIds'], $a['input'])`.

### `POST /v1/court/admin/<método>` (`SearchApiService`, painel API Buscas)

Corpo: `{ context, args: [...] }`, com os parâmetros do método do original, na mesma ordem. Resposta: `{ result: ... }`.

| Método | `args` |
| --- | --- |
| `availability`, `credentials`, `coverage`, `reference`, `catalog`, `weeklyOabRerun`, `testCaptcha`, `clearCaptcha`, `dailyRun` | `[]` |
| `overview`, `captcha` | `[period]` (`'24h'\|'7d'\|'30d'\|'all'`) |
| `detail` | `[slug, period]` |
| `events` | `[slug, page, limit]` |
| `captchaSolves` | `[page, limit]` |
| `saveCaptcha` | `[input]` |
| `saveCourt` | `[slug, input]` |
| `testCourt` | `[slug, grade?]` |
| `account` | `[slug, 'save'\|'delete'\|'test', input?]` |
| `source`, `testSource`, `removeSource`, `restart` | `[kind]` |
| `saveSource` | `[kind, input]` |
| `jobStatus` | `[id]`, de `dailyRun` |

`saveCaptcha`, `saveCourt`, `account` e `saveSource` validam `input` com os mesmos esquemas do `search-api.controller.ts`. `context.userId` é obrigatório nos métodos que auditam ou limitam por usuário (`saveCourt`, `testCourt`, `account`, `saveCaptcha`, `testCaptcha`, `saveSource`, `testSource`, `jobStatus`). `dailyRun` roda a lista diária em segundo plano, neste processo; o estado de `jobStatus` fica em memória.

### `POST /v1/court/jobs/<nome>` (crons `searchApi.*`)

Corpo: `{ context?, data? }`. Resposta: `{ result, alerts }` (`alerts` como em `capture`). Quem agenda é o Laravel, no fuso `America/Sao_Paulo`:

| Job | Cron | Efeito |
| --- | --- | --- |
| `searchApi.sessions` | `* * * * *` | Mantém as sessões do JUS.BR e dos tribunais |
| `searchApi.captcha.balance` | `0 */6 * * *` | Confere o saldo do provedor de CAPTCHA |
| `searchApi.dailyList` | `35 * * * *` | Lê a lista diária do CNJ |
| `searchApi.probes` | `0 4 * * 1` | Testa os conectores ativos |
| `searchApi.datajud.enrich` | `0 */8 * * *` | Completa capas pelo DataJud. **Antes**, o Laravel reconcilia as cotas com `monitoringQuota`, que aqui não faz nada |
| `searchApi.metrics` | `15 3 * * *` | Grava métricas diárias |
| `searchApi.cleanup` | `30 3 * * *` | Limpa eventos antigos |
| `searchApi.publications` | `0 */2 * * *` | Captura publicações no DJEN; devolve `alerts` |

## Terminal do Super Admin (`src/modules/terminal`)

Parte WebSocket e SSH de `apps/api/src/modules/ops/cli.service.ts` (dependências `ws` e `ssh2`). Abas, tickets e imagens são
rotas do Laravel (`App\Modules\Ops\OpsCliService`); o nginx envia `/api/v1/superadmin/ops/cli/socket` para cá.

- **Upgrade** em `/api/v1/superadmin/ops/cli/socket` (sem `ENGINE_TOKEN`; a autorização é a do original): origem igual a
  `APP_URL`, allowlist `security.superadminIpAllowlist` com o IP do primeiro salto não confiável, subprotocolos
  `orvya-cli` e `ticket.<64 hex>`. O ticket é lido com `GETDEL` em `ops:cli:ticket:<ticket>` (prefixo `REDIS_KEY_PREFIX`,
  igual ao do Laravel), com o JSON `{ context: { userId, sessionId, platformRole, platformAreas, isPrimarySuperAdmin,
  requestId, ip, userAgent, ... }, tabId }` gravado pelo Laravel por 30 s. O cookie `orvya_sid` precisa corresponder a
  `context.sessionId` (sha256), a sessão é conferida no banco (mesma regra de `canPlatformStream` com `platform.ops.write`)
  e a aba precisa existir e estar aberta. Qualquer falha: `403` sem abrir o WebSocket.
- **Mensagens** `{type:'input',data}` e `{type:'resize',cols,rows}`; saídas `ready`, `output` (base64) e `closed`. Limites
  de 30 min por conexão, 10 min de inatividade, revalidação da sessão a cada 10 s e `CLI_MAX_CONNECTIONS` por usuário
  (reservas no Redis em `ops:cli:active:<userId>`).
- **`POST /v1/terminal/status`** → `{ ok: true }`, ou `503 CLI_NOT_CONFIGURED` quando o terminal está desativado.
- **`POST /v1/terminal/exec`** `{ command, inputBase64? }` → `{ outputBase64 }`. Canal SSH sem PTY; só aceita os comandos fixos
  dos helpers (`orvya-cli-close`, `orvya-cli-upload`, `orvya-cli-image`, `orvya-app-version-check`, `orvya-app-version-start`),
  e falha do SSH vira `502 UPSTREAM_ERROR`.

Configuração: `CLI_SSH_CONFIG` aponta para o JSON `{ host, port, privateKeyPath, hostFingerprint }` criado por
`infra/scripts/install-cli.sh`. Variável vazia, arquivo ou chave ausente: terminal desativado, como no original. Para usar,
monte o arquivo e a chave no contêiner `engine`. Os testes (`src/modules/terminal/terminal.test.ts`) não abrem SSH.

## Build e desenvolvimento

- Imagem: `infra/docker/engine.Dockerfile` (contexto na raiz de `orvya-php`). O lockfile é `package-lock.json`.
- `npm run build` (esbuild) gera `dist/main.js`; `@orvya/shared` entra no bundle a partir de `frontend/packages/shared`. `flat.json` é gerado de `frontend/packages/tokens` no build da imagem.
- Bibliotecas pesadas carregam na primeira chamada do seu grupo de rotas: `sharp`, Tesseract e ONNX, como no original, e o Prisma só com `/v1/court/*`.
- `npm test` (vitest) e `npm run typecheck` rodam na imagem de build: `docker build --target build -f infra/docker/engine.Dockerfile -t orvya-engine-build .`.
- `src/` segue a organização de `apps/api/src` do original. Arquivos copiados sem alteração ficam nos mesmos caminhos; os demais estão descritos no topo de cada arquivo.
