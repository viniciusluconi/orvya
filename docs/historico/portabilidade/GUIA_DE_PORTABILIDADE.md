# Guia de portabilidade NestJS/Prisma → Laravel

Regras obrigatórias para portar um módulo de `orvya-main/apps/api` para `orvya-php/backend`. O objetivo é equivalência funcional: mesma rota, mesmo JSON, mesmas regras, mesmas mensagens em pt-BR.

**Exemplo completo e testado:** `backend/app/Modules/Contacts/` e `backend/tests/Feature/ContactsTest.php`. Em caso de dúvida, siga esse módulo.

## 1. Limites do trabalho

- `orvya-main/` é somente leitura. Não crie, edite, mova ou apague nada lá, nem rode instalações ou comandos nele.
- Sem Git: não rode `git`, não crie branches nem commits.
- Altere apenas os diretórios do seu módulo (`backend/app/Modules/<Modulo>/`, `backend/tests/Feature/<Modulo>*`) e `docs/modulos/<modulo>.md`. Precisou mudar `app/Core`, `app/Models`, `bootstrap`, `config`, `docker-compose*`: aplique a menor alteração retrocompatível e registre no relatório final.
- `app/Models` é gerado: rode `node scripts/tools/generate-models.mjs` em vez de editar.
- Não invente funcionalidade. Reproduza o código, inclusive defeitos com efeito visível; registre o que parecer defeito em `docs/modulos/<modulo>.md`, sem corrigir por conta própria.
- Sem credenciais reais nem chamadas a serviços externos de produção durante testes.

## 2. Estrutura

| Original | Laravel |
| --- | --- |
| `modules/<m>/<x>.controller.ts` | `app/Modules/<M>/<X>Controller.php` |
| `modules/<m>/<x>.service.ts` (classe `FooService`) | `app/Modules/<M>/FooService.php`, **mesmo nome de classe** |
| funções utilitárias (`foo-utils.ts`) | classe `final` com métodos estáticos (`FooUtils`) |
| schemas `packages/shared/src/schemas/<m>.ts` | `app/Modules/<M>/Schemas.php` (métodos estáticos que devolvem `Schema`) |
| `packages/shared/src/*.ts` (regras) | `app/Core/Shared/*.php`, se ainda não existir |
| rotas | `app/Modules/<M>/routes.php` |
| `<m>.module.ts` (registro de jobs, bindings) | `app/Modules/<M>/<M>Module.php` (ServiceProvider, carregado automaticamente) |

Nomes de métodos e parâmetros são mantidos em camelCase, como no TypeScript. Outros módulos chamam seu código por esses nomes: `app(PlanLimitsService::class)->assert('maxUsers')`, e um módulo ainda não portado é chamado pelo nome que terá. Injeção de dependência no construtor, como em Contatos.

## 3. Controllers e rotas

```php
#[RequireOffice('financial.access')]            // no método ou na classe; o método prevalece
class ExpensesController extends Controller {
    public function __construct(private ExpensesService $svc) {}
    #[HttpCode(200)]                            // sem o atributo: POST 201, demais 200
    public function close(string $id) { return $this->svc->close($id, $this->body(Schemas::close())); }
}
```

| Decorator NestJS | PHP |
| --- | --- |
| `@Public()` | `#[PublicRoute]` |
| `@NoTenant()` / `@DuringInstall()` / `@SkipCsrf()` | `#[NoTenant]` / `#[DuringInstall]` / `#[SkipCsrf]` |
| `@RequireOffice(a)` | `#[RequireOffice('a')]` |
| `@RequirePlatform(p)` / `@RequirePlatformAreas(...)` | `#[RequirePlatform('p')]` / `#[RequirePlatformAreas('X', 'Y')]` |
| `@AllowReadOnly()` / `@AllowImpersonationWrite()` | `#[AllowReadOnly]` / `#[AllowImpersonationWrite]` |
| `@PortalRoute()` / `@AnySession()` | `#[PortalRoute]` / `#[AnySession]` |
| `@HttpCode(n)` | `#[HttpCode(n)]` |
| `@Body(zp(s))` | `$this->body(Schemas::s())` |
| `@Query(zp(s))` | `$this->query(Schemas::s())` |
| `@Param('x', zp(s))` | `$this->param(Schemas::s(), $x)` |
| `@Body() b` sem schema | `Controller::rawBody(request())` |
| `@Headers('x')` | `$request->header('x')` |
| `FileInterceptor('file', {limits})` | `$this->uploaded('file', $maxBytes)` (já recusa outro campo com 400 "Unexpected field") |
| `FilesInterceptor('files', n)` / `FileFieldsInterceptor([...])` | `UploadFile::expect($request, ['files' => n, ...])` antes de `UploadFile::many(...)`; `AnyFilesInterceptor`: `Files::anyFiles(...)`, sem `expect` |
| `@Req() req` | `Illuminate\Http\Request $request` no método |
| `@Res() res` + `sendFile` | `return Http::sendFile($buffer, $nome, Http::XLSX);` |

- O guard é global (`AuthGuard`). Rota sem atributos exige sessão e escritório ativo; mantenha exatamente os decorators do original.
- `routes.php`: `Route::get('contacts/{id}', [C::class, 'get']);`, sem o prefixo `/api/v1`. **Mantenha a ordem do controller**: rota fixa antes de `{id}` quando for assim no original.
- O inventário `docs/historico/portabilidade/inventario/rotas.json` lista método, caminho, flags e schemas de cada rota. A cobertura é conferida automaticamente contra ele.
- Multipart no PHP: campo repetido mantém só o último valor, e ponto no nome vira sublinhado (`files.1` → `files_1`). O cliente HTTP da interface (`frontend/apps/web/src/lib/api.ts`) já envia campos repetidos como `nome[]`; no backend leia a lista com `UploadFile::many($request, 'files', ...)` e aceite o nome com sublinhado onde o original usa ponto.
- Controller enxuto: só valida e delega ao service.
- Resposta: arrays e Models viram JSON. `null` vira corpo vazio. Objeto JSON vazio precisa ser `new \stdClass` (ou `Js::obj($v)`); `[]` em PHP sai como array.
- SSE: `StreamedResponse` com `Content-Type: text/event-stream; charset=utf-8`, `Cache-Control: no-cache`, `X-Accel-Buffering: no`; dê `Db` `disconnect` antes do laço. O nginx envia ao relay de tempo real (`services/realtime`) o caminho `events/stream`, com o stream PHP do pool `app:9001` como reserva; as rotas de SSE do Ops e do assistente (Otto) saíram com os módulos.

## 4. Banco

| Prisma | Laravel |
| --- | --- |
| `this.prisma.db.x` (escritório + RLS) | `X::query()` (filtra e preenche `tenantId`) |
| `this.prisma.admin.x` (BYPASSRLS) | `X::admin()` |
| `this.prisma.tx(async tx => ...)` | `Db::tx(fn () => ...)`; dentro dele `X::query()` usa a mesma conexão |
| `this.prisma.admin.$transaction(...)` | `Db::adminTx(fn () => ...)`; dentro dele use `X::admin()` |
| `tx.$queryRaw` / `$executeRaw` | `Db::app()->select/update/delete/statement($sql, $bindings)`, ou `Db::admin()` |
| `findUnique` / `findFirst` | `->find($id)` / `->where(...)->first()` |
| `findFirstOrThrow` / `update` em id inexistente | `->firstOrFail()` / `->findOrFail()`: vira 404 (`P2025`) |
| `findMany({ where, orderBy, take, skip, select })` | `->where()->orderBy()->limit()->offset()->get([...])` |
| `create({ data })` | `X::query()->create([...])`, `X::admin()->create([...])` |
| `createMany` | `X::insertRows($rows)` (aplica casts, ids e timestamps); 2º arg. `'admin'` para o papel admin; 3º `true` = skipDuplicates |
| `upsert` | `X::upsertOne($whereUnico, $create, $update, 'admin'|null)`, atômico, devolve a linha |
| `update({ where:{id}, data })` | `$model->update([...])` (a instância reflete o banco via RETURNING) |
| `updateMany` / `deleteMany` | `->update([...])` / `->delete()`, que devolvem a contagem |
| `{ increment: 1 }` | `DB::raw('"version" + 1')` em `update`, ou `$model->increment('version')` |
| `count` / `aggregate _sum` | `->count()` / `->sum('coluna')` (string: converta) |
| `groupBy` | `->select('x', DB::raw('count(*) as n'))->groupBy('x')` |
| `include: { rel: true }` | `->with('rel')`; a chave no JSON segue o nome da relação no schema |
| `select` em relação | `->with('rel:id,titulo')` (sempre com a chave da relação) |
| `_count` | `->withCount('rel')`, ou `withCount(['rel as x' => fn ($q) => ...])` |
| `some` / `none` / `every` | `whereHas` / `whereDoesntHave` / `whereDoesntHave(... negação)` |
| `OR` / `AND` / `NOT` | `where(fn ($q) => ...)`, `orWhere`, `whereNot` |
| `in` / `notIn` | `whereIn` / `whereNotIn` |
| `contains` + `mode:'insensitive'` | `where('c', 'ilike', '%'.Db::likeEscape($t).'%')` |
| array `has` / `hasSome` | `whereRaw('? = ANY("c")', [$v])` / `whereRaw('"c" && ?::text[]', [Db::arrayParam($l)])` |
| `Prisma.DbNull` / `JsonNull` | `null` |

- Tabelas sem `tenantId` escopado ou revogadas para o papel de runtime (User para escrita, Session, Subscription, GlobalSetting, Plan...) usam `::admin()`, exatamente onde o original usa `prisma.admin`. `User` no papel app só permite ler `id, name, email, nickname, lastLoginAt`: selecione colunas.
- Nomes de coluna são camelCase e quoted no SQL cru (`"createdAt"`). Em SQL cru, booleano é `'true'`/`'false'` e lista é `= ANY(?::text[])` com `Db::arrayParam()`.
- `whereHas` e `with` usam a conexão do model pai, inclusive `admin`.
- Sempre `Db::tx` onde o original usa `tx()`: o RLS com escrita e a atomicidade dependem disso.
- Auditoria dentro de transação de escritório: `$this->audit->log([...], 'pgsql')`. Fora dela ou em `adminTx`: sem o 2º argumento.
- Casts prontos: datas viram `Carbon` (UTC), Decimal vira string sem zeros à direita, BigInt vira string (use `(int)` para número), Json vira array (objeto vazio = `stdClass`), arrays do banco viram `list`.
- Datas: instantes em UTC; `@db.Date` chega como meia-noite UTC. `new Date('2026-01-01T00:00:00.000Z')` → `Carbon::parse(...)->utc()`. `Date.now()` → `Js::now()`. Resposta em ISO com milissegundos sai automaticamente.
- Filtros reutilizáveis devolvem `Closure` para `->where($filtro)`, como `ActivityUtils::visibleMatterWhere`.
- Em erros de unicidade capturados no original (`P2002`), capture `Illuminate\Database\UniqueConstraintViolationException`. FK (`P2003`): `QueryException` com código `23503`.

## 5. Validação (`App\Core\Validation\Z`)

Porte os schemas linha a linha: o `Z` tem a mesma semântica do Zod 4 (defaults, transformações, remoção de chaves desconhecidas, coerção, mensagens e padrão `{ path, message }`). O validador do Laravel não transforma valores e mudaria o dado gravado.

| Zod | Z |
| --- | --- |
| `z.string({ error: 'x' })` | `Z::string('x')` |
| `z.coerce.number()` | `Z::coerceNumber()` |
| `z.enum([...], { error })` | `Z::enum([...], 'x')` |
| `z.object({...})` | `Z::object([...])` |
| `.min(1, 'x')`, `.trim()`, `.max`, `.regex('/.../')`, `.email('x')`, `.int()`, `.positive()` | mesmos nomes; regex com delimitadores |
| `.optional()`, `.nullable()`, `.nullish()`, `.default(v)` | mesmos nomes |
| `.transform((v) => ...)` | `->transform(static fn ($v) => ...)`; ausente chega `null`; devolva `Z::undefined()` para omitir a chave |
| `.refine(fn, 'msg')`, `{ path, message }` | `->refine($fn, 'msg')`, `['path' => [...], 'message' => '...']` |
| `.superRefine((v, ctx) => ctx.addIssue({...}))` | `->superRefine(static function ($v, $ctx) { $ctx->addIssue(['message' => ..., 'path' => [...]]); })` |
| `z.union` / `.or` / `z.discriminatedUnion('k', [...])` | `Z::union([...])` / `->or($x)` / `Z::discriminatedUnion('k', [...])` |
| `z.record(z.string(), v)` | `Z::record(Z::string(), $v)` |
| `z.preprocess(fn, s)` | `Z::preprocess($fn, $s)` |
| `.strict()`, `.passthrough()`, `.extend`, `.pick(['a'])`, `.omit(['a'])`, `.partial()` | mesmos nomes (pick/omit recebem lista) |

Exceção deliberada (revisão funcional, REV-024): as mensagens **padrão** (sem mensagem no esquema) saem em português (`Core/Validation/Messages.php`), não nas do zod em inglês. Códigos e caminhos continuam os do zod. Corpo JSON chega à validação com `{}` e `[]` distintos (`JsonShape`), como o zod os recebe.

Helpers de `schemas/common.ts` estão em `App\Core\Shared\Schemas\Common` (`optStr`, `isoDate`, `money`, `email`, `listQuery`, `partialObject`...). Campo ausente fica ausente no array resultante: use `$q['x'] ?? null` e `array_key_exists` onde o original distingue `undefined`.

## 6. Diferenças de linguagem que quebram regras

- **Verdade**: `v ? a : b` e `||` em JS tratam `"0"` e `[]` como verdadeiros; em PHP são falsos. Use `Js::truthy($v)`.
- `??` só cobre null/ausente, como em JS; `x || y` costuma virar `Js::truthy($x) ? $x : $y`.
- `Number(x)` → `Js::number($x)`. `Math.round` → `Money::round` (metade para cima). `toFixed(2)` → `Js::toFixed($v, 2)` (arredonda o valor binário exato, como o JS; `number_format` arredonda o decimal aproximado e diverge em 1.005).
- Dinheiro: use centavos inteiros ou `bcmath`, como o original faz com `Decimal`.
- `str.length` e `slice` contam UTF-16: para reproduzir `length` em regra de negócio, `Js::length`. Os limites `min`/`max`/`length` do zod 4.6.7 contam code points, e o `Schema` já os aplica assim (`mb_strlen`).
- `new Date(s)` com data possivelmente inválida → `Js::date($s)` (null onde o JS daria `Invalid Date`); `Carbon::parse` lança exceção e vira 500.
- `z.string().url()` usa o parser WHATWG; o `Schema` reproduz com `App\Core\Support\WhatwgUrl::canParse`.
- Regex: em PHP `$` casa antes de `\n` final; use o modificador `D` quando o original ancora com `$`. Unicode exige `u`.
- `array_filter` mantém chaves: `array_values` antes de responder como lista. `array_unique` idem.
- Chaves numéricas em arrays PHP viram inteiros; um objeto `{ "1": ... }` pode virar lista em JSON se as chaves forem sequenciais.
- `in_array`/`array_search` sempre com `true` (estrito).
- `localeCompare` → `collator_compare`; `sort` em JS é estável, `usort` também.
- `Promise.all` vira chamadas sequenciais; preserve efeitos.
- Datas: nunca use o fuso do servidor; o app é UTC e o negócio é `America/Sao_Paulo` (ver `ActivityUtils`).
- `class Db` e `Facades\DB` colidem em nomes (PHP ignora maiúsculas): no mesmo arquivo importe com alias.

## 7. Serviços do núcleo

| Original | PHP |
| --- | --- |
| `Ctx.tenantId()`, `.userId()`, `.member()`, `.get()` | `Ctx::tenantId()`, `Ctx::userId()`, `Ctx::member()`, `Ctx::get()` |
| `Ctx.runAsTenant(id, fn, extra)`, `Ctx.asSystem(fn)` | mesmos nomes (estáticos) |
| `Errors.*` | `throw Errors::notFound(...)`, `Errors::rule(code, msg)`, `Errors::field(path, msg)`, `Errors::conflict`, `Errors::forbidden`, `Errors::planLimit`, `Errors::upstream`, `new AppError(status, code, msg, details)` |
| `Permissions.*` | `App\Core\Shared\Permissions::*`; registros aceitam Model ou array |
| `decodeCursor`, `toPage`, `adminPaging`, `parseSort` | `App\Core\Support\Pagination::*` |
| `AuditService.log` | `AuditService::log(array, ?connection)` |
| `SettingsService.get/set/remove/all/enc/dec` | mesmos nomes |
| `CryptoService.*` | `App\Core\Support\Crypto::*` (estático) |
| `RateLimitService.hit/reset/resetPrefix` | mesmos nomes |
| `StorageService.key/put/get/getBuffer/size/list/remove/ping/target` | mesmos nomes; `get()['body']` é stream PSR-7 |
| `EventsService.publish(userId, type, payload, tenantId?)` | mesmo nome |
| `SessionService.*` | mesmo nome; `create($request, $data, $deferCookie)`, sem `res` |
| `MailService.send/persist/enqueuePersisted/deliver/smtpSettings` | mesmos nomes; `persist($msg, 'pgsql', $dedupeKey)` para o commit da transação |
| `mailTemplate`, `mailLayout`, `mailCode`, `mailDetails`, `escapeHtml`, `mailText` | `App\Core\Services\MailTemplates::*` |
| `cleanHtml`, `plainText` | `App\Core\Support\Sanitize::*` |
| `buildXlsx` / `buildPdf` / `recordBlocks` / `fmtDate` / `fmtDateTime` / `fmtMoney` / `htmlToText` | `App\Core\Support\Reports::*` |
| `acceptRequestIntent(tx, key, op, input, fn)` | `RequestIntent::accept($key, $op, $input, $fn)` dentro de `Db::tx` |
| `visibleMatterSql`, `visibleMatterLinkSql`, `visibleActivitySql`, `visibleMatterLabel` | `App\Core\Support\MatterAccess::*` (SQL devolve `[$sql, $bindings]`) |
| `ipAllowed`, `ipInCidr`, `isInternalAddress` | `App\Core\Support\Network::*` |
| `validators`, `dates`, `money` de shared | `App\Core\Shared\Validators`, `Dates`, `Money` |

**Jobs.** No `<M>Module.php`, em `boot()`:

```php
$jobs = $this->app->make(JobsService::class);
$jobs->register('monitors.search', [MonitorsService::class, 'search']);      // handler recebe (array $data, JobHandle $job)
$jobs->cron('alerts.dailyDigest', '0 7 * * *', [ActivityJobsService::class, 'dailyDigestJob']);
```

`enqueue($name, $data, $opts)` aceita `jobId`, `attempts`, `backoff`, `delay`, `removeOnComplete`, `removeOnFail` e devolve `['id', 'name', 'data']`. `Jobs::status($id)`, `find($id)`, `forget($id)`, `runNow($name, $data)`, `records($state)`, `counts()`, `isPaused()`, `pause()`, `resume()`. `$job->updateProgress($n)`, `$job->attemptsMade`, `$job->maxAttempts`. Handlers rodam com `Ctx` de tenant e usuário restaurados, como no worker original.

**HTTP externo:** `Illuminate\Support\Facades\Http`, com timeout explícito. Em testes, `Http::fake()`. Para provedores simulados, siga a mesma condição do original (fora de produção e com a variável de simulação).

**Serviço Node (`services/engine`):** PDF com `pdfkit`/`pdf-lib`, DOCX com `docxtemplater`, LibreOffice e `sharp` ficam lá, sem acesso a regras de negócio. Em PHP use `App\Core\Services\EngineClient`: `json('/v1/...', $payload)` ou `binary('/v1/...', $payload)`. Binários em base64 no JSON. Rotas documentadas em `services/engine/README.md`.

## 8. Testes

- Porte os casos relevantes de `apps/api/test/<m>*.api.test.ts` e `*.test.ts` para `backend/tests/Feature/<M>Test.php`: caminho feliz, erro de validação, 404 de outro escritório, permissões, regras de negócio.
- Helpers em `tests/TestCase.php`: `createTenantWithOwner()`, `addMember($tenant, 'COLLABORATOR', $flags)`, `createSuperAdmin()`, `ApiClient` (`get/post/put/patch/del/upload`).
- Nunca trunque tabelas: dados sempre únicos (`self::uid()`).
- Execução (na pasta `C:\Users\vinic\Desktop\orvya`):

```
docker compose --project-directory orvya-php run --rm --no-deps setup php artisan test tests/Feature/NomeDoTeste.php
docker compose --project-directory orvya-php run --rm --no-deps setup php -l app/Modules/X/Arquivo.php
```

Rode só os testes do seu módulo, sempre por caminho de arquivo: `--filter` carrega toda a pasta e um arquivo de outro agente em edição derruba a execução. A máquina tem pouca memória: evite processos paralelos.

## 9. Documento do módulo e entrega

Crie `docs/modulos/<modulo>.md`, curto: tabela arquivo original → novo, rotas cobertas, critérios de conclusão, testes executados com resultado real e divergências ou pendências. Não declare equivalência sem teste. O relatório final deve dizer o que foi feito, o que testou, o que ficou faltando e quais arquivos fora do módulo foram alterados.
