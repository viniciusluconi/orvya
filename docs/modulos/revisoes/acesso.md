# Revisão: Acesso, sessões e escritórios

## O que o módulo faz

- **Autenticação** (`backend/app/Modules/Auth`): login por senha (bcrypt legado regravado em argon2id), código por SMS
  (SMS+), Google (Authorization Code com PKCE e Identity Services), cadastro de escritório com confirmação (código por
  SMS ou e-mail, `PendingSignup`), recuperação de senha (link e código por e-mail ou SMS), aceite de convite, troca de
  escritório, troca de senha, sessões do usuário e confirmação do celular.
- **Sessão e contexto** (`backend/app/Core/Services/SessionService.php`, `backend/app/Core/Http/Middleware/AuthGuard.php`,
  `RequestContext.php`): cookie opaco, CSRF double-submit, escritório da sessão, `X-Orvya-Context`, modo somente leitura,
  impersonação e permissões de escritório e de plataforma.
- **Meu perfil** (`backend/app/Modules/Me`): dados, foto, preferências, dicas e onboarding por escritório, feed iCal.
- **Escritório** (`backend/app/Modules/Office`): dados, logotipo, faturamento, uso do plano, usuários e convites, clientes
  do portal, equipes, limpezas e sessões do escritório.
- **Instalação** (`backend/app/Modules/Install`): token, cookie assinado, etapas, conclusão atômica e primeiro Super Admin.
- **Escritórios e plano** (`backend/app/Modules/Tenants`): criação e provisionamento, limites efetivos e consumo.

## Pontos de entrada

- Rotas: `auth/*` (21, mais 8 do Google e o webhook `webhooks/smsmais`), `me/*` (inclusive privacidade) e `users/{id}/photo` (16), `install/*`
  (7), `office/*` (26, todas com `#[RequireOffice('admin.access')]`; só `logout-all` com `#[AllowReadOnly]`).
- Telas: `pages/public` (Entrar, cadastro, recuperação, convite, instalação, confirmação do celular), `modules/profile`
  (Meu perfil), `modules/admin` (Configurações › Escritório, Equipe, Acesso, Tabelas, Segurança), `modules/onboarding`,
  a troca de escritório do menu do usuário (`layouts/AppShell.tsx`) e a tela de bloqueio (`app/router.tsx`).
- Serviços: `AuthService`, `GoogleAuthService`, `PhoneVerificationService`, `SessionService`, `InstallService`,
  `InstallationStateService`, `MeService`, `OfficeService`, `MembersService`, `TeamsService`, `MemberRemoval`,
  `MemberIdentity`, `PlanLimitsService`, `TenantsService`, `TenantProvisioningService`, `Permissions`.

## Regras importantes

- Sessão: cookie `orvya_sid` de 256 bits (o banco guarda o sha256), HttpOnly e SameSite=Lax; 12 h de inatividade e 24 h
  (30 dias com "Manter conectado") de duração máxima. Toda mutação exige `X-CSRF-Token` igual ao cookie `orvya_csrf`,
  exceto webhooks e iCal.
- Contexto: o escritório é o da sessão (`Session.tenantId`), nunca um escritório fixo do usuário. O `AuthGuard` confere o
  vínculo ativo a cada requisição; `X-Orvya-Context` (`[userId, tenantId, kind, impersonationMode]`) diferente da sessão
  responde 409 e protege as abas abertas antes de uma troca. No banco, o RLS (`app.tenant_id`) isola `Membership`,
  `Team`, `TeamMember` e as demais tabelas de escritório; de `User`, o papel do escritório só lê nome, e-mail, apelido e
  último acesso, e só de quem aceitou o vínculo.
- Multiescritório: um vínculo por escritório e usuário (`Membership_tenantId_userId_key`). A troca só aceita vínculo
  ativo, fora do portal, de escritório não excluído. O login abre o último escritório usado se ele estiver disponível
  para a pessoa.
- Tentativas: login com trava por e-mail + IP (5 em 15 min), teto por e-mail (50/h) e limite por IP; códigos com cinco
  tentativas; conferência de senha em rota autenticada com limite comum (`pwcheck:user`, 10 em 15 min). Conta
  inexistente responde igual à existente no login, no código de acesso e na recuperação de senha.
- Perfis: `admin.access` e `plan.manage` dependem de `isAdmin`; Colaborador não é administrador. Escritório suspenso,
  cancelado ou com o teste vencido fica somente leitura (mutação: 403 `TENANT_READ_ONLY`) e bloqueia quem não é
  administrador (403 `TENANT_BLOCKED`).
- Convites: token sha256 de uso único, válido por 7 dias; o reenvio troca o token e o cancelamento o apaga; vaga do plano
  conferida e gravada sob `pg_advisory_xact_lock("<tenantId>:memberships")`; o aceite é atômico, conta como acesso
  (`lastLoginAt`) e não muda perfil nem permissões definidos pelo administrador. O escritório mantém um administrador
  ativo (com conta ativa), o titular não perde o acesso e ninguém desativa nem exclui o próprio vínculo.
- Portal do Cliente: um acesso valendo por contato, e só de contato que existe. Convidar, reativar e reenviar conferem o
  contato sob o mesmo bloqueio dos vínculos, lendo a linha com `FOR SHARE`, para que uma exclusão simultânea do contato
  não passe no meio (`PORTAL_CONTACT_REMOVED`, `PORTAL_CONTACT_HAS_ACCESS`). Sessão do portal
  sem acesso válido é encerrada pelo `AuthGuard` (401); a do aplicativo segue para a troca de escritório ou o painel. Na
  sessão do portal, `/auth/me` não traz o plano nem a assinatura do escritório.

## Integridade

### Revisão de 22/11/2026 11:43 (horário de Brasília)

**Status: íntegro.** Revisados os fluxos de autenticação e recuperação, sessão opaca e CSRF, troca de escritório, convites, perfis, equipes, instalação e provisionamento. Conferidos o vínculo `Membership` por escritório, as políticas `USING` e `WITH CHECK` de `rls.sql`, a autorização por perfil e por área da plataforma, o modo somente leitura, a expiração e a revogação de sessões. Sem mudança de esquema, RLS ou infraestrutura.

| Achado | Correção e cobertura |
| --- | --- |
| A data da última troca de senha podia faltar em contas migradas. O convite permitia definir uma senha nova e a troca do celular de recuperação não pedia a senha existente. | `AuthService::hasOwnPassword` distingue o hash da conta migrada do pré-registro e da conta só com Google. A primeira senha pelo convite exige pré-registro ainda não assumido, sob bloqueio da identidade. `AuthTest`, `GoogleAuthTest` e `SmsMaisTest`. |
| Recuperações pendentes sobreviviam à troca do celular ou e-mail; o endereço novo herdava a confirmação do antigo e o convite anterior seguia válido. | Emissão de reset com conferência do destinatário sob bloqueio de leitura (`PasswordResetIssue`). Mudar o celular invalida resets SMS; mudar o e-mail invalida resets, convites pendentes e a confirmação do endereço. Trocar ou recuperar a senha invalida também o pedido de confirmação de celular. Testes com o código ou link anterior à troca (`SmsMaisTest`, `AuthTest`). |
| As respostas genéricas de preferências continham o onboarding de todos os escritórios. O portal recebia a credencial do calendário e a lista de vínculos internos da pessoa. | `PreferenceView` filtra dicas e passos pelo contexto sem alterar os dados armazenados. Portal e impersonação não listam os outros escritórios. O token iCal não sai no portal, na impersonação nem enquanto faltar a confirmação obrigatória de celular. `MeTest`, `AuthTest`, `SmsMaisTest`. |
| Ações de conta não enviavam a identidade da aba; o guard dispensava qualquer URL terminada em `/auth/me`. A perda do escritório podia prender a sessão APP no 409. | A SPA distingue fluxos públicos de operações de conta; logout também confere o contexto. Só o controller de `/auth/me` recupera a identidade sem a comparação. Ele limpa a referência inválida da sessão APP normal sem sobrescrever uma troca concorrente. A troca revalida o contexto sob bloqueio e grava sessão e provisionamento atomicamente. `api.test.ts` e `AuthTest` cobrem contexto antigo, logout, rota parametrizada e escolha após exclusão do escritório. |
| Convites simultâneos para um e-mail disputavam as chaves únicas; o reenvio podia gravar outro token após o aceite. O convite também usava o nome global da pessoa antes do aceite. | Criação global serializada por e-mail, vínculo reconferido sob bloqueio do escritório, reenvio condicional no banco e envio ao endereço vigente com o nome local. Dois testes de concorrência com processos distintos em `AcessoConcorrenciaTest`; nome local conferido por `AuthTest`. |
| Outro administrador, sem perfil Coordenador, bastava para deixar o escritório sem coordenador. | `MembersService` e `MemberRemoval` conferem separadamente o último coordenador interno com vínculo e conta ativos sob o bloqueio do escritório. `OfficeTest` cobre rebaixamento, desativação, exclusão e a exclusão permitida após nomear outro coordenador. Não substitui o bloqueio global de uma conta pela plataforma. |
| A rotação do token de instalação depois da conferência inicial não barrava a criação do primeiro Super Admin. | `InstallService` revalida a assinatura na transação que conclui a instalação. `InstallTest` intercala a rotação e comprova a recusa sem usuário criado e com a instalação ainda pendente. |

**Verificações:** `backend-style` (Pint), `backend-static`, `backend-tests` com PostgreSQL/RLS, Redis e MinIO, `frontend-types`, `frontend-lint`, `frontend-tests`, `frontend-build`, `services-tests` e `e2e-types`. A rodada completa do backend anterior ao teste do último coordenador passou com 1.514 testes e 18.249 asserções; o novo caso e os dois casos relacionados de exclusão passaram no filtro (37 asserções). A suíte da aplicação web passou com 896 testes; nos serviços, passaram 95 testes do engine e 11 do realtime. A validação final reúne as nove verificações na mesma cópia. Playwright em navegador não faz parte dessas verificações.

As decisões de produto e operação que não mudaram (por exemplo, envio síncrono de SMS e configuração do proxy) permanecem em **Pendências** de [acesso.md](../acesso.md).

### Revisão de 15/11/2026 16:40 (horário de Brasília)

**Status: íntegro.** Esta entrada continua a revisão iniciada às 13:47 do mesmo dia. A sessão anterior parou no limite
de passos, e a validação final dela reprovou só o `backend-tests`. O módulo foi revisto de novo por inteiro: rotas,
`AuthGuard`, `SessionService`, `AuthService`, `MembersService`, `TeamsService`, `OfficeService`, `MeService`, instalação,
escritórios e plano, telas de Configurações, Meu perfil e onboarding. Oito problemas do módulo foram corrigidos, com
testes (itens 1 a 8).

A falha da suíte do backend vinha de fora do módulo e tinha duas causas, ambas corrigidas (itens 9 e 10): a memória
esgotada pela leitura da fila inteira de jobs e o banco de testes sem espaço. Depois das correções, as nove
verificações passaram.

Pendência anterior: a revisão de 14/11/2026 17:22 terminou como não íntegra só pelo `backend-style` da migration
`2026_11_13_200000_phone_verification_sms.php` (ordem dos `use`). As duas linhas já estavam invertidas, sem mudança no
SQL, e o `backend-style` passou no início desta revisão (717 arquivos). O código que ela deixou foi conferido de novo e
segue nesta revisão.

#### Achados

1. **(média) Reativar ou reenviar um acesso do portal devolvia ao cliente os dados de um contato excluído.** Excluir o
   contato desativa o acesso dele ao portal, mas **Reativar acesso** e **Reenviar convite** não conferiam o contato. O
   cliente voltava a ver os processos em que o contato excluído continua como parte, as faturas e os documentos
   compartilhados dele. Depois da limpeza de conta, o acesso voltava sem contato e o portal só mostrava erro. Pelo mesmo
   caminho, um acesso antigo voltava a valer junto com o novo do mesmo contato (por exemplo, o e-mail trocado), e "um
   acesso ao portal por contato" só era conferido no convite, fora do bloqueio dos vínculos (dois convites simultâneos
   passavam juntos).
2. **(média) Sessão do portal sem acesso ficava aberta e presa no aviso de contexto.** Quando o acesso era desativado sem
   passar por Configurações › Acesso (exclusão do contato, limpeza de conta), a sessão seguia aberta com o escritório
   gravado, mas `/auth/me` respondia sem escritório. A identidade da aba (`X-Orvya-Context`) deixava de bater com a do
   servidor e o portal ficava no aviso "O contexto da sessão mudou", sem levar ao login.
3. **(baixa) `/auth/me` entregava ao cliente do portal o plano do escritório.** Na sessão do portal vinham o plano, o
   consumo (usuários, armazenamento, processos monitorados, nomes de publicações) e a situação da assinatura e do teste
   do escritório com o Orvya (inclusive `PAST_DUE`). Nenhuma tela do portal usa esses dados.
4. **(baixa) O aceite do convite não contava como acesso.** O aceite abre a sessão, mas não gravava `lastLoginAt`: o
   cliente do portal que acabou de entrar aparecia como "Nunca acessou", e o painel contava a pessoa entre as que nunca
   entraram (também na régua de reativação).
5. **(baixa) "Encerrar todas as sessões" ficava desabilitado com só a própria sessão na lista**, embora a ação também
   encerre as sessões dos membros paradas em outro escritório (risco registrado na revisão anterior).
6. **(baixa) "Reativar acesso" aparecia em convite cancelado do portal.** A API recusa (`INVITE_NOT_ACCEPTED`); as ações
   em lote e a lista de usuários já escondiam a opção.
7. **(baixa) Nome de equipe repetido passava em pedidos simultâneos.** A conferência do nome (sem distinguir maiúsculas)
   rodava fora da transação da gravação e não há índice único no banco: duas criações ou edições ao mesmo tempo com o
   mesmo nome passavam juntas.
8. **(baixa) A conferência do contato do portal não travava a linha.** Uma exclusão do contato simultânea à
   reativação, ao reenvio ou ao convite passava entre a leitura do contato e a gravação do acesso. A exclusão desativa
   os acessos do contato antes de a gravação terminar, e o acesso recém-gravado ficava valendo para o contato excluído.
9. **(alta, verificação) A suíte do backend parava com "Premature end of PHP process".** Era o limite de memória do PHP
   (384M), estourado sem outra mensagem: neste ambiente, um estouro provocado de propósito aparece só assim. O
   `JobsService::counts` montava a lista de todos os registros de jobs do Redis só para contar, e o reprocessamento de
   falhas do Super Admin (`OverviewService::retryFailed`) montava a lista de todas as falhas para usar as primeiras
   1.000. O Redis de teste guarda os jobs de todas as rodadas, por até 14 dias. O painel derrubava o
   `SuperadminDashboardTest`, e o `Revisao/JobsContagemTest`, criado pela sessão anterior, sozinho chegava a 357 MB de
   pico. Em produção, o mesmo custo valia para cada abertura do painel do Super Admin e para cada reprocessamento.
10. **(alta, ambiente de verificação) O banco de testes ficou sem espaço.** O `orvya:test-db` nunca recriava o
    `orvya_test`, e os testes não apagam o que gravam. No contêiner de verificações, o banco fica num tmpfs de 1 GB,
    junto com o WAL. Com 786 MB, a suíte passou a falhar em massa com `SQLSTATE[53100] ... No space left on device`
    (Atendimento e outros), e depois nem o `orvya:rls` era aplicado. O banco grande também aumentava a memória dos
    testes que leem o banco inteiro.
11. **(baixa) Dois testes de diagnóstico deixados pela sessão anterior falhavam de propósito**
    (`SubscriptionZzDiagnosticoTemporarioTest` e `ZzzDiagnosticoTemporarioTest`).

#### Correções

1. `MembersService::assertPortalContactAvailable`, sob `withMembersLock`, na reativação (`update` para `ACTIVE`, pelas
   duas rotas) e no reenvio de acesso do portal: `PORTAL_CONTACT_REMOVED` ("O contato deste cliente foi excluído. Para
   liberar o portal, convide o cliente a partir de um contato ativo.") para contato excluído ou ausente e
   `PORTAL_CONTACT_HAS_ACCESS` ("Este contato já possui outro acesso ao portal. Desative o outro acesso antes.") para
   outro acesso ativo ou convite pendente do mesmo contato. `invitePortalClient` passou para `withMembersLock` e repete
   "Este contato já possui acesso ao portal." sob o bloqueio. Teste:
   `OfficeTest::test_acesso_do_portal_nao_volta_para_contato_excluido_nem_duplica_o_cliente`.
2. `AuthGuard`: sessão do portal sem vínculo de portal ativo (ou com o escritório excluído) é revogada e responde 401
   `UNAUTHENTICATED`, o que leva a SPA ao login com o aviso de sessão expirada. `OfficeService::cleanupAccount` também
   encerra as sessões do portal na hora. Testes: `OfficeTest::test_sessao_do_portal_sem_acesso_e_encerrada`,
   `OfficeTest::test_limpeza_de_conta_encerra_as_sessoes_do_portal` e `AutorizacaoReviewTest` (a sessão de portal sem
   vínculo de portal, que antes seguia aberta respondendo `NO_TENANT`, agora é encerrada; continua sem acesso a nada).
3. `AuthService::me`: na sessão do portal, `plan` sai nulo e `tenant` só com `id`, `name` e `readOnly` (o `id` mantém a
   identidade da sessão). O tipo `Me` da SPA (`lib/auth.tsx`) aceita `status` nulo. Teste:
   `AuthTest::test_sessao_de_portal_acessa_auth_me_e_nao_entra_no_app`.
4. `AuthService::activateInvite`: grava `lastLoginAt` junto com o aceite (senha ou Google). Testes:
   `AuthTest::test_convite_para_usuario_novo_define_senha_e_entra` e o teste do item 1 (lista de clientes do portal).
5. `SecurityTab`: o botão fica habilitado sempre que a lista carrega. Teste: `SecurityTab.test.tsx`.
6. `AccessTab` (Clientes): **Reativar acesso** só para acesso desativado depois do aceite. Teste: `AccessTab.test.tsx`.
7. `TeamsService::withTeamsLock`: criação e edição conferem o nome e gravam na mesma transação, sob
   `pg_advisory_xact_lock("<tenantId>:teams")`. Teste com dois processos de verdade:
   `AcessoConcorrenciaTest::test_equipes_simultaneas_com_o_mesmo_nome_criam_uma_so` (as duas criações esperam no
   bloqueio; uma grava e a outra recebe 422 no campo `name`).
8. `MembersService::lockActiveContact`: sob `withMembersLock`, o contato é lido com `FOR SHARE` na reativação e no
   reenvio (`assertPortalContactAvailable`) e no convite (`invitePortalClient` repete a conferência sob o bloqueio). Ou
   a exclusão espera a gravação e desativa o acesso gravado, ou a conferência espera a exclusão e recusa. Testes com
   dois processos, em que o teste faz o papel da exclusão e trava a linha do contato:
   `AcessoConcorrenciaTest::test_reativar_o_portal_durante_a_exclusao_do_contato_nao_devolve_o_acesso`
   (`PORTAL_CONTACT_REMOVED`) e `::test_convite_do_portal_durante_a_exclusao_do_contato_e_recusado` (422 no campo
   `contactId`, sem vínculo gravado). Sem a trava, a requisição não espera a linha e o harness reprova.
9. `JobsService`: `counts()` percorre os registros em lotes (SCAN e MGET), sem guardar a lista, e
   `records($state, $limit)` para de ler no limite. `OverviewService::retryFailed` usa `records('failed', 1000)`. O
   `Revisao/JobsContagemTest` grava sob um prefixo próprio do Redis e confere as contagens exatas, os registros que não
   são jobs (`jobs:seq`, `jobs:paused`, ilegível) e o limite.
10. `orvya:test-db` (`TestDbCommand`) mostra o tamanho do banco a cada preparo. A partir de 256 MB (`--max-size`), ou
    com `--recreate`, ele apaga e recria o `orvya_test` do zero antes do esquema, como o banco novo do CI: usa o banco
    de manutenção `postgres` e `DROP DATABASE ... WITH (FORCE)`. Sem permissão para isso, avisa e segue com o banco
    atual. Teste: `Unit/TestDbRecreateTest`. No contêiner de verificações, o banco de 786 MB foi recriado (16 MB) e,
    depois de duas rodadas completas, estava com 99 MB (cerca de 40 MB por rodada).
11. Os diagnósticos temporários, desta sessão e da anterior, foram apagados; `tests/TestCase.php` ficou igual ao
    original.

Documentação atualizada: `docs/modulos/acesso.md` (mudanças de funcionamento e a pendência do cadastro por SMS de e-mail
já convidado), os artigos da central de ajuda `portal-do-cliente/dar-acesso-ao-portal` e
`configuracoes/seguranca-do-escritorio`, o `README.md` (Testes: recriação do `orvya_test` e a fila no Redis), o
`docs/modulos/operacao.md` (reenfileiramento de até 1.000 falhas) e o `docs/historico/portabilidade/PROMPT_REVISAO_COMPLETA.md` (ambiente).

#### Verificações executadas (15/11/2026)

| Verificação | Resultado |
| --- | --- |
| `backend-style` | Passou: 719 arquivos |
| `backend-static` | Passou |
| `backend-tests` (completo) | Passou duas vezes depois das correções: 1406 testes (16626 asserções, 658 s) e, com a trava do contato, 1408 testes (16647 asserções, 658 s). Antes delas: parada por memória no `JobsContagemTest` (duas vezes) e no `SupportChatTest`, depois de 26 falhas por disco cheio; em seguida, o próprio `orvya:rls` falhou por falta de espaço. Na sessão das 13:47, uma rodada passou (1404 testes) e outra parou no `SuperadminDashboardTest`, pela mesma causa de memória |
| `backend-tests` filtrado (`AcessoConcorrenciaTest`, `OfficeTest`, `TestDbRecreateTest`, `JobsContagemTest`, `SuperadminAccessTest`, `SuperadminSystemTest`, `SuperadminDashboardTest`; na sessão das 13:47, também `AuthTest`, `GoogleAuthTest`, `PortalTest`, `SmsMaisTest`, `InstallTest`, `AutorizacaoReviewTest`, `RealtimeTest`, `ContactsTest`) | Passou |
| `frontend-types` | Passou |
| `frontend-lint` | Passou: 650 arquivos nos tokens |
| `frontend-tests` | Passou: 823 testes em 134 arquivos |
| `frontend-build` | Passou |
| `services-tests` | Passou: 91 testes do engine e 11 do realtime |
| `e2e-types` | Passou |

Medições de apoio (testes temporários, já apagados): com o banco novo, o processo do PHPUnit retém cerca de 175 MB no
teste 100 e 305 MB no 1200, com pico de 317 MB, para o limite de 384M. O `JobsContagemTest` antigo, sozinho, terminava
com 355 MB em uso.

#### Riscos que continuam

- Os testes de ponta a ponta completos (F-18, F-23 e o portal) rodam só no CI, com a aplicação no ar.
- Com SMS, `forgot-password` e `login/code` respondem igual, mas demoram mais quando há envio. A decisão está em
  `acesso.md`.
- Com o SMS+ ligado, o e-mail que já recebeu convite (mesmo cancelado) não cria o próprio escritório pelo cadastro com
  SMS (`SIGNUP_INVITED`); o caminho é o Google. Registrado para decisão em `acesso.md`.
- A exclusão do contato (módulo Contatos) desativa o acesso do portal sem revogar as sessões na hora: elas caem na
  próxima requisição, pelo `AuthGuard` (item 2).
- Aceitar convite grava `lastLoginAt`, mas não `lastTenantId`: o próximo login abre o último escritório usado antes do
  aceite. Ficou assim para não mudar o escritório de entrada usado pelos E2E.
- Conta criada pelo Google não tem senha própria: **Alterar senha atual** responde "Senha atual incorreta."; o caminho é
  "Esqueceu sua senha?" (descrito em `conta-e-perfil/alterar-senha`). Contas migradas também podem não ter
  `passwordChangedAt`, então a mensagem não foi trocada.
- O nome de equipe continua sem índice único no banco (a regra é da aplicação, agora sob bloqueio): uma gravação fora do
  `TeamsService` não é barrada.
- A margem de memória da suíte do backend é de cerca de 67 MB no pico, com o banco novo, e cai à medida que o banco
  cresce até a recriação (256 MB, perto de seis rodadas completas). Se voltar a aparecer "Premature end of PHP process"
  sem outro erro, é o limite de memória do PHP.
- Para o responsável pela infraestrutura (somente leitura nesta revisão):
  - No `checks-postgres`, o tmpfs de 1 GB guarda os dados e o WAL, com `max_wal_size` de 1 GB. Recriar o banco a
    cada rodada (`orvya:test-db --recreate` no `scripts/checks.sh`), ou um tmpfs maior ou um `max_wal_size` menor,
    tira o risco que a recriação por tamanho só reduz.
  - O Redis de teste também não é recriado. Os registros de jobs vencem (até 14 dias), mas a lista `queues:orvya`
    cresce sem consumidor.
  - Os testes do reprocessamento de falhas (`SuperadminAccessTest`, `SuperadminSystemTest`) reenfileiram até 1.000
    falhas de outras rodadas a cada execução.

### Revisão de 14/11/2026 15:54 (horário de Brasília)

**Status: não íntegro só pela verificação de estilo do backend; o código do módulo foi corrigido e verificado.** O Pint
reprova a ordem dos `use` de uma migration existente, que é somente leitura para as revisões e cuja edição a área de
trabalho recusou (ver "Verificações executadas"). As outras oito verificações passaram. Com as duas linhas de `use`
invertidas fora da revisão, sem mudar o conteúdo da migration, o módulo fica íntegro.

#### Achados

1. **(alta) A conferência do código de redefinição revelava se o e-mail tinha conta.** `forgot-password` respondia igual
   para qualquer e-mail, mas `POST /auth/reset-password/code` devolvia `RESET_CODE_EXPIRED` quando não havia pedido
   gravado (e-mail sem conta, conta desativada ou, no SMS, sem celular confirmado) e `RESET_CODE_INVALID` para o código
   errado de uma conta real. Bastavam duas requisições para saber se o e-mail existia (o teste anterior até fixava esse
   comportamento).
2. **(média) "Encerrar todas as sessões" não alcançava o membro parado em outro escritório.** A sessão é da pessoa: a de
   um membro ativo que estava em outro escritório (ou no painel) sobrevivia e voltava por `switch-tenant`, sem novo login.
   Isso contrariava o aviso "precisarão entrar novamente", justamente no uso de incidente.
3. **(média) O login prendia no escritório bloqueado quem não o administra.** `pickTenant` preferia sempre o último
   escritório usado. Com ele em modo somente leitura, a pessoa via a tela "Acesso bloqueado", que só oferece "Sair", e o
   novo login a levava de volta para lá. Ela nunca chegava aos outros escritórios em que tinha acesso.
4. **(média) Equipe com membro desativado não podia mais ser editada.** A desativação não tira ninguém das equipes, mas
   `PUT /office/teams/:id` só aceitava vínculos ativos ou convidados. Renomear a equipe dava 422 "Selecione apenas usuários
   do escritório." até retirar a pessoa, sem indicar quem era.
5. **(média) Dois testes E2E quebrados pela remoção do gênero.** F-18 (`30-office-admin.spec.ts`) e F-23
   (`30-portal.spec.ts`) marcavam o "Feminino" no aceite do convite, que saiu em 11/2026, e esgotariam o tempo no CI.
6. **(baixa) Autodesativação pela API.** A ajuda e a tela dizem que ninguém desativa o próprio usuário, mas
   `PATCH /office/members/:id` com `status: INACTIVE` no próprio vínculo era aceito e encerrava as sessões de quem pediu.
7. **(baixa) `LAST_ADMIN` contava administrador com a conta desativada.** A alteração de vínculo contava qualquer
   administrador ativo no escritório. A exclusão (`MemberRemoval`) já exigia a conta ativa. Com o único outro administrador
   desativado na plataforma, o escritório podia ficar sem ninguém que administrasse.
8. **(baixa) Conectar o Google conferia a senha fora do limite comum.** `POST /auth/google/link` usava só o limite
   próprio. Com uma sessão roubada, eram 10 tentativas de senha a mais a cada 15 minutos, além das da troca de senha, do
   celular e da desconexão.
9. **(baixa) `POST /me/onboarding/:module/:step` devolvia as dicas de todos os escritórios do usuário**, com o prefixo
   interno, enquanto `GET /me/onboarding` devolve só as do escritório do contexto.
10. **(baixa, não corrigido) `backend-style` reprova `database/migrations/2026_11_13_200000_phone_verification_sms.php`**
    (ordem dos `use`). O arquivo é uma migration existente e a área de trabalho recusa alterá-lo.

#### Correções

1. `AuthService::resetPasswordWithCode`: toda recusa sai como `RESET_CODE_INVALID`, com "Código inválido ou expirado.
   Confira os seis dígitos ou solicite um novo código.". Isso vale para pedido inexistente, usado, vencido ou bloqueado e
   para código errado, como no código de acesso. A trava de cinco tentativas continua, e o código certo é recusado depois
   dela. As mensagens `RESET_*` saíram de `PhoneVerificationService::codeError`. A tela já voltava à etapa do código com
   a mensagem. Testes: `SmsMaisTest` (mesma recusa para conta sem cadastro, sem celular, token inventado, código errado,
   pedido usado e pedido bloqueado; senha inalterada) e `registration.test.tsx`.
2. `OfficeService::logoutAll`: além das sessões do escritório, encerra as sessões do aplicativo (não vencidas, sem
   impersonação) dos membros com vínculo ativo, onde estiverem. A sessão de quem pediu fica, e quem está inativo no
   escritório ou só tem vínculo de portal não é afetado. Teste: `OfficeTest::test_encerrar_todas_alcanca_o_membro_parado_em_outro_escritorio`.
3. `AuthService::pickTenant`: o escritório em modo somente leitura em que a pessoa não é administradora só é escolhido
   quando não há outro. Teste: `AuthTest::test_login_nao_prende_quem_nao_administra_no_escritorio_bloqueado` (o membro vai
   ao outro escritório, o administrador continua no seu e, sem alternativa, o bloqueado é mantido).
4. `TeamsService::validate`: quem já é da equipe continua aceito mesmo desativado; quem entra precisa estar ativo ou
   convidado. Teste: `OfficeTest::test_equipe_com_membro_desativado_segue_editavel`.
5. E2E: os dois aceites conferem que o campo de gênero não existe mais (`toHaveCount(0)`) em vez de marcá-lo.
6. `MembersService::update`: `SELF_DEACTIVATE` ("Peça a outro administrador para desativar seu acesso.") também pela rota
   dos clientes do portal. Teste: `OfficeTest::test_administrador_nao_desativa_o_proprio_acesso`.
7. `MembersService::update`: `LAST_ADMIN` conta só administradores com a conta ativa, lida pela conexão administrativa
   sob o mesmo bloqueio. Teste: `OfficeTest::test_ultimo_admin_nao_conta_administrador_com_a_conta_desativada`.
8. `GoogleAuthService::startLink`: confere a senha com `AuthService::limitPasswordCheck`. Teste:
   `GoogleAuthTest::test_conectar_o_google_divide_o_limite_de_conferencia_de_senha`.
9. `MeService`: `tenantTips` serve `GET` e `POST` do onboarding. Teste ampliado em
   `MeTest::test_onboarding_e_dicas_nao_vazam_entre_escritorios_do_mesmo_usuario`.
10. Sem correção possível dentro da revisão: o responsável inverte as duas linhas de `use` da migration (sem mudar o
    conteúdo) e a verificação volta a passar.

Documentação atualizada: `docs/modulos/acesso.md` (mudanças de funcionamento e pendências) e os artigos da central de
ajuda `primeiros-passos/entrar-e-recuperar-senha`, `solucao-de-problemas/nao-recebi-o-email`,
`solucao-de-problemas/codigo-sms-nao-chegou`, `solucao-de-problemas/escritorio-somente-leitura`,
`configuracoes/seguranca-do-escritorio`, `configuracoes/equipes`, `configuracoes/usuarios-e-permissoes` e
`conta-e-perfil/trocar-de-escritorio`.

#### Verificações executadas (14/11/2026)

| Verificação | Resultado |
| --- | --- |
| `backend-style` | Reprovou: 716 arquivos, 1 problema, em `database/migrations/2026_11_13_200000_phone_verification_sms.php` (anterior à revisão, somente leitura) |
| `backend-static` | Passou |
| `backend-tests` (completo) | Passou: 1379 testes, 16316 asserções. Na execução do `finish`, 1378 de 1379: a falha foi em `OdsignTest` (`ODSIGN_DELETE_NOT_VOIDED` × `ODSIGN_DELETE_IN_PROGRESS`), por uma alteração paralela no módulo ODSign, fora desta revisão, com teste e serviço em edição; repetido em seguida, `OdsignTest` passou 15 de 15 |
| `backend-tests` filtrado (`AuthTest`, `OfficeTest`, `SmsMaisTest`, `MeTest`, `GoogleAuthTest`) | Passou |
| `frontend-types` | Passou |
| `frontend-lint` | Passou |
| `frontend-tests` | Passou: 782 testes em 130 arquivos |
| `frontend-build` | Passou |
| `services-tests` | Passou: 91 testes do engine e 11 do realtime |
| `e2e-types` | Passou |

#### Riscos que continuam

- Os testes de ponta a ponta completos (F-18, F-23) rodam só no CI, com a aplicação no ar.
- Com SMS, `forgot-password` e `login/code` respondem igual, mas demoram mais quando há envio (o SMS sai na hora e o
  código não é gravado). Medir o tempo pode indicar conta com celular confirmado. A decisão está em `acesso.md`.
- "Um acesso ao portal por contato" só é conferido no convite: reativar ou reenviar um acesso antigo pode deixar dois
  acessos ativos para o mesmo contato.
- O botão "Encerrar todas as sessões" fica desabilitado quando a lista do escritório só tem a sessão de quem a abre,
  mesmo que haja membro conectado em outro escritório. Para tirar o acesso de alguém, desativar o usuário continua
  valendo em qualquer caso.
- Aceitar convite não registra `lastLoginAt` nem `lastTenantId` (fica "Nunca acessou" até o próximo login). Ficou de fora
  porque mudaria o escritório de entrada usado pelos E2E.
