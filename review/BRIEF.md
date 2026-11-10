# Briefing comum da revisão funcional do Orvya (Laravel/PHP)

Você é um revisor sênior. Objetivo: descobrir **o que não funciona, funciona errado ou quebra o contrato** no Orvya reconstruído em Laravel 13 / PHP 8.4 (`/root/orvya-php`) a partir da API Node original (`/root/orvya`, **somente leitura**). Não é revisão de estilo. Escreva tudo em Português Brasil, com acentuação correta.

## Regras de segurança (inegociáveis)

- Este servidor também roda a **produção** (projeto Docker `orvya`, containers `orvya-api-1`, `orvya-web-1`, `orvya-worker-1`, `orvya-postgres-1`... e `rev-*`). **Nunca** pare, reinicie, faça `exec`, inspecione com escrita ou chame APIs de containers que não sejam `orvya-php-*`. Nunca chame a porta 7070. Não use `app.orvya.net` nem `orvya.net`.
- Use apenas `docker compose` a partir de `/root/orvya-php` (projeto `orvya-php`). Não rode `up`, `down`, `restart`, `rebuild`, `reset`, `build`.
- `/root/orvya` é o código original e é o checkout da produção: **só leia** (Read/grep). Não rode nada lá.
- **Não altere código do app** (`backend/`, `frontend/`, `services/`, `infra/`, `docs/`). Crie scripts e testes de diagnóstico apenas em `/root/orvya-php/review/<sua-area>/`. Testes PHP novos podem ser criados ali e executados copiando para o container? NÃO: o container monta `backend/`. Para testar com PHPUnit, crie o arquivo em `backend/tests/Feature/Review/<Area>ReviewTest.php` (pasta nova `Review/`, só sua), e liste-o no relatório. Não edite testes existentes.
- **Nenhuma chamada real a provedores externos** (Asaas, Efí, Google, tribunais, SMTP real, Banco Central etc.). Webhooks: simule com `curl` contra o demo local ou por teste PHPUnit.
- O servidor tem 4 CPUs compartilhadas com a produção. **Nunca rode a suíte completa** (`php artisan test` sem arquivo). Rode no máximo **um arquivo de teste por vez** (`docker compose exec -T app php artisan test tests/Feature/X.php`). Antes de algo pesado, rode `uptime`; se load > 6, espere/adie.
- No demo, pode criar dados (prefixe nomes/títulos com `REV-`). **Não** execute ações destrutivas ou de infraestrutura: exclusão de escritório, `office/maintenance/cleanup-*`, troca/transferência de banco (`superadmin/database/*` com escrita), qualquer escrita em `superadmin/ops/*` (Ops é somente leitura: nada de docker, terminal, operações, backups), install/reset. Não troque senhas das contas fictícias (se testar troca de senha, crie um usuário novo via convite/signup).
- Não exponha segredos do `.env` no relatório (mascare tokens).

## Ambiente

- Demo: `http://127.0.0.1:8088/api/v1` (nginx do orvya-php). Mailpit: `http://127.0.0.1:18025` (API `GET /api/v1/messages`, `GET /api/v1/message/{ID}`).
- Helper de sessão: `source /root/orvya-php/review/lib.sh` → `login <email>` (não use em pipe/subshell), `req METHOD /path [json]`, `as <email> METHOD /path [json]`, `anon METHOD /path [json]`, `sql "SELECT ..."` (só SELECT, banco do demo). Os cookies são Secure; o helper já trata.
- Contas (senha `Orvya-Dev-2026!`): `coordenador@silva.demo`, `autonomo@silva.demo`, `supervisionado@silva.demo`, `colaborador@silva.demo`, `coordenador@oliveira.demo` (2º escritório), `cliente@silva.demo` / `cliente@oliveira.demo` (portal), `superadmin@orvya.demo`. Tenants: Silva `cmw9u1jse4hwe07pfocpviihi`, Oliveira `cmw9u1uvz4jid07pfh6rtwygy`.
- Comandos: `docker compose exec -T app php artisan tinker --execute='...'` (só leitura de estado), `docker compose exec -T app php artisan test tests/Feature/X.php`.
- Mapa de rotas do Laravel com metadados de autorização: `/root/orvya-php/review/routes.raw` (JSON após o primeiro `{"routes"`). Inventário original: `docs/inventario/rotas.json`, `jobs.json`, `models.json`. Fase 1 já confirmou: 753/753 rotas presentes, flags e status batem; 46 crons + 21 handlers registrados, padrões iguais.
- Peças: `backend/app/Modules/*` (routes.php, controllers, services, Schemas.php), `backend/app/Core/*` (Http/Middleware/AuthGuard.php, Http/RouteMeta.php, Shared/Permissions.php, Shared/Schemas/*, Database/{PgConnection,Model,TenantScope,Db}.php, Services/*, Support/*), `backend/database/sql/rls.sql`, frontend `frontend/apps/web/src` (lib/api.ts, modules/*) e `frontend/packages/shared/src/schemas/*`. Original: `/root/orvya/apps/api/src/{core,modules}/*`, `/root/orvya/packages/shared/src`.
- Problemas de ambiente conhecidos (não reportar como bug): bucket `orvya-test-files` (já criado), `GlobalSeederTest` depende de banco virgem, 12 erros de phpstan pré-existentes, `pint --test` falha.

## Método

Compare sempre o PHP com o original TS correspondente (mesmo nome de classe/método). O original é a fonte de verdade do contrato; uma divergência só é bug se muda comportamento observável (resposta, dado gravado, autorização, efeito colateral). Se o original tem o mesmo defeito, registre como "defeito herdado" (gravidade menor, mas registre).

**Prefira um problema bem comprovado a três especulativos.** Para cada problema, tente obter evidência reproduzível (curl contra o demo, SELECT no banco, teste PHPUnit novo, ou trecho de código PHP × TS lado a lado mostrando a diferença determinística). O que não conseguir provar vai para "suspeitas a confirmar".

## Formato de entrega

Escreva `/root/orvya-php/review/findings/<sua-area>.md` com:

1. Escopo coberto e o que **não** foi verificado (e por quê).
2. Problemas, cada um com:
   - ID provisório (`<PREFIXO>-01`...), gravidade (**crítica**: perda/vazamento de dados, cobrança errada, acesso indevido; **alta**: fluxo principal quebrado; **média**: fluxo secundário ou caso de borda; **baixa**: inconsistência sem impacto direto);
   - módulo, `arquivo:linha` (PHP e, se útil, o TS original), rota/job/tela afetada;
   - o que acontece × o que deveria acontecer (citando o original, o schema compartilhado ou a regra);
   - evidência reproduzível (comando exato e saída resumida, ou teste);
   - correção sugerida e risco da correção.
3. Divergências de contrato em tabela (rota | campo | original/frontend | Laravel).
4. Suspeitas a confirmar (sem evidência).
5. Dívidas de teste observadas.
6. Arquivos criados por você.

Sua resposta final (para o coordenador) deve ser um resumo curto: contagem por gravidade, os problemas mais graves em uma linha cada, e o caminho do arquivo de findings.
