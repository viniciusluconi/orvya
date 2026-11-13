# Acesso, escritórios e plano (auth, me, install, tenants, office, health)

Porte dos módulos de autenticação, perfil do usuário, instalação, escritório, plano e saúde da API, além das regras compartilhadas e do seed global.

## Arquivos

| Original (`orvya-main`) | Novo (`orvya-php/backend`) |
| --- | --- |
| `apps/api/src/modules/tenants/plan-limits.service.ts` | `app/Modules/Tenants/PlanLimitsService.php` |
| `apps/api/src/modules/tenants/tenants.service.ts` | `app/Modules/Tenants/TenantsService.php` |
| `apps/api/src/modules/tenants/provisioning.service.ts` | `app/Modules/Tenants/TenantProvisioningService.php` |
| `apps/api/src/modules/tenants/templates.seed.ts` | `app/Modules/Tenants/TemplatesSeed.php` |
| `apps/api/src/modules/auth/auth.controller.ts`, `auth.service.ts` | `app/Modules/Auth/AuthController.php`, `AuthService.php`, `routes.php` |
| `apps/api/src/modules/auth/google-auth.controller.ts`, `google-auth.service.ts` | `app/Modules/Auth/GoogleAuthController.php`, `GoogleAuthService.php` |
| `apps/api/src/modules/me/*` | `app/Modules/Me/MeController.php`, `UserPhotoController.php`, `MeService.php`, `StreamsPhoto.php`, `routes.php` |
| `apps/api/src/modules/install/*` | `app/Modules/Install/InstallController.php`, `InstallService.php`, `Schemas.php`, `InstallTokenCommand.php`, `InstallModule.php`, `routes.php` |
| `apps/api/src/modules/office/*` | `app/Modules/Office/OfficeController.php`, `OfficeService.php`, `MembersService.php`, `TeamsService.php`, `Schemas.php`, `routes.php` |
| `apps/api/src/modules/health/*` (com `jobs.controller.ts`) | `app/Modules/Health/HealthController.php`, `JobsController.php`, `routes.php` |
| `apps/api/src/core/google-oidc.service.ts` | `app/Core/Services/GoogleOidcService.php`, `GoogleFlowError.php` |
| `apps/api/src/core/member-identity.ts`, `member-removal.ts` | `app/Core/Support/MemberIdentity.php`, `MemberRemoval.php` |
| `packages/shared/src/schemas/auth.ts`, `office.ts` | `app/Core/Shared/Schemas/Auth.php`, `Office.php` (expostos também em `App\Modules\{Auth,Office}\Schemas`) |
| `packages/shared/src/enums.ts`, `password.ts`, `notices.ts`, `uploads.ts` | `app/Core/Shared/Enums.php`, `Password.php`, `Notices.php`, `Uploads.php` |
| `apps/api/src/seed/global.ts`, `courts.ts` | `database/seeders/GlobalSeeder.php` |

`Tenants` não tem `routes.php`: o original também só expõe serviços. `seed/demo.ts`, `seed/development.ts` e `seed/demo/*` (dados de demonstração) não fazem parte desta entrega.

Métodos que recebiam `tx` usam a transação ambiente, como `RequestIntent::accept`: `PlanLimitsService::reconcileMonitoring($tenantId)`, `activateMonitoring($target, $automatic)`, `deactivateMonitoring($matterId, $instanceId)` dentro de `Db::tx`; `TenantsService::create($input)`, `TenantProvisioningService::provision(...)`/`ensureUserDefaults(...)` e `MemberRemoval::removeOfficeMembership(...)` dentro de `Db::adminTx` (`TenantsService::createStandalone` abre a transação). Funções exportadas do original viram métodos estáticos: `AuthService::hashPassword`, `verifyPassword`, `defaultPreferences`, `newIcalToken`, `loginEmailRateKey`, `loginPairRatePrefix`, `GoogleAuthService::safeNextPath`, `TenantsService::slugify`, `MemberIdentity::memberName`, `isUnaccepted` e o filtro `unaccepted()`.

## Rotas

As 78 rotas do inventário (`docs/inventario/rotas.json`) dos controllers `AuthController`, `GoogleAuthController`, `MeController`, `UserPhotoController`, `InstallController`, `OfficeController`, `HealthController` e `JobsController` estão presentes. A comparação automática de método, caminho, atributos (`public`, `noTenant`, `duringInstall`, `skipCsrf`, `allowReadOnly`, `allowImpersonationWrite`, `portal`, `anySession`, `office`, `platform`) e status deu 78 de 78 iguais, nenhuma ausente e nenhuma extra. Depois do porte, o `OfficeController` ganhou `GET`, `POST` e `DELETE /office/logo` (logotipo dos modelos em Word, 13/11/2026; ver `documentos.md`), e o `PortalController`, `GET /portal/documents` (documentos compartilhados com o cliente fora de um processo: ligados só ao contato, a um atendimento ou a um processo em que ele não é cliente; a página inicial do portal mostra o cartão **Outros documentos** a partir da API 1.1.4).

## Critérios de conclusão

- Hashes existentes continuam válidos: bcrypt `$2a/$2b/$2y` e argon2id, com rehash para argon2id (`memory_cost` 65536, `time_cost` 3, `threads` 1) no login por senha. Verificado com vetor `$2b$` independente e hash argon2id gerado por outra implementação (libsodium).
- Login, cadastro com verificação (`PendingSignup`), recuperação de senha, convites, Google (Authorization Code com PKCE e Identity Services), troca de escritório, sessões, bloqueio progressivo e limites seguem o original, com as mesmas mensagens e códigos.
- Acesso por código (11/2026): a tela **Entrar** pede **E-mail** e **Senha** (com "Manter conectado" e "Esqueceu sua senha?") e, abaixo do **OU**, oferece **Receber código por SMS** (SMS+ ligado; usa o e-mail digitado, vai só para o celular confirmado da conta, vale 10 minutos e um acesso) e o botão do **Google** (login com Google ligado); sem nenhuma das duas alternativas, o OU some. O link de acesso por e-mail deixou de ser enviado: os desafios novos não têm `linkHash` e `POST /auth/login/link/verify` recusa. Com o SMS+ desligado, `POST /auth/login/code` responde `LOGIN_CODE_UNAVAILABLE` e o acesso é pela senha ou pelo Google. O hash de credencial do desafio inclui o celular: trocar o número invalida o código já enviado.
- Cadastro e recuperação de senha em etapas (11/2026), na sequência do teste grátis do odsign e com os componentes do design system sem alteração: o **cadastro** é 1/3 e-mail (página limpa com "Já tem uma conta? Entrar", o teste grátis no título e o Google abaixo do OU), 2/3 dados (nome, celular e senha) e 3/3 código (SMS com o SMS+ ligado; senão, e-mail), as duas últimas num cartão sobre o Orvya desfocado. A API não mudou: a etapa 1 só confere o formato e `POST /auth/signup` recebe tudo na etapa 2; a recusa `SIGNUP_EXISTS` leva ao "Bem-vindo(a) de volta!" (login com o e-mail preenchido, recuperação de senha ou outro e-mail) e as demais recusas do e-mail voltam à etapa 1 com o aviso no campo. Pelo Google, o cadastro começa na etapa 2. A **recuperação de senha** é 1/3 e-mail com "Enviar código por e-mail" e, abaixo do OU, "Receber código por SMS"; 2/3 o código; 3/3 a nova senha. `POST /auth/reset-password/code` confere o código ao salvar: código recusado volta à etapa 2 com o aviso, sem perder a senha digitada. O e-mail passa entre login, cadastro e recuperação pelo estado da navegação, nunca pela URL. Os Termos de Uso e a Política de Privacidade (`/termos`, `/privacidade`) usam o mesmo cabeçalho do cadastro, com o texto numa coluna de leitura de 720 px.
- `/auth/me` entrega o contrato `Me` consumido por `apps/web/src/lib/auth.tsx`.
- Instalação e primeiro Super Admin: token impresso no log do `orvya:setup` (também `php artisan orvya:install-token [--rotate]`), cookie assinado que cai com a rotação do token, validação por etapas e conclusão atômica.
- Seed global idempotente: 220 órgãos, 51 qualificações, 91 feriados, 5 planos (os 4 de orvya.net/planos e o Interno, ver [planos](planos.md#catálogo-inicial-orvyanetplanos)), 10 preços, 1 adicional, 6 flags, 5 configurações e o registro da instalação.

## Testes executados

Cada arquivo foi executado sozinho, por caminho (`php artisan test tests/Feature/<Arquivo>.php`), na versão final do código. Resultado: **177 testes aprovados, nenhuma falha, 1485 asserções**.

| Arquivo | Testes | Asserções | Foco |
| --- | ---: | ---: | --- |
| `tests/Feature/GlobalSeederTest.php` | 3 | 27 | Catálogos, pares de qualificação, feriados, planos, idempotência (em schema próprio, independente do estado do banco) |
| `tests/Feature/TenantsTest.php` | 17 | 95 | Slug, provisionamento, avaliação, limites efetivos, uso, reserva de armazenamento, cota de monitoramento (CNJ repetido, instâncias, redução, expiração do ajuste, outro escritório) |
| `tests/Feature/AuthTest.php` | 38 | 306 | Login, bcrypt/argon2, bloqueio, trava por par e teto, convites, reset, sessões, impersonação, portal, manutenção e mudança concorrente de credencial ou de autoridade |
| `tests/Feature/LoginCodeTest.php` | 14 | 103 | Código de acesso (por SMS desde 11/2026; o link por e-mail saiu), expiração, reenvio, revalidações, destinos |
| `tests/Feature/SignupTest.php` | 8 | 104 | Confirmação, reenvio, bloqueio, convidado que assume a identidade, avaliação desativada |
| `tests/Feature/GoogleAuthTest.php` | 25 | 251 | OAuth + PKCE, GIS, recusas de token, vínculo, convite, cadastro, desconexão |
| `tests/Feature/MeTest.php` | 9 | 89 | Perfil, foto (S3), preferências, dicas, onboarding, iCal (inclusive em impersonação), isolamento entre escritórios |
| `tests/Feature/OfficeTest.php` | 28 | 259 | Dados, faturamento, membros, portal, equipes, exclusão de vínculo, limpezas (arquivos, cota, auditoria atômica), sessões |
| `tests/Feature/InstallTest.php` | 14 | 132 | Token, cookie assinado, etapas, conclusão, SMTP, Asaas (com o `AsaasClient` real: saldo, Asaas fora, chave recusada), primeiro Super Admin |
| `tests/Feature/HealthTest.php` | 7 | 34 | Saúde, `readyz` com dependência fora e manutenção, configurações públicas, jobs |
| `tests/Feature/AcessoRegrasTest.php` | 7 | 35 | Política de senha, gênero (removido) nos cadastros, avisos, limites de envio |

Apoio: `AcessoAgent` guarda cookies por sessão (como `request.agent`) e `AcessoFixtures` monta escritórios provisionados. Os substitutos de teste de Subscription, Plans e Asaas (`AcessoDoubles.php`) foram apagados: as classes reais atendem os fluxos de acesso. `tests/TestCase.php` e `tests/ApiClient.php` não foram alterados.

Origem dos casos: `apps/api/test` (`auth`, `account-hardening`, `auth-credential-races`, `auth-session-locks`, `login-code`, `signup-verification`, `signup-gender`, `google-auth`, `me`, `office`, `monitoring-quota`) e os testes de unidade ao lado do código (`auth.service`, `me.service`, `install.service`, `office.service`, `members.service`, `member-removal`, `plan-limits.storage`, `health.controller`, `jobs.controller`, `user-gender`, `uploads`, a parte de senha de `shared.test.ts`).

O que não foi portado, e por quê:

- **Corridas com duas requisições reais.** Um processo de teste PHP não intercala requisições. Onde o original pausa uma leitura e altera o banco no intervalo, o cenário foi reproduzido com escuta de `QueryExecuted` ou `TransactionBeginning` (login, convite, troca de senha, desconexão do Google, rebaixamento do operador em impersonação, sessão criada durante o `logout-all`). Não têm equivalente os casos que dependem de duas transações esperando o mesmo bloqueio: convites disputando a última vaga, dois administradores se rebaixando, falhas de login simultâneas, confirmações simultâneas de cadastro ou de código, patches simultâneos de preferências e ativações simultâneas de monitoramento. Os bloqueios (`SELECT ... FOR UPDATE`, `pg_advisory_xact_lock`) foram portados na mesma ordem. Desde 10/11/2026 (§14 da revisão funcional), `AcessoConcorrenciaTest` cobre com dois processos de verdade (servidor `php -S` e conferência em `pg_locks`) os convites pela última vaga, as falhas de login simultâneas, as confirmações simultâneas de cadastro e de código e a desativação simultânea ao login; as ativações simultâneas de monitoramento estão em `MonitorsConcorrenciaTest`. Continuam sem equivalente os dois administradores se rebaixando e os patches simultâneos de preferências.
- **Casos de outros módulos.** `office-authorization` (processos, documentos, honorários, workflows), `auth-revocation` e as rotas de impersonação (`/superadmin/...`), `welcome-oab` e os casos de `monitoring-quota` que passam por `/matters/:id/monitor`, `/lawsuit-monitors/quota` ou pela coleta ficam com Superadmin, Matters e Monitors. Aqui a impersonação é montada direto na tabela `Session`.
- **`uploads.test.ts`, conferência com o nginx.** O teste em PHP confere só as folgas entre os limites; a comparação com `client_max_body_size` continua em `frontend/packages/shared/src/uploads.test.ts`.

Execução em paralelo com outras suítes: `GoogleAuthTest` grava `auth.google` em `GlobalSetting` de forma visível a outras execuções no mesmo banco, e `SignupTest` depende de `signup.enabled` ligado. Uma suíte que altere essas chaves ao mesmo tempo pode derrubá-los (aconteceu uma vez com `HealthTest`, que passou a isolar as chaves em transação).

## Divergências

- **Hash descartável fixo.** O original calculava o decoy uma vez por processo. No PHP-FPM não há processo persistente: o valor é a constante `AuthService::DECOY_HASH` (hash de 256 bits aleatórios descartados, com os mesmos parâmetros), para não dobrar o custo só no caminho de e-mail inexistente.
- **Caches em memória.** `SessionService`, `AuthGuard` e `/auth/me` mantinham cache de 3 s por processo, invalidado por versão; o PHP consulta o banco a cada requisição, com efeito apenas de desempenho. As chaves JWKS do Google ficam no store de cache da aplicação.
- **`readyz`.** O prazo de 2 s por dependência virou o prazo de conexão de cada cliente, pois as verificações não correm em paralelo.
- **`Cache-Control`.** O framework normaliza o cabeçalho: `no-store` sai como `no-store, private` e a foto sai como `max-age=60, private`.
- **Instalação.** `verifyToken` mantém a mensagem "Consulte o log do container `api`", embora o token saia no log do serviço `setup`. O aviso de instalação pendente indica `docker compose exec app php artisan orvya:install-token --rotate` no lugar do comando Node. `SMTP_TEST_FAILED` acrescenta o código numérico da exceção do PHP, não o código textual do nodemailer.
- **Fuso horário.** A validação usa `DateTimeZone::listIdentifiers(ALL_WITH_BC)` sem distinguir maiúsculas, aproximando o `Intl` do original; nomes aceitos por um e não pelo outro podem existir.
- **Nome de equipe duplicado.** A comparação sem distinção de maiúsculas usa `ILIKE` com `Db::likeEscape`, conforme o mapeamento do guia.
- **Preferências.** No merge de `notificationPrefs` e `widgetsConfig`, objeto vazio e lista vazia são tratados como iguais (o JSON decodificado em PHP não os distingue).
- **Correção em `app/Core/Services/RateLimitService.php`.** O `hit` aplicava o prefixo do Redis à chave do `EVAL`, que o phpredis já prefixa; `reset` e `resetPrefix` não encontravam o contador e o login certo não zerava as tentativas.
- **Alteração em `app/Core/Console/SetupCommand.php`.** Depois dos seeders, chama `InstallService::ensureToken(false)` para imprimir o token de instalação, como a subida da API fazia.
- **Gênero do usuário removido (11/2026).** Por decisão do responsável, a escolha de gênero saiu do cadastro e do convite (com senha e com Google), da instalação e de Meu perfil; `/auth/me`, `/auth/invite/:token` e `/me/profile` não devolvem mais `gender`, e o convite pelo Google não volta mais com `genero-obrigatorio`. A migration `2026_11_12_320000_remove_user_gender` apaga a coluna `User.gender` e o tipo `UserGender`, sem arquivar os valores. O `gender` que uma tela antiga ainda envie é descartado sem erro (os objetos não usam `strict()`), inclusive no pré-cadastro gravado antes da troca de versão. As divergências com o zod original estão em `tests/Fixtures/zod-parity/accepted.json`. O gênero do contato não muda.

## Pendências

Situação conferida em 10/11/2026. Resolvido e retirado desta lista: as dependências de Subscription, Plans e Asaas (os módulos existem, `AcessoDoubles.php` foi apagado e `POST /auth/signup`, `/auth/signup/verify`, `GET /auth/google/start`, `GET /public/settings` e `POST /install/asaas-test` responderam sem 500 no demo e num banco descartável com a instalação pendente e o cadastro ligado; ver §10 da revisão funcional) e a falha do `HealthTest` de `readyz`. Também retirados (§14 da revisão funcional): a exclusão mútua real, agora testada com dois processos e conferência em `pg_locks` (`AcessoConcorrenciaTest`: falhas de login simultâneas, convites pela última vaga, códigos de login e de cadastro de uso único, desativação e login simultâneos), e o `PUT /me/photo` com multipart por um SAPI de verdade (`MeFotoPutTest`). Em 10/11/2026 (§15 da revisão funcional): upload com campo inesperado em `/me/photo` responde 400 "Unexpected field" como o multer do original, e o IP do cliente foi conferido (sem defeito do porte; item abaixo). Também saiu `/me/help-tips/:key/dismiss` e `/me/onboarding` sem escritório ativo: respondem 403 `NO_TENANT`, a mesma recusa do `AuthGuard`, em vez de 500 (§13 da revisão funcional).

- **IP do cliente atrás de proxy ou CDN (herdado, depende da produção).** *Comportamento atual:* o PHP aceita o `X-Forwarded-For` quando quem conectou ao `nginx` está em `TRUSTED_PROXIES`, que por padrão são as faixas privadas, como o `trust proxy` do original (`Revisao/ProxyIpTest`). Cliente público direto no `nginx` não forja o IP; cliente de rede privada, ou um proxy reverso que repasse o cabeçalho sem acrescentar, escolhe o IP (inclusive o `127.0.0.1` isento dos limites), e atrás de CDN pública todos ficam com o IP da CDN. *Risco:* médio se a produção tiver CDN ou rede privada exposta ao `nginx`: limites de login, cadastro e instalação por IP passam a valer por IP inventado ou pelo IP compartilhado. *Próximo passo:* o responsável confere a topologia e define `TRUSTED_PROXIES` (README, "Outro servidor"), sem mudança de código.
- **Portal mostra processos com acesso interno restrito (13/11/2026, para decisão).** *Comportamento atual:* o Portal do Cliente (`PortalService::clientMatter`) lista todo processo em que o contato é parte marcada como cliente, sem olhar a visibilidade interna (`Matter.visibility` privado ou de equipe): o cliente vê dados, audiências futuras e o que foi compartilhado mesmo num processo que parte da equipe não enxerga. *Próximo passo:* o responsável decide se a restrição vale só para a equipe (manter e avisar no cadastro do processo que o cliente continua vendo) ou também para o portal (filtrar `visibility` em `clientMatter`, com teste).
- **Novidades do portal sem tela para publicar (13/11/2026, para decisão).** *Comportamento atual:* `GET /portal/news` lê os comunicados de `portal.news` (todos os escritórios) e `portal.news.<tenantId>`, mas nada grava essas chaves. Desde 13/11/2026 o item **Novidades** só aparece no menu do portal quando há comunicado (a página continua no endereço `/portal/news`). *Próximo passo:* o responsável decide se haverá publicação de comunicados (pelo escritório em Configurações, pelo Super Admin para todos, ou ambos) ou se a página sai.

