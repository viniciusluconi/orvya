# Orvya: guia para quem mexe no código

Sistema para escritórios de advocacia, multiescritório. O [README](README.md) explica como instalar e testar; [docs/arquitetura.md](docs/arquitetura.md), as camadas; [docs/modulos/README.md](docs/modulos/README.md), o que há em cada módulo.

## Onde fica cada coisa

- `backend/`: Laravel 13, PHP 8.4. `app/Core` (contexto, RLS, permissões, filas, e-mail) e `app/Modules` (um por assunto, registrados em `app/Core/Modules.php`).
- `frontend/`: React 19, Vite e TypeScript. `apps/web` (app, portal e Super Admin), `packages/ui`, `packages/shared` (esquemas, datas, cálculos) e `packages/tokens` (cores e medidas).
- `services/`: `engine` (PDF, DOCX, tribunais), `court-browser` e `realtime`.
- `infra/`, `scripts/`, `tests/e2e` (Playwright) e `site/` (tema do WordPress do orvya.net).

## Regras gerais

- Português do Brasil no código que a pessoa vê, nos comentários e nos commits (`fix(financeiro): ...`, `feat(processos): ...`). Na tela, sem "(s)", nome de fornecedor ou código técnico.
- Um assunto por commit, com o teste junto. Não afrouxe teste, regra de estilo ou lista de segurança só para passar.
- O repositório é público: nada de segredo, dado real, endereço de servidor ou descrição de falha aberta em código, commit ou pull request. Veja [SECURITY.md](SECURITY.md).
- Não edite o `CHANGELOG.md`: a publicação grava as notas da versão.
- A mesma API atende os apps de iPhone e Android já instalados: acrescente campos e rotas, não remova nem mude o tipo.
- As regras que existem em mais de um lugar mudam juntas: validação e datas (PHP, `packages/shared` e engine), `schema.prisma` (backend e engine), rotas e cabeçalhos do nginx (`default.conf` e `default.hmr.conf`).

## Verificação

`scripts/checks.sh list` mostra as verificações do CI. Com as dependências instaladas:

```bash
bash scripts/checks.sh backend-style           # Pint ("fix backend-style" corrige)
bash scripts/checks.sh backend-static          # PHPStan
bash scripts/checks.sh backend-tests Contacts  # PHPUnit pelo filtro; precisa dos serviços de teste
bash scripts/checks.sh frontend-types          # e frontend-lint, frontend-tests, frontend-build
bash scripts/checks.sh services-tests          # engine, realtime e court-browser
```

O README mostra como rodá-las no contêiner isolado. Antes de enviar, rode pelo menos `backend-style`, `frontend-lint` e o `SchemasPrismaTest`.

## Fatos que evitam erro

- **Escritório:** `Model::query()` passa pelo RLS e filtra pelo escritório do contexto (`Ctx`). `Model::admin()` ignora o RLS: só com `tenantId` explícito ou em tarefa da plataforma. Em job não há `Ctx::member()`.
- **Permissão:** o atributo no método substitui o da classe, e muitas rotas conferem a permissão no serviço.
- **Banco:** migration nova é SQL em `backend/database/sql/migrations/<data_nome>/migration.sql`, só aditiva, porque voltar de versão não a desfaz. Repita a mudança em `backend/database/prisma/schema.prisma` e `services/engine/prisma/schema.prisma` e gere os models com `node scripts/tools/generate-models.mjs`. Tabela com `tenantId` exige política em `backend/database/sql/rls.sql`.
- **Datas:** `dueDate` e `publishedAt` são data pura à meia-noite UTC e nunca passam por fuso; `startAt` e `endAt` são instantes em UTC. As regras de negócio usam o fuso de São Paulo.
- **Dinheiro:** conta em centavos (`Core/Shared/Money.php`), texto decimal na API e `Decimal(14,2)` no banco. Nunca repita sozinho uma cobrança no cartão.
- **Vínculo novo** com contato, processo ou atendimento entra em cinco lugares: mescla, exclusão, restauração, expurgo e a lista do que segura o contato.
- **Assistente:** é o nome na tela; no código, nas rotas e nas tabelas ele se chama `captain`.
- **Planos:** o código compara `ESSENCIAL`, `PROFISSIONAL`, `BUSINESS` e `ENTERPRISE`; o nome e o preço que a pessoa vê vêm do catálogo (Super Admin › Planos).
- **Cores:** só pelos tokens; o `frontend-lint` recusa cor escrita à mão. Mudou `packages/tokens/tokens.json`? Rode `pnpm --filter @orvya/tokens sync:backend` em `frontend/`: é a cópia que os e-mails usam.
