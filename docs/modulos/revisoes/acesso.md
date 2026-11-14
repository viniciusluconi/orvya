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

- Rotas: `auth/*` (21, mais 8 do Google e o webhook `webhooks/smsmais`), `me/*` e `users/{id}/photo` (14), `install/*`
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
  conferida e gravada sob `pg_advisory_xact_lock("<tenantId>:memberships")`; o aceite é atômico e não muda perfil nem
  permissões definidos pelo administrador. O escritório mantém um administrador ativo (com conta ativa), o titular não
  perde o acesso e ninguém desativa nem exclui o próprio vínculo.

## Integridade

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
