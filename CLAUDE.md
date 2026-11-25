# Orvya — regras do repositório

SaaS de gestão de escritórios de advocacia, multiescritório. Domínio oficial: **orvya.net**. Este repositório é só o app (`app.orvya.net/app`, portal em `/portal`, Super Admin em `/superadmin`); o site e a central de ajuda ficam fora dele, na Hostinger, e usam só a API pública (`docs/modulos/site-externo.md`).

## Stack e onde fica cada coisa

- `backend/`: Laravel 13, PHP 8.4. Cada módulo em `app/Modules/<M>/` com `routes.php`, controller, service, `Schemas.php` e `<M>Module.php` (lista em `app/Core/Modules.php`). Núcleo compartilhado em `app/Core`.
- `frontend/`: monorepo pnpm. `apps/web` (React 19 + Vite: a SPA do app, do portal e do Super Admin; links para o site em `src/lib/siteLinks.ts`), `packages/ui` (design system), `packages/tokens`, `packages/shared` (schemas e regras também usados no navegador).
- `services/engine` (Node: PDF, DOCX, conectores judiciais), `services/realtime` (SSE), `services/court-browser` (Chromium).
- `infra/` (Dockerfiles, nginx, Postgres), `scripts/` (ambiente local, portões, agentes do servidor), `docs/` (documentação; o mapa está em `docs/README.md`).

## Banco de dados

- PostgreSQL com RLS por escritório. Consulta de escritório: `X::query()` (respeita o `app.tenant_id` do contexto). `X::admin()` só para o que não tem escopo de escritório, e sempre com `tenantId` explícito no filtro.
- Tabela nova com `tenantId` nasce com política de RLS e linha em `backend/database/sql/rls.sql`.
- Migrations só novas, em `backend/database/migrations` (nome com data maior que a última). **Nunca edite uma migration existente**: a que já entrou numa versão publicada não muda; crie outra.
- `backend/app/Models` é gerado: altere `backend/database/prisma/schema.prisma`, rode `node scripts/tools/generate-models.mjs` e repita a mudança em `services/engine/prisma/schema.prisma`.

## Código

- Validação com `App\Core\Validation\Z` (no estilo do zod), mensagens em português.
- Integração externa: credenciais cifradas em Super Admin › Integrações, chamada num serviço próprio, envio num job do Horizon com novas tentativas; a falha nunca interrompe cadastro, importação, prazo ou pagamento. O que é novo e externo nasce desligado por flag.
- Sem pixel, script de terceiros ou cookie que não seja necessário. Medição só pela URL e pelo servidor.
- Textos da interface, da ajuda, dos e-mails e dos commits em português do Brasil, com acentos.

## Modo desenvolvimento (padrão dos agentes nesta instalação)

- Altere só o que foi pedido, direto nesta instalação (o checkout atual, no branch em que ele estiver). Não crie branch nem worktree.
- Não rode testes, portões, builds, lint nem conferências visuais por conta própria; só quando o pedido mandar. Ajuste os testes afetados pela mudança, sem executá-los.
- Não faça commit nem push sem pedido.

## Portões (os mesmos do CI; só quando pedidos)

`scripts/checks.sh list` mostra: backend-style (Pint), backend-static (PHPStan), backend-tests (PHPUnit com Postgres + RLS, Redis e MinIO), frontend-types, frontend-lint, frontend-tests, frontend-build, services-tests e e2e-types. Rode no contêiner `review-checks` sobre um tar do checkout (README, seção Testes). **Testes nunca em SQLite.** Um teste não depende do que outro deixou no banco.

## O que não volta e o que não se mexe

- Recursos removidos não voltam sem decisão do dono: a assinatura própria, os certificados A1, o WhatsApp por escritório e as intimações individuais (`docs/modulos/descontinuados.md`), o assistente Otto, a aquisição com visitante em cookie e pixel, o Ops e as Redes Sociais (seção 3 do documento do porte).
- O ODSign é só uma integração (OAuth 2.0 + API v1 + webhooks em `app/Modules/Odsign`). Nada de texto, visual, infraestrutura ou credencial em comum com ele.
- Segredos só no `.env` (nunca versionado) e no Super Admin. Contas de demonstração nunca existem em servidor público (`DEMO_SEED=false`).
- Preço, plano, promoção, texto legal e domínio são decisões do dono: prepare e pergunte.

## Produção

A produção roda de uma cópia deste repositório no servidor, e o Super Admin pode commitar e publicar tudo o que estiver nessa pasta. No modo desenvolvimento, trabalhe direto nesta pasta (seção acima); esconda tela nova atrás de uma chave do `/auth/me` (`features.*`) até terminar. Ações no servidor de produção ou no demo são do dono: prepare e documente.

## Versões

Cada versão ganha uma entrada no `CHANGELOG.md` com as notas da versão (um campo só, curto e objetivo, uma alteração por linha), salva em Super Admin › Alterar versão antes do commit e do envio. Commits em português, no presente, um por tema ("Registra…", "Atualiza…", "Monitora…").
