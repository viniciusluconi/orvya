# Módulo Super Admin

Painel de administração da plataforma em `/superadmin`, reorganizado em 11/2026 com o painel do OdSign como
referência visual, funcional e de organização (menu lateral simples, cabeçalho com o menu da pessoa, título e ações
no conteúdo, fundo branco e tabelas leves, até quatro indicadores por lista, busca e filtros compactos, abas na URL,
paginação e ordenação, criação e edição em gavetas laterais — com os avisos no canto inferior esquerdo, sem cobrir o
rodapé da gaveta — e detalhes completos em página própria). O backend,
os contratos, a autenticação, as permissões, o isolamento por escritório (RLS) e as regras financeiras continuam os
do Orvya; o painel é React, no mesmo aplicativo.

Desde a revisão do design system de 11/11/2026, o painel usa **os mesmos componentes do aplicativo**, de
`@orvya/ui`: `PageHeader` (com a variante de resumo nos detalhes), `Kpi`/`KpiRow` nos indicadores, `Tabs` nas abas
(`?tab=` por `useUrlTab`), `Table` + `Pagination` (a paginação aparece com mais de 30 itens) + `BulkBar` nas
listagens, um só botão **Filtrar** (`FilterButton`) com as etiquetas dos filtros aplicados (`FilterChips`), `SearchBox`
que aplica a busca ao parar de digitar, no Enter ou ao sair do campo, e `FormModal` nas confirmações com campos e nas
gavetas de cadastro. O kit (`modules/superadmin/kit`) guarda só o que é do painel: `useListParams`, `useUrlTab`,
`Footnote` e adaptadores de compatibilidade (sem marcação própria) para as telas somente leitura do mecanismo de
revisão; detalhes em [revisões › design system](revisoes/design-system.md).

## Menu e áreas

| Menu | Caminho | Área exigida (servidor) |
| --- | --- | --- |
| Painel | `/superadmin` | qualquer área (cartões conforme a área) |
| Contas e usuários | `/superadmin/accounts?tab=offices\|users` | Clientes |
| Planos | `/superadmin/plans?tab=plans\|coupons\|addons` | Cobrança |
| Cobranças | `/superadmin/billing?tab=invoices\|subscriptions\|dunning\|reconciliation\|results` | Cobrança |
| Funcionalidades | `/superadmin/features?tab=catalog\|reviews` | Operação |
| Integrações | `/superadmin/integrations`, `/superadmin/integrations/:chave` | Plataforma ou Operação, por integração |
| Equipe Superadmin | `/superadmin/team` | acesso total para gerenciar |
| Atividades | `/superadmin/activity` | Plataforma |
| Configurações | `/superadmin/settings?tab=identity\|signup\|security\|communication\|maintenance` | conforme a seção |

O menu e os atalhos seguem `platformAreasForPage`/`platformAreasAnyForPage` (`frontend/packages/shared/src/permissions.ts`),
mas a autorização é sempre do servidor (`RequirePlatform` e `RequirePlatformAreas` em cada rota).

Detalhes em página própria: escritório (`/superadmin/accounts/offices/:id?tab=overview|members|plan|billing|integrations|activity|exports`),
usuário (`/superadmin/accounts/users/:id`) e fatura (`/superadmin/billing/invoices/:id`).

## Telas antigas → novas

As URLs antigas redirecionam (com a querystring preservada) para a tela nova:

| Antes | Agora |
| --- | --- |
| `/superadmin/tenants`, `/tenants/new`, `/tenants/:id/:aba` | Contas e usuários › Escritórios (gaveta de criação, detalhe com a aba correspondente) |
| `/superadmin/users`, `/users/:id` | Contas e usuários › Usuários e o detalhe do usuário |
| `/superadmin/limits` | detalhe do escritório › Plano e limites |
| `/superadmin/admins` | Equipe Superadmin |
| `/superadmin/coupons`, `/plans/new`, `/plans/:id` | Planos › Cupons; criação e edição de plano em gaveta (`?new=1`, `?edit=:id`) |
| `/superadmin/subscriptions`, `/invoices`, `/invoices/:id`, `/dunning` | Cobranças (abas) e o detalhe da fatura |
| `/superadmin/billing/reconciliation`, `/billing/webhooks` | Cobranças › Conferência (notificações com falha na mesma aba) |
| `/superadmin/billing/metrics` | Cobranças › Resultados |
| `/superadmin/feature-flags` ("Recursos em teste") | Funcionalidades |
| `/superadmin/notices` | Configurações › Comunicação (avisos e faixas) |
| `/superadmin/audit` | Atividades |
| `/superadmin/api-buscas/*` | Integrações › Buscas judiciais (`/superadmin/integrations/courts/...`) |
| `/superadmin/system` | Painel (uso do servidor, Sistema, últimos erros e histórico de versões) |

Removidos (sem redirecionamento, 404): o módulo Ops (servidores, Docker, terminal web/SSH, alertas e checagens HTTP),
a página de banco de dados (cadastro, troca e transferência de conexões), as páginas espalhadas de logs e métricas
técnicas e a "referência de mercado" das buscas. A troca de versão, os detalhes do servidor e o uso de CPU, RAM e disco
voltaram no modelo do OdSign, sem SSH: agentes no servidor disparados pelo systemd. Ver "Operação" abaixo.

## O que cada área faz

- **Painel:** situação dos serviços (API, banco, Redis, workers, agendador, armazenamento, e-mail, engine) e das
  integrações. Os indicadores (escritórios ativos, receita recorrente, inadimplência e recebido no mês) e os cartões
  "O que precisa de atenção", "Resumo comercial", "Versão e manutenção" e "Atividade recente" saíram do Painel em
  12/11/2026 (o modo de manutenção fica em Configurações); `/superadmin/dashboard` ainda os calcula. O cartão Sistema
  ocupa o lugar do de versão e manutenção, para a área Operação. Quem tem acesso só a algumas áreas continua vendo os
  indicadores das próprias áreas. Para a área
  Operação, também: uso do servidor ao vivo (vCPUs, memória, armazenamento e tráfego de entrada e saída, com
  minigráficos atualizados a cada 5 s), o cartão Sistema na grade dos cartões (versão em execução, commit, ambiente,
  ações — limpar cache, reiniciar workers, reprocessar tarefas com falha — e **Alterar versão**), com o histórico de
  versões logo abaixo dele, e os últimos erros logo abaixo do cartão Serviços.
- **Contas e usuários:** abas Escritórios e Usuários, busca, filtros (situação, plano, ciclo, papel, escritório),
  ordenação, paginação e ações em lote autorizadas (suspender, reativar, prorrogar avaliação e encerrar sessões;
  usuários: encerrar sessões, desbloquear e enviar redefinição de senha). Cada item do lote passa pelas mesmas regras e
  permissões da ação individual, e o resultado mostra o motivo de cada falha. Um usuário continua podendo pertencer a
  vários escritórios (sem `account_id`). O detalhe do escritório reúne visão geral, membros, plano e limites,
  cobrança, integrações do escritório, funcionalidades efetivas, atividades e exportações; suspensão, reativação,
  avaliação, restauração, encerramento de sessões e acesso para atendimento (impersonação, com o modo somente leitura e
  as restrições) seguem as regras existentes.
- **Planos:** planos (preços, ciclos e limites legais), cupons e adicionais na mesma área; criação e edição em gaveta.
  Sem cotas de envelopes ou WhatsApp.
- **Cobranças:** faturas, assinaturas comerciais, inadimplência, conferência com o provedor (divergências e
  notificações com falha, com reprocessamento) e resultados. O resumo do topo é só da plataforma — as cobranças que os
  escritórios fazem aos próprios clientes ficam em Integrações › Cobranças dos escritórios. O processamento
  automático, a idempotência, as novas tentativas e as regras financeiras continuam as do módulo Subscription.
- **Funcionalidades:** catálogo no lugar de "Recursos em teste": para cada funcionalidade, a situação, de onde vem a
  decisão, onde ela é aplicada (no servidor, só na interface ou sem efeito hoje) e as exceções por escritório. A
  resolução continua a do aplicativo: **exceção do escritório e, sem exceção, o padrão global** para as chaves; o plano
  vale para os direitos comerciais (`Plan.features`). Habilitar uma funcionalidade não concede acesso: as permissões
  por perfil continuam valendo. Aba Revisões: revisão por IA de cada módulo, das integrações e do design system do app e do Super Admin (ver [revisões](revisoes/README.md)).
- **Integrações:** visão geral com a situação, a fonte efetiva da configuração (servidor, painel, simulado), o último
  teste e as ações (testar, ligar e desligar quando a integração permite); a configuração fica no detalhe de cada uma.
  Itens: Asaas da plataforma, cobranças dos escritórios (Asaas e Efí, cada escritório com as próprias credenciais), e-mail
  (com a caixa de saída), armazenamento S3, Login com Google, buscas judiciais (JUS.BR, DataJud, DJEN, lista diária,
  conectores e CAPTCHA), índices de cálculo, Anthropic e GitHub. A precedência de configuração de cada integração não
  mudou (por exemplo, `ASAAS_API_KEY`, `SMTP_HOST` e `GOOGLE_CLIENT_ID` no servidor continuam valendo sobre o painel).
- **Equipe Superadmin:** papéis (Super Admin, Suporte), áreas e perfis de acesso. Ninguém altera nem remove o próprio
  acesso, o Super Admin principal é protegido, o último Super Admin não pode ser removido e só quem tem acesso total
  gerencia a equipe (sem escalada de privilégio).
- **Atividades:** autor, ação, alvo, data e alterações; o detalhe abre sob demanda, sem segredos (credenciais e tokens
  chegam ocultos da auditoria), com exportação CSV.
- **Configurações:** identidade, cadastro e avaliação, segurança, comunicação (avisos e faixas), manutenção e
  **Servidor** (área Operação): detalhes da VPS (nome do host, sistema, kernel, processador, IPs, DNS e tempo ligado),
  alteração do nome do host e dos servidores DNS pelo agente do servidor e a lista dos pedidos com o log.

## Rotas novas da API

| Rota | Área / permissão |
| --- | --- |
| `GET /superadmin/accounts/stats` | Clientes, `platform.read` |
| `POST /superadmin/tenants/bulk`, `POST /superadmin/users/bulk` | Clientes, `platform.write` (+ regras de cada ação) |
| `GET /superadmin/billing/summary` | Cobrança, `platform.read` |
| `GET /superadmin/features`, `GET /superadmin/features/tenants/{id}` | Operação, `platform.read` |
| `GET /superadmin/integrations/overview` | Plataforma ou Operação (itens filtrados pela área) |
| `PUT /superadmin/integrations/google/enabled` | Plataforma, `platform.write` |
| `GET/POST /superadmin/reviews`, `GET /superadmin/reviews/catalog`, `GET /superadmin/reviews/{id}`, `GET …/{id}/diff`, `POST …/{id}/cancel` | Operação; iniciar e cancelar exigem `platform.ops.write` |
| `GET/PUT/DELETE /superadmin/integrations/anthropic`, `PUT …/enabled`, `POST …/test` | Operação; alterar exige `platform.ops.write` |
| `GET/PUT/DELETE /superadmin/integrations/github`, `PUT …/enabled`, `POST …/test`, `POST/GET …/github/tasks` | Operação; commit e envio exigem `platform.ops.write` |
| `GET /superadmin/system`, `GET …/system/resources`, `GET …/system/releases/status`, `GET …/system/releases/notes/{id}`, `GET …/system/vps` | Operação, `platform.ops.read` |
| `POST /superadmin/system/actions/{action}`, `DELETE …/system/errors`, `POST …/system/releases`, `POST …/system/releases/{id}/cancel`, `POST …/system/releases/notes`, `POST …/system/vps/hostname`, `POST …/system/vps/dns` | Operação, `platform.ops.write` |

Filtros novos em `GET /superadmin/tenants`: `deleted=only`, `ids` (exportação da seleção) e `status=PENDING_PAYMENT`
(situação da assinatura). `GET /superadmin/api-buscas/reference` foi removida com a tela.

## Operação

- O módulo Ops (`backend/app/Modules/Ops`, `frontend/apps/web/src/modules/ops`), o agente de operações do host
  (`services/ops-agent`, `infra/ops-agent`) e o terminal do engine (`ssh2`, `ws`, `/v1/terminal`) foram retirados. As
  tabelas do Ops (`OpsServer`, `OpsOperation`…) ficam no banco, sem uso, até uma migration explícita de remoção.
- **Agentes do servidor** (modelo do OdSign, `backend/app/Modules/Superadmin/System`). O contêiner não tem acesso ao
  Docker nem ao sistema: ele só grava pedidos em `storage/host-bridge` (montada no `app` em `/var/lib/orvya/host-bridge`,
  `HOST_BRIDGE_DIR`) e lê situação e log. No servidor, como root, uma vez: `sudo scripts/install-host-agents.sh`, que
  instala `orvya-deploy.path` e `orvya-host.path` (systemd). Nada do pedido é executado como comando; os agentes
  validam de novo.
  - **Troca de versão** (`scripts/deploy-agent.sh`, tabela `AppRelease`): grava `APP_VERSION` e `GIT_SHA` no `.env`,
    reconstrói as imagens a partir do código da pasta da instalação (`docker compose build`, com `COMPOSE_FILE` e
    `COMPOSE_PROFILES` do `.env`), recria todos os contêineres (o `setup` aplica as migrations), espera
    `/api/v1/readyz` e acrescenta a entrada ao `CHANGELOG.md`. Em falha, volta à versão anterior (as imagens são
    marcadas por versão). Uma troca por vez (índice único parcial); só se cancela antes de o agente começar. Ao
    concluir, a versão informada aos aplicativos (`app.version`) acompanha. As notas e as alterações podem ser geradas
    pela IA (tarefa `release.notes` do executor de revisões, que lê commits e diff desde a última versão concluída).
  - **Nome do host e DNS** (`scripts/host-agent.sh`): nome RFC 1123 em `/etc/hostname` e `/etc/hosts` e até 4
    servidores DNS pelo netplan, com backup, teste de resolução e reversão; o cloud-init fica impedido de desfazer.
  - **Uso e detalhes do servidor:** `/proc` (CPU, memória, uptime) e, somente leitura, a rede do host
    (`/proc/1/net` → `/host/proc-net`), `/etc/hostname`, `/etc/hosts`, `/etc/os-release` e o resolv.conf do
    systemd-resolved (`/host/etc`, `/host/resolve`). Sem as montagens, os valores são os do contêiner.
- **Últimos erros:** os contêineres registram o log na saída padrão (`LOG_STACK=stderr,recent`); o canal `recent` copia
  os erros (nível error ou acima) para uma lista de 200 itens no Redis, compartilhada pela API, filas e agendador — só a
  mensagem (até 300 caracteres) e o tipo da exceção.
- **Commit e envio ao GitHub** ficam sempre visíveis para quem tem escrita na área Operação (Integrações › GitHub e a
  troca de versão). O estado do repositório é lido automaticamente ao abrir quando está desatualizado; sem o executor
  de revisões (`docker compose --profile review up -d`), com o GitHub desligado ou sem token, os botões ficam
  desligados com o motivo ao lado.
- A seleção de banco (`DatabaseControl::loadSelection`, chamada em `bootstrap/app.php`) e as barreiras de manutenção
  (`DatabaseRuntime`, `DatabaseMaintenance`, `PgConnection`, `JobsService`) continuam: o banco efetivamente selecionado
  vale na inicialização, nos workers e nos testes (o `phpunit.xml` aponta `DATABASE_CONTROL_DIR` para uma pasta de
  teste, para a suíte nunca usar a seleção do ambiente). Só a administração pela tela (cadastro, troca e cópia) saiu;
  antes de publicar, confira que o ambiente de destino não depende de uma troca de banco em andamento.
- Filas, agendamentos, armazenamento, buscas judiciais e as verificações de saúde (`/healthz`, `/livez`, `/readyz`)
  continuam. As tarefas com falha são reenfileiradas pelo cartão Sistema do Painel (área Operação); os e-mails da
  plataforma, na integração de e-mail.

## Recursos descontinuados

Continuam fora do painel e do código: assinatura digital (envelopes, PAdES), certificados A1 do escritório, WhatsApp,
intimações eletrônicas individuais, Google Maps e o terminal web/SSH. Continuam: `arquivo_descontinuado` e suas
proteções, o aviso e o prazo de exportação, as exportações no detalhe do escritório, a imutabilidade dos documentos
assinados, os certificados técnicos da Efí, o certificado JUS.BR/PJe da plataforma, as publicações (DIARIO/DJEN) e as
assinaturas comerciais. Ver [descontinuados](descontinuados.md).

## Testes

Backend (`backend/tests/Feature`): `SuperadminTest`, `SuperadminAccessTest`, `SuperadminOperationsTest`,
`SuperadminPanelTest` (indicadores, lotes, equipe, cobranças, funcionalidades e integrações), `SuperadminSystemTest`
(uso do servidor, ações, últimos erros, troca de versão com o agente, VPS e notas geradas), `SubscriptionAdminTest` e
`Reviews/*` (área de trabalho, agente, servidor MCP e Claude Code, API das revisões, Anthropic e GitHub, operações de
Git com repositório real em pastas temporárias). Frontend (`frontend/apps/web/src/modules/superadmin`): testes das
telas, das listagens montadas com `Table`/`Pagination`/`SearchBox`/`BulkBar` e `useListParams` (`kit/listing.test.tsx`),
das abas com `useUrlTab` (`kit/tabs.test.tsx`) e, em `src/components/formModal.test.tsx`, da gaveta e do `FormModal`.
Ponta a ponta (`tests/e2e/tests`): `40-superadmin-panel` (menu, listas com busca,
filtros, paginação e ordenação, gavetas, abas na URL, redirecionamentos das URLs antigas, permissões por área,
impersonação e revisões; é o que o CI roda), `35-superadmin-review` (perfis e bloqueios reais), `30-superadmin` e
`30-billing` (fluxos completos; dependem da caixa do Mailpit pela própria instalação, que o modo HMR não expõe),
`08-ui-audit` (todas as páginas em 1366, 768 e 390px) e `09-ux-integrity`. As specs do Ops, do banco de dados, do
terminal e da antiga troca de versão por SSH foram apagadas com os recursos. Os resultados da última execução estão no relatório da
entrega.
