# Prompt: migração total do login do Orvya para o Firebase Authentication

> Cole o bloco abaixo numa sessão nova do Claude Code em `/opt/orvya`. Ele descreve o estado atual (levantado em
> 16/12/2026), a arquitetura alvo, as armadilhas já conhecidas e as fases com pontos de parada para aprovação.

---

## Objetivo

Migrar **todos os métodos de entrada** do Orvya (web, app do iPhone, app do Android e Portal do cliente) para o
**Firebase Authentication**, no mesmo projeto Firebase já usado pelo push do Android. O Firebase passa a ser a fonte
única de identidade: credenciais, provedores (e-mail e senha, Google, Apple), verificação de e-mail, redefinição de
senha, bloqueio por tentativas e, depois, verificação em duas etapas. Nenhum cliente pode perder o acesso durante a
migração, e cada fase precisa poder ser desfeita.

Não comece a escrever código antes de me apresentar o plano detalhado da Fase 0 e eu aprovar.

## Estado atual (conferir antes de mudar; pode ter evoluído)

**Backend (Laravel, `backend/`)**
- Rotas em `backend/app/Modules/Auth/routes.php`; lógica em `AuthService.php`, `GoogleAuthService.php`,
  `AppleAuthService.php`; clientes OIDC em `backend/app/Core/Services/GoogleOidcService.php` e `AppleIdService.php`.
- E-mail e senha: `auth/login`, cadastro com código (`auth/signup`, `signup/verify`, `signup/resend`),
  redefinição por link e por código (`forgot-password`, `reset-password`, `reset-password/code`), troca de senha,
  convites (`auth/invite/{token}`, `accept-invite`), telefone (`auth/phone`).
- Senhas em **Argon2id** (`AuthService::hashPassword`); contas antigas ainda podem ter **bcrypt** (`$2a/$2b/$2y`),
  regravado em Argon2id no login (`isLegacyPasswordHash`).
- Bloqueio por tentativas no próprio banco (`User.failedLoginCount`, `lockedUntil`) e `RateLimitService`.
- Google: web por Google Identity Services/One Tap (`auth/google/identity/start`, `POST auth/google/callback`) e por
  redirecionamento com PKCE (`GET auth/google/start|callback`); app do iPhone (`auth/google/app/start|token|signup*`)
  e troca de código (`auth/google/app/exchange`); vincular/desvincular (`auth/google/link`).
- Apple: app (`auth/apple/app/*`), web (`auth/apple/web/*`), vincular/desvincular; refresh token cifrado em
  `User.appleRefreshTokenEnc` (usado para revogar na exclusão de conta, exigência da Apple).
- Identidades no `User` (Prisma em `backend/database/prisma/schema.prisma`): `passwordHash` (obrigatório),
  `googleSub/googleEmail/googleLinkedAt`, `appleSub/appleEmail/appleLinkedAt`, `emailVerifiedAt`,
  `phoneVerifiedAt`. Há também a tabela `LoginChallenge` — descubra para que serve antes de planejar.
- Sessão no servidor (`backend/app/Core/Services/SessionService.php`): cookie opaco de 256 bits, só o sha256 no
  banco (`Session`), `kind` APP|PORTAL, lembrar-me, expiração deslizante e absoluta, CSRF double-submit,
  listar/revogar sessões, troca de escritório (`switch-tenant`), impersonação do Super Admin
  (`ImpersonationService`, campos `impersonated*`, `parentSessionId`), `PushDevice` ligado à sessão.
- Quem depende da sessão além do Auth: `AuthGuard`, `RequestContext`, streams (`Alerts/EventStream`,
  `RealtimeController`), Horizon, `SupportMcp/AppAsPerson`, Super Admin (`UsersAdminService`,
  `TenantsAdminService`), exclusão de conta (`Me/AccountDeletionController`), `MemberRemoval`,
  `TenantLifecycleService`, `OfficeService`, `InstallService` e o `auth_request` do nginx
  (`/etc/nginx/sites-available/orvya-php`, `/__orvya_superadmin_check`, que protege `/plano_de_marketing`).
- O cadastro de escritório também cria a conta no ODSign (`OdsignProvisioningService::enqueue` em
  `verifySignup` e `completeProviderOfficeSignup`). Isso precisa continuar igual.

**Web (`frontend/apps/web/src/pages/access/`)**: `LoginPage`, `SignupPage` (em etapas), `PasswordPages`,
`InvitePage`, `WelcomePage`, `lastLogin.ts`, prévia no Super Admin (`AccessPreviewPage`/`AccessShowcase`).

**Apps (`viniciusluconi/orvya_mobile`)**
- iOS (`ios/Orvya/Features/Auth/`, `ios/OrvyaKit/.../AuthService.swift`): Google por `ASWebAuthenticationSession`
  com PKCE e nonce do servidor; Apple nativo; e-mail e senha; o app não cadastra escritório.
- Android (`android/app/src/main/kotlin/net/orvya/android/auth/`, `android/kit/.../AuthService.kt`): Google por
  Custom Tabs com PKCE; Firebase já entra só para o FCM (`firebase-bom` + `firebase-messaging`), com a configuração
  do projeto vinda das variáveis do CI.
- Os dois usam os mesmos cookies de sessão do web.

**Firebase hoje**: só FCM no Android, e as variáveis `FCM_*` **não estão** no `.env` da produção (push do Android
desligado).

## Arquitetura alvo

1. **Firebase cuida da identidade; o backend continua dono da sessão.** Todo cliente faz login com o SDK do Firebase
   e manda o **ID token** para um endpoint novo (ex.: `POST auth/firebase/session`). O backend confere o token com o
   Admin SDK (`kreait/firebase-php` ou verificação própria das chaves públicas, checando `aud`, `iss`, `exp`,
   `auth_time` e revogação), acha ou cria o `User` pelo `firebaseUid` e chama o mesmo `startSession` de hoje.
   Assim continuam intactos: cookies, CSRF, `Session.kind`, troca de escritório, impersonação, revogação, streams,
   `PushDevice`, `auth_request` do nginx e o Portal. Se preferir outra arquitetura (ex.: abandonar a sessão própria e
   usar os session cookies do Firebase), apresente os prós e contras antes; não troque por conta própria.
2. **Nova coluna `User.firebaseUid` (única)**. `passwordHash` vira opcional e só é usado durante a migração preguiçosa.
3. **Senhas: o Firebase não importa Argon2id.** Confira na documentação de importação de usuários
   (https://firebase.google.com/docs/auth/admin/import-users) e use:
   - importação em lote de todos os usuários **sem senha** (uid = id do Orvya ou gerado, e-mail, `emailVerified`,
     nome, telefone) com os provedores já vinculados (`google.com` = `googleSub`, `apple.com` = `appleSub`);
   - contas ainda em bcrypt podem ir com o hash (algoritmo BCRYPT);
   - **migração preguiçosa** para as em Argon2id: quando o login com senha no Firebase falhar para uma conta ainda não
     migrada, o cliente chama um endpoint de transição que confere o Argon2id no backend (mesmos limites de tentativa
     de hoje), grava a senha no Firebase pelo Admin SDK e responde para o cliente repetir o login no Firebase. Depois
     de migrada, zera o `passwordHash`.
   - Defina o que acontece com quem nunca voltar (ex.: após N meses, só redefinição de senha).
4. **E-mails continuam com a cara do Orvya.** Gerar os links pelo Admin SDK (`generatePasswordResetLink`,
   `generateEmailVerificationLink`) e enviar pelo `MailService` com os modelos atuais, ou usar um handler próprio em
   `app.orvya.net`. Os fluxos por **código** (cadastro e redefinição no app) precisam de equivalente: proponha como
   manter o código ou trocá-lo por link sem piorar o app.
5. **Domínio de autenticação próprio**: `authDomain` em `app.orvya.net` (proxy de `/__/auth/*` no nginx) para não
   aparecer `firebaseapp.com` no Google/Apple; domínios autorizados (app, portal, prévia); CSP do nginx ajustada
   (há backups `.bak-csp-*` de mudanças anteriores; siga o mesmo padrão).
6. **Provedores no console do Firebase**: e-mail e senha (com proteção contra enumeração de e-mail), Google (os
   client IDs web/iOS/Android atuais, incluindo `GOOGLE_IDENTITY_CLIENT_ID` e o cliente iOS `net.orvya.ios`), Apple
   (Services ID `net.orvya.web`, Team ID, chave de Sign in with Apple que já está em `APPLE_SIGNIN_*`). Telefone e
   MFA ficam para uma fase posterior; avise do custo por SMS.
7. **Clientes**
   - Web: SDK modular do Firebase; Google pelo One Tap com `signInWithCredential` (manter o One Tap e o botão no
     padrão do Google); Apple por popup/redirect; o resto das telas de acesso fica visualmente igual.
   - iOS: `FirebaseAuth` + `GoogleSignIn` (ou manter o fluxo PKCE e entregar a credencial ao Firebase); Apple com
     nonce e `revokeToken(withAuthorizationCode:)` na exclusão de conta.
   - Android: `firebase-auth` + Credential Manager para o Google; Apple pelo `OAuthProvider("apple.com")`.
   - **Versões antigas dos apps já instaladas precisam continuar entrando** pelos endpoints atuais até a adoção da
     versão nova; só remover depois de eu aprovar, com os números de uso por versão.
8. **Ações administrativas sincronizadas**: desativar usuário, trocar e-mail, excluir conta, "sair de todos os
   aparelhos", remover membro e reset pelo Super Admin precisam refletir no Firebase (`updateUser`, `deleteUser`,
   `revokeRefreshTokens`). O `auth/sessions` continua listando as sessões do Orvya.
9. **Chave de liberação**: tudo atrás de uma chave por método (senha, Google, Apple) e por cliente (web, iOS,
   Android), para ligar aos poucos e desligar se der problema, com o caminho antigo funcionando em paralelo.

## Fases (pare e me mostre o resultado ao fim de cada uma)

- **Fase 0 — Plano e inventário**: confirmar tudo acima no código atual, listar cada ponto que cria ou lê sessão,
  cada e-mail de autenticação, cada teste existente de login (`access.test.tsx`, `AuthIntegrationTest`,
  `AuthIntegrationTests`, `AuthFlowTests`, `AuthSignupTests`), e o que muda em cada um. Levantar números do banco
  (usuários ativos, quantos com Google, com Apple, com bcrypt, com Argon2id, sem login há mais de 6 meses), só leitura.
  Lista do que eu preciso fazer nos consoles (Firebase, Google Cloud, Apple Developer) com passo a passo.
- **Fase 1 — Backend**: coluna `firebaseUid`, endpoint de troca do ID token por sessão, endpoint de migração
  preguiçosa, sincronização das ações administrativas, script de importação em lote com modo simulação. Nada ligado.
- **Fase 2 — Web**: login, cadastro, convite, redefinição e vínculo de Google/Apple pelo Firebase atrás da chave.
  Mudança visual só com prévia no meu Chrome antes (regra da casa).
- **Fase 3 — Importação**: rodar a importação em simulação, me mostrar o relatório, e só então rodar de verdade.
- **Fase 4 — Apps**: iOS e Android com Firebase Auth, builds pelo Codemagic/CI, envio às lojas só com meu OK.
- **Fase 5 — Liberação gradual e desligamento**: ligar por método e cliente, acompanhar erros de login, e propor
  quando desligar os endpoints antigos e apagar `passwordHash`, `googleSub`, `appleSub` e `appleRefreshTokenEnc`.
- **Fase 6 (opcional)**: verificação em duas etapas (TOTP antes de SMS) e passkeys.

## Regras do projeto que valem aqui

- **A interface da produção está em HMR**: salvar em `frontend/` de `/opt/orvya` publica na hora. Trabalhe num
  worktree separado (ex.: `/opt/orvya-firebase`, branch `auth/firebase`) e só leve para a main com meu OK.
- Backend vai para a produção pelo ReleaseService (versão nova + CHANGELOG), nunca editando a produção direto.
- Testes: pergunte antes de rodar; ao fim de cada fase, diga quais testes cobrem o que mudou.
- Segredos (conta de serviço do Firebase, chaves da Apple) só no `.env` do servidor e nas variáveis do CI, nunca no
  git. O repositório `orvya_mobile` é público: nada de credencial lá.
- LGPD: o Google passa a tratar dados de identidade. Antes de ligar para clientes, prepare o texto para atualizar a
  Política de Privacidade (site no WordPress da Hostinger, com backup antes) e me mostre.
- Commits na branch do worktree; nada de push, PR, deploy ou envio às lojas sem eu pedir.

## O que entregar no fim

Um resumo por fase com o que está no ar, o que está só no código, o que depende de mim nos consoles, como desfazer
cada fase, e os números da migração (contas importadas, migradas pela senha, com Google, com Apple, pendentes).
