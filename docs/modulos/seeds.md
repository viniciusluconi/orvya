# Seeds de demonstração e desenvolvimento

## Origem → novo

| Original (`apps/api/src/seed`) | Laravel (`backend/database/seeders`) |
| --- | --- |
| `development.ts` | `DevelopmentSeeder.php` (chamado por `orvya:setup` fora de produção) |
| `demo.ts` (+ `rng` mulberry32) | `DemoSeeder.php`; gerador em `Demo/DemoContext.php` |
| `demo/types.ts` | `Demo/DemoContext.php` |
| `demo/contacts.ts` | `Demo/DemoContacts.php` |
| `demo/matters.ts` (+ `seedEconomicIndexes`) | `Demo/DemoMatters.php` |
| `demo/consultations.ts` | `Demo/DemoConsultations.php` |
| `demo/activities.ts` | `Demo/DemoActivities.php` |
| `demo/documents.ts` | `Demo/DemoDocuments.php` |
| `demo/billing.ts` | `Demo/DemoBilling.php` |
| `demo/financial.ts` | `Demo/DemoFinancial.php` |
| `demo/publications.ts` | `Demo/DemoPublications.php` |
| `global.ts`, `courts.ts` | `GlobalSeeder.php` (já existia) |

Escritórios criados com `TenantsService::createStandalone` (assinatura, vínculo do titular e provisionamento). Títulos de tarefa com `TaskTitle::registerTaskTitle`, senhas com `AuthService::hashPassword`, preferências com `AuthService::defaultPreferences`, buscas com `MockCourtDataProvider`, documentos padrão com `TemplatesSeed`/`TemplatesService` e `Sanitize::cleanHtml`, faturas com `Money::computeRetentions` e `BillingUtil`. As etapas de cada escritório rodam em `Ctx::runAsTenant` na conexão `pgsql` (RLS, como `prisma.forTenant`); o restante usa `::admin()` como `prisma.admin`. O gerador mulberry32 foi conferido contra o Node: mesmos valores nos 2000 primeiros sorteios da semente 20261026.

## Perfis (`config('orvya.dev_data_profile')`, env `DEV_DATA_PROFILE`)

- `rich` (padrão): escala 4 no seed demo, 32 alertas por membro.
- `standard`: escala 1, 8 alertas por membro.
- `empty`: só catálogos globais e marcador; a instalação fica pendente em `/install`.

Contas: `coordenador@`, `autonomo@`, `supervisionado@`, `colaborador@`, `cliente@`, `convidado@` (INVITED), `inativo@` (INACTIVE) em `silva.demo` e `oliveira.demo`, mais `superadmin@orvya.demo`. Senha: `config('orvya.demo_password')`. A instalação fica concluída, exceto no perfil `empty`.

## Contagens reais (perfil rich, banco recriado, 09/11/2026)

`Desenvolvimento preparado: {"offices":8,"users":15,"contacts":320,"matters":200,"activities":504,"consultations":80,"documents":50,"financialEntries":351,"publications":120,"alerts":288}`

Todas iguais à tabela de `DESENVOLVIMENTO.md`, exceto `financialEntries`: 351 contra 354. Os sorteios do financeiro vêm depois das atividades, e o status das atividades depende de a data já ter passado. Com isso a sequência sorteada, e portanto o volume, muda conforme o dia, também no original. Faturas: 3 por escritório.

## Idempotência

Marcador `GlobalSetting` `development.seed` (`version`, `profile`, `counts`). Com mesma versão e perfil, a segunda execução de `setup` imprimiu `Dados fictícios já preparados; alterações locais preservadas.` (3 ms) e não gravou nada. Com outro perfil ou versão (`DEV_SEED_VERSION`), ela falha pedindo a recriação do volume de dados de desenvolvimento, como o original. O seed demo também pula um escritório que já tenha contatos, e as contas `cliente@`, `convidado@` e `inativo@` usam upsert sem atualização.

## Validação executada

- `docker compose --project-directory orvya-php run --rm setup` com o volume `orvya-php_pgdata` recriado: concluiu com as contagens acima. Rodado de novo, ficou idempotente.
- `orvya_test` recriado depois com `orvya:test-db` ("orvya_test pronto").
- Login real em `POST /api/v1/auth/login`, com CSRF de `GET /api/v1/auth/csrf`:
  - `coordenador@silva.demo` → 200 (`/app/workspace`).
  - `superadmin@orvya.demo` → 200.
  - `GET /api/v1/contacts` → 200, total 160.
  - Não existe `GET /api/v1/matters`, nem no original: a listagem é `POST /api/v1/matters/search` → 200, total 89 (filtro padrão da busca).

## Divergências

- Guarda de ambiente: o original exigia `NODE_ENV=development` e um banco `orvya_dev*`. Aqui o seed recusa `production`, `testing` e bancos `*_test`; o banco de desenvolvimento do Docker se chama `orvya`.
- PDF do relatório: `Reports::buildPdf` (serviço engine). Se o engine não responder, grava um PDF mínimo próprio, em vez de falhar.
- O PHP não tem `createMany` aninhado: checklists, comentários, participantes, colunas, passos e membros de equipe são gravados logo depois do registro principal. A ordem dos sorteios é a mesma.
- `toFixed(8)` da série IPCA virou `number_format`. Em casos raros de empate, o 8º dígito pode diferir.
- Consultas sem `orderBy` no original (órgãos em `courts.find`, `groupBy` de honorários, partes) seguem a ordem natural do PostgreSQL, como lá.
