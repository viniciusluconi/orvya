# Módulo Super Admin

Painel de administração da plataforma em `/superadmin`, reorganizado em 11/2026 (menu lateral simples, numa lista única sem títulos de seção, cabeçalho com o menu da pessoa, título e ações
no conteúdo, fundo branco e tabelas leves, busca e filtros compactos, abas na URL, paginação e ordenação, criação e
edição em gavetas laterais — com os avisos no canto inferior esquerdo, sem cobrir o rodapé da gaveta — e detalhes
completos em página própria). O backend,
os contratos, a autenticação, as permissões, o isolamento por escritório (RLS) e as regras financeiras continuam os
do Orvya; o painel é React, no mesmo aplicativo.

Desde a revisão do design system de 11/11/2026, o painel usa **os mesmos componentes do aplicativo**, de
`@orvya/ui`: `PageHeader` (com a variante de resumo nos detalhes), `Tabs` nas abas (`?tab=` por `useUrlTab`), `Table` +
`Pagination` (a paginação aparece com mais de 30 itens) + `BulkBar` nas listagens, um só botão **Filtrar**
(`FilterButton`, com a contagem de cada opção quando a API a informa) com as etiquetas dos filtros aplicados
(`FilterChips`), `SearchBox` que aplica a busca ao parar de digitar, no Enter ou ao sair do campo, e `FormModal` nas
confirmações com campos e nas gavetas de cadastro. O kit (`modules/superadmin/kit`) guarda só o que é do painel:
`useListParams` e `useUrlTab`. Os adaptadores de compatibilidade e o `Footnote` foram apagados em 12/11/2026, quando as
telas das revisões, da Anthropic e do GitHub passaram a usar `@orvya/ui` direto.

**Princípio da organização (12/11/2026):** tudo no painel é funcional e objetivo. Saíram as faixas de indicadores do
topo das listas (Contas, Planos, Cobranças, Funcionalidades, Integrações, Equipe e Atividades), as notas de rodapé e os
cartões só informativos ("Saúde da conexão", "Como funciona", a pré-visualização da régua de cobrança, "Uso e limites",
"Últimos eventos" e a assinatura repetida no detalhe do escritório). As contagens que ajudam a agir ficam nas abas e nas
opções dos filtros; no topo de cada página ficam só os avisos que pedem ação (provedor desconectado, divergências,
notificações com falha, pré-requisitos e revisão em andamento). Os resultados financeiros continuam em Cobranças ›
Resultados, e o relatório de cobertura das buscas judiciais, na última aba delas.

## Menu e áreas

O menu lateral é uma lista única, sem títulos de seção (`ADMIN_NAV` em `layouts/superAdminNav.tsx`), na ordem do
trabalho: o Painel, os de clientes (com o Atendimento), os destinos comerciais, os da plataforma e os da administração
do painel. O item Atendimento só aparece com `features.support` em `/auth/me` e mostra, em vermelho, as conversas que
pedem a equipe (`GET /superadmin/support/conversations/counts`, a cada 30 s com a aba visível).

| Menu | Caminho | Área exigida (servidor) |
| --- | --- | --- |
| Painel | `/superadmin` | qualquer área (cartões conforme a área) |
| Contas e usuários | `/superadmin/accounts?tab=offices\|users` | Clientes |
| Atendimento | `/superadmin/support?conversation=` (só com `features.support`) | Clientes; responder exige `platform.support.reply` |
| Planos | `/superadmin/plans?tab=plans\|functions\|coupons\|addons` | Cobrança |
| Cobranças | `/superadmin/billing?tab=invoices\|subscriptions\|dunning\|reconciliation\|rules\|results` | Cobrança |
| Funcionalidades | `/superadmin/features` | Operação |
| Integrações | `/superadmin/integrations`, `/superadmin/integrations/:chave` | Plataforma ou Operação, por integração |
| Revisões por IA | `/superadmin/reviews?tab=targets\|history\|repository` | Operação |
| Equipe Superadmin | `/superadmin/team` | acesso total para gerenciar |
| Atividades | `/superadmin/activity` | Plataforma |
| Configurações | `/superadmin/settings?tab=general\|communication\|security\|maintenance\|server` | conforme a seção |

O menu e os atalhos seguem `platformAreasForPage`/`platformAreasAnyForPage` (`frontend/packages/shared/src/permissions.ts`),
mas a autorização é sempre do servidor (`RequirePlatform` e `RequirePlatformAreas` em cada rota).

Detalhes em página própria: escritório (`/superadmin/accounts/offices/:id?tab=overview|members|plan|billing|integrations|activity|exports`,
abas Cadastro, Membros, Plano e limites, Assinatura e faturas, Contas de cobrança, Atividades e Exportações), usuário
(`/superadmin/accounts/users/:id`) e fatura (`/superadmin/billing/invoices/:id`).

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
| `/superadmin/features?tab=reviews` (Funcionalidades › Revisões por IA) | Revisões por IA (com os filtros do histórico, `?tab=history`) |
| `/superadmin/billing?tab=dunning&section=policy` (Inadimplência › Regras de cobrança) e `/superadmin/settings?tab=billing` | Cobranças › Regras |
| `/superadmin/settings?tab=identity`, `?tab=signup` e `?tab=support` | Configurações › Geral (contato, cadastro e teste grátis) e › Comunicação (Central de ajuda) |
| `/superadmin/notices` | Configurações › Comunicação (avisos e faixas) |
| `/superadmin/audit` | Atividades |
| `/superadmin/api-buscas/*` | Integrações › Buscas judiciais (`/superadmin/integrations/courts/...`) |
| `/superadmin/system` | Painel (uso do servidor, Sistema, últimos erros e histórico de versões) |

Removidos (sem redirecionamento, 404): o módulo Ops (servidores, Docker, terminal web/SSH, alertas e checagens HTTP),
a página de banco de dados (cadastro, troca e transferência de conexões), as páginas espalhadas de logs e métricas
técnicas e a "referência de mercado" das buscas. A troca de versão, os detalhes do servidor e o uso de CPU, RAM e disco
voltaram sem SSH: agentes no servidor disparados pelo systemd. Ver "Operação" abaixo.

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
  ordenação, paginação e ações em lote autorizadas (suspender, reativar, estender ou renovar o teste grátis e encerrar sessões;
  usuários: encerrar sessões, desbloquear e enviar redefinição de senha). Cada item do lote passa pelas mesmas regras e
  permissões da ação individual, e o resultado mostra o motivo de cada falha. Um usuário continua podendo pertencer a
  vários escritórios (sem `account_id`). As contagens de cada situação ficam nas opções do filtro e nas abas. O
  detalhe do escritório tem cada informação num lugar só: Cadastro (dados e observações internas), Membros, Plano e
  limites (uso e limites com a exceção de capacidade e as funcionalidades efetivas, com as exceções do escritório),
  Assinatura e faturas (o que pede ação, a assinatura completa e as faturas), Contas de cobrança (Asaas e Efí do
  próprio escritório), Atividades e Exportações; suspensão, reativação, teste grátis, restauração, encerramento de
  sessões e acesso para atendimento (impersonação, com o modo somente leitura e as restrições) seguem as regras
  existentes. **Teste grátis:** no topo do escritório, **Estender teste grátis** (em andamento: os dias somam ao fim
  atual, com a opção de encerrar o teste agora) ou **Renovar teste grátis** (encerrado, inclusive o escritório suspenso
  pelo fim do teste: os dias contam a partir de hoje e o escritório volta a gravar). Escolhas rápidas de 7, 15 ou 30
  dias ou outro número de 1 a 90, com a nova data de fim antes de confirmar; o e-mail aos administradores diz se o
  teste foi estendido ou renovado. Na lista, a mesma ação fica no menu de cada linha e no lote.
- **Planos:** planos (preços, ciclos e limites legais), **Funções**, cupons e adicionais na mesma área; criação e
  edição em gaveta. As funções vendidas por plano (`PLAN_FUNCTION_GROUPS` em `@orvya/shared`) ficam em grupos —
  Processos e publicações, Rotina e atendimento, Cálculos, Financeiro e Assinatura eletrônica — com um interruptor
  cada: na gaveta do plano (card **Funções do plano**, com "Incluir todas" e "Tirar todas") e na aba **Funções**, uma
  tabela por grupo com os planos ativos lado a lado (à venda primeiro, internos por último), em que cada interruptor
  grava na hora. Sem marcação, vale o padrão da função (só o Financeiro completo fica de fora). Para os módulos
  (busca automática, publicações, CRM, workflows e ODSign), a regra é a de `Core\Services\FeatureAccess`: a exceção do
  escritório decide; sem ela, o módulo precisa estar ligado na chave global e no plano — o plano tira o módulo dos
  escritórios dele, mas não liga o que está desligado para todos (a função aparece como "Desligada para todos").
  Sem cotas de envelopes, WhatsApp ou armazenamento: o espaço é ilimitado em todos os planos, sem exceção a conceder
  nem adicional de armazenamento; a lista de escritórios mostra só o espaço usado ([planos](planos.md)).
- **Cobranças:** faturas, assinaturas comerciais, inadimplência (só a lista dos escritórios em atraso, com as ações),
  conferência com o provedor (divergências e notificações com falha, com reprocessamento), **Regras** (cobrança
  automática — avisos, suspensão e cancelamento por atraso —, vencimento, multa e juros, conferência automática e a
  origem aceita das notificações) e resultados. No topo, só os avisos que pedem ação. Tudo aqui é da plataforma — as
  cobranças que os escritórios fazem aos próprios clientes ficam em Integrações › Cobranças dos escritórios. O
  processamento automático, a idempotência, as novas tentativas e as regras financeiras continuam as do módulo
  Subscription.
- **Atendimento:** o suporte do Orvya pelo WhatsApp da plataforma: lista de conversas e conversa aberta, atualizadas
  por consulta (10 s e 4 s), resposta da equipe (texto, emojis, arquivos, respostas rápidas e modelos aprovados fora
  da janela de 24 h), assumir, devolver e encerrar com o pedido de nota, nova conversa pela agenda, ajustes (horário
  da equipe) e exclusão a pedido do titular. O botão **Assistente de IA**, acima da busca, mostra a situação do
  assistente (ligado, não pronto, pausado até amanhã ou desligado) e abre a gaveta com os ajustes (ligar, modelo,
  esforço, teto diário e orientações da equipe; `platform.write`), o que falta para ficar pronto, os números e os
  custos dos últimos 30 dias e a referência do produto. Detalhes em [atendimento pelo WhatsApp](atendimento-whatsapp.md). O
  preset Suporte da Equipe Superadmin responde no Atendimento (`platform.support.reply`), sem outras escritas.
- **Funcionalidades:** catálogo no lugar de "Recursos em teste": para cada funcionalidade, a situação, de onde vem a
  decisão, onde ela é aplicada (no servidor, só na interface ou sem efeito hoje) e as exceções por escritório. A
  resolução é a do aplicativo (`FeatureAccess`): **exceção do escritório; sem exceção, a chave global e o plano** para
  os módulos vendidos por plano, e só a chave global para os demais (onboarding, portal do cliente); os direitos
  comerciais seguem `Plan.features`. A coluna Planos leva a Planos › Funções. Habilitar uma funcionalidade não concede
  acesso: as permissões por perfil continuam valendo. As revisões por IA saíram daqui para uma área própria do menu.
- **Revisões por IA:** revisão por IA de cada módulo, das integrações e do design system (ver
  [revisões](revisoes/README.md)). Aba **Alvos**: os alvos divididos pela função (design system, módulos e integrações),
  cada seção com o que pede ação primeiro (não íntegro ou erro, em andamento, sem revisão concluída e íntegros),
  filtros de situação e de tipo com a contagem de cada opção, busca por nome ou escopo e, em cada linha, **Revisar** (o
  modal escolhe a IA, ChatGPT, Codex CLI, Anthropic ou Claude Code, o modelo e a força do raciocínio) e **Relatório**. Aba **Histórico**: todas as revisões, com filtros de situação e alvo. Aba **Repositório**: as
  alterações que as revisões deixaram no código local, com o estado do repositório (leitura para toda a área Operação),
  o commit e o envio ao GitHub (só com escrita), que saíram de Integrações › GitHub. Acima das abas, os pré-requisitos
  que faltam e a revisão em andamento, com o atalho para acompanhar o relatório ao vivo.
- **Integrações:** visão geral com a situação, a fonte efetiva da configuração (servidor, painel, simulado), o último
  teste e as ações (testar, ligar e desligar quando a integração permite); a configuração fica no detalhe de cada uma.
  Itens: Asaas da plataforma, cobranças dos escritórios (Asaas e Efí, cada escritório com as próprias credenciais), e-mail
  (com a caixa de saída), armazenamento S3, Login com Google, buscas judiciais (JUS.BR, DataJud, DJEN, lista diária,
  conectores e CAPTCHA, com o relatório de cobertura por último), índices de cálculo, WhatsApp da plataforma (Visão
  geral, Conexão e Modelos; área Plataforma), Anthropic, OpenAI (abas Assinatura do ChatGPT, pelo Codex CLI com o
  código de dispositivo, e Chave de API; nasce desligada; detalhes em [revisões](revisoes/README.md#integração-openai-integrações--openai))
  e GitHub (só a conexão; o repositório fica em Revisões por IA). A precedência de configuração de cada integração não mudou (por exemplo,
  `ASAAS_API_KEY`, `SMTP_HOST` e `GOOGLE_CLIENT_ID` no servidor continuam valendo sobre o painel), e o cartão de cada
  integração indica quando a configuração vem do servidor. **Padrão das telas (12/11/2026):** a situação fica só no
  cabeçalho da página; abaixo, cartões com os dados em linhas com divisória e as ações no rodapé — "Configuração" em
  cada integração (`IntegrationCard`) e, nas Consultas judiciais, o cartão de situação de cada fonte ou tribunal
  (`StatusCard`: situação, identificação, último uso e último teste, com testar, reiniciar e remover no rodapé),
  seguido do cartão de configuração (`SettingsForm`: marcações em linha própria, campos em duas colunas e Salvar à
  direita) e dos cartões de uso e de histórico, sem cartão dentro de cartão. Remoções usam o botão destrutivo suave.
  Índices (Integrações › Índices) segue o mesmo padrão, com a paginação e as tabelas do design system.
- **Equipe Superadmin:** papéis (Super Admin, Suporte), áreas e perfis de acesso. Ninguém altera nem remove o próprio
  acesso, o Super Admin principal é protegido, o último Super Admin não pode ser removido e só quem tem acesso total
  gerencia a equipe (sem escalada de privilégio).
- **Atividades:** autor, ação, alvo, data e alterações; o detalhe abre sob demanda, sem segredos (credenciais e tokens
  chegam ocultos da auditoria), com exportação CSV.
- **Configurações:** **Geral** (contato da plataforma, cadastro e teste grátis), **Comunicação** (avisos e
  faixas aos escritórios e os vídeos da Central de ajuda), **Segurança** (e retenção dos dados, inclusive a das conversas do Atendimento), **Manutenção** e
  **Servidor** (área Operação): detalhes da VPS (nome do host, sistema, kernel, processador, IPs, DNS e tempo ligado),
  alteração do nome do host e dos servidores DNS pelo agente do servidor e a lista dos pedidos com o log. As regras de
  cobrança ficam em Cobranças › Regras.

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
| `GET /superadmin/support/…` (conversas, contadores, conversa, arquivos, modelos, agenda, respostas rápidas, ajustes) | Clientes, `platform.read` |
| `POST/PUT /superadmin/support/…` (abrir, mensagem, arquivo, modelo, assumir, devolver, encerrar, digitando, contato, respostas rápidas) | Clientes, `platform.support.reply` |
| `GET /superadmin/support/assistant` | Clientes, `platform.read` |
| `PUT /superadmin/support/settings`, `PUT /superadmin/support/assistant`, `DELETE /superadmin/support/contacts/{id}` | Clientes, `platform.write` |
| `GET/PUT/DELETE /superadmin/integrations/whatsapp`, `…/overview`, `…/templates`, `PUT …/enabled`, `POST …/test`, `…/verify-token`, `…/refresh`, `…/webhook`, `…/numbers/{id}/use\|register`, `…/templates…` | Plataforma; alterar exige `platform.write` |
| `GET/PUT/DELETE /superadmin/integrations/github`, `PUT …/enabled`, `POST …/test`, `POST/GET …/github/tasks` | Operação; commit, envio e pull exigem `platform.ops.write` |
| `GET /superadmin/system`, `GET …/system/resources`, `GET …/system/releases/status`, `GET …/system/releases/notes/{id}`, `GET …/system/vps` | Operação, `platform.ops.read` |
| `POST /superadmin/system/actions/{action}`, `DELETE …/system/errors`, `POST …/system/releases`, `POST …/system/releases/{id}/cancel`, `POST …/system/releases/notes` (gerar), `PUT …/system/releases/notes` (salvar no CHANGELOG.md), `POST …/system/vps/hostname`, `POST …/system/vps/dns` | Operação, `platform.ops.write` |

Filtros novos em `GET /superadmin/tenants`: `deleted=only`, `ids` (exportação da seleção) e `status=PENDING_PAYMENT`
(situação da assinatura). `GET /superadmin/api-buscas/reference` foi removida com a tela.

## Operação

- O módulo Ops (`backend/app/Modules/Ops`, `frontend/apps/web/src/modules/ops`), o agente de operações do host
  (`services/ops-agent`, `infra/ops-agent`) e o terminal do engine (`ssh2`, `ws`, `/v1/terminal`) foram retirados. As 9
  tabelas do Ops (`Server`, `OpsOperation`…) estão arquivadas no esquema `arquivo_descontinuado` pela migration
  `2026_11_22_140000_archive_ops_tables` (ver [operação](operacao.md)).
- **Agentes do servidor** (`backend/app/Modules/Superadmin/System`). O contêiner não tem acesso ao
  Docker nem ao sistema: ele só grava pedidos em `storage/host-bridge` (montada no `app` em `/var/lib/orvya/host-bridge`,
  `HOST_BRIDGE_DIR`) e lê situação e log. No servidor, como root, uma vez: `sudo scripts/install-host-agents.sh`, que
  instala `orvya-deploy.path` e `orvya-host.path` (systemd). Nada do pedido é executado como comando; os agentes
  validam de novo.
  - **Troca de versão** (`scripts/deploy-agent.sh`, tabela `AppRelease`). A gaveta **Alterar versão** segue três
    etapas, nessa ordem: (1) as **notas da versão**, num campo só (curtas e objetivas, uma alteração por linha),
    geradas pela IA (opcional) e salvas no `CHANGELOG.md` da pasta da instalação pelo executor de revisões (tarefa
    `release.changelog`, `ReleaseChangelog`: a entrada da mesma versão é trocada, nunca repetida, e a de outra versão
    salva antes e não publicada sai); (2) o **commit e o envio ao GitHub**, liberados só depois de salvar as notas,
    para a entrada entrar no commit; (3) a **publicação**, liberada com as notas salvas e nada a commitar ou enviar
    (quando o commit e o envio pelo painel estão disponíveis). As notas salvas ficam em `system.release.notes` até a
    versão ser publicada (a gaveta reabre com elas), e o pedido com notas diferentes das salvas é recusado. Sem o
    executor de revisões, as notas vão com o pedido e o agente as acrescenta ao `CHANGELOG.md` depois da publicação,
    fora do commit. As versões até a 1.8.1 têm "Notas da revisão" e "Alterações realizadas" separadas; o histórico
    continua mostrando as duas. O agente grava `APP_VERSION` e `GIT_SHA` no `.env`,
    reconstrói as imagens a partir do código da pasta da instalação (`docker compose build`, com `COMPOSE_FILE` e
    `COMPOSE_PROFILES` do `.env`), recria todos os contêineres (o `setup` aplica as migrations), espera
    `/api/v1/readyz` e, se a versão ainda não estiver no `CHANGELOG.md`, acrescenta a entrada do pedido. Em falha,
    volta à versão anterior (as imagens são marcadas por versão). Concluída a troca, o agente apaga as imagens
    `orvya-php/*` das versões mais antigas e deixa só as da versão nova e as da anterior (a que estava no ar antes do
    pedido; se o pedido repetiu a versão, a mais recente entre as outras), menos as que algum contêiner ainda usa, e
    depois as camadas sem marcação (`prune_old_versions`, desde 25/11/2026: cada versão ocupava cerca de 10 GB e o
    disco chegou a 123 GB) e, por fim, o cache de build antigo (`docker builder prune -af --keep-storage`), ficando o
    usado mais recentemente até `BUILD_CACHE_KEEP` (padrão 15GB), para a versão seguinte não recompilar tudo. Cada imagem é construída por um só serviço do Compose (backend pelo `app`, engine pelo
    `engine`); os demais a usam com `pull_policy: never`. Duas construções da mesma imagem em paralelo derrubaram a
    troca para a 1.2.6 (14/11/2026: `image "orvya-php/engine:1.2.6": already exists`). Uma troca por vez (índice
    único parcial); só se cancela antes de o agente começar. Ao
    concluir, a versão informada aos aplicativos (`app.version`) acompanha. As notas das versões não aparecem mais no mural das telas
    públicas (desde 25/11/2026): ficam no histórico interno, e o que for novidade para os escritórios entra como notícia em
    Configurações › Comunicação › Notícias públicas. As notas podem ser geradas
    pela IA (tarefa `release.notes` do executor de revisões, que lê commits e diff desde a última versão concluída,
    inclusive o que ainda não tem commit, sem o `CHANGELOG.md`).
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
  desligados com o motivo ao lado. Na troca de versão, o commit e o envio esperam as notas salvas no `CHANGELOG.md`.
- **Trazer do GitHub** (tarefa `git.pull` do executor), só na troca de versão: busca o GitHub e integra na pasta da
  instalação os commits novos da branch atual, por merge (avanço direto quando não há commits locais; conflitos
  resolvidos pela IA e validados, como no envio; sem solução segura, o merge é desfeito). Nunca envia nada, nunca usa
  força nem rebase e é recusado com alterações sem commit. Com o GitHub à frente, a gaveta avisa que esses commits
  ficam fora da versão. Depois do pull, confira dependências e migrations antes de publicar.
- A seleção de banco (`DatabaseControl::loadSelection`, chamada em `bootstrap/app.php`) e as barreiras de manutenção
  (`DatabaseRuntime`, `DatabaseMaintenance`, `PgConnection`, `JobsService`) continuam: o banco efetivamente selecionado
  vale na inicialização, nos workers e nos testes (o `phpunit.xml` aponta `DATABASE_CONTROL_DIR` para uma pasta de
  teste, para a suíte nunca usar a seleção do ambiente). Só a administração pela tela (cadastro, troca e cópia) saiu;
  antes de publicar, confira que o ambiente de destino não depende de uma troca de banco em andamento.
- Filas, agendamentos, armazenamento, buscas judiciais e as verificações de saúde (`/healthz`, `/livez`, `/readyz`)
  continuam. As tarefas com falha são reenfileiradas pelo cartão Sistema do Painel (área Operação); os e-mails da
  plataforma, na integração de e-mail.

## Recursos descontinuados

Continuam fora do painel e do código: assinatura digital (envelopes, PAdES), certificados A1 do escritório, WhatsApp
por escritório (o da plataforma voltou para o Atendimento), intimações eletrônicas individuais, Google Maps e o terminal web/SSH. Continuam: `arquivo_descontinuado` e suas
proteções, o aviso e o prazo de exportação, as exportações no detalhe do escritório, a imutabilidade dos documentos
assinados, os certificados técnicos da Efí, o certificado JUS.BR/PJe da plataforma, as publicações (DIARIO/DJEN) e as
assinaturas comerciais. Ver [descontinuados](descontinuados.md).

## Testes

Backend (`backend/tests/Feature`): `SuperadminTest`, `SuperadminAccessTest`, `SuperadminOperationsTest`,
`SuperadminPanelTest` (indicadores, lotes, equipe, cobranças, funcionalidades e integrações), `SuperadminSystemTest`
(uso do servidor, ações, últimos erros, troca de versão com o agente, VPS, notas geradas e salvas no `CHANGELOG.md`
antes do commit), `SubscriptionAdminTest` e
`Reviews/*` (área de trabalho, agente, servidor MCP e Claude Code, API das revisões, Anthropic e GitHub, operações de
Git com repositório real em pastas temporárias), `SupportChatTest` e `WhatsAppIntegrationTest` (Atendimento e
Integrações › WhatsApp, com a Meta simulada em `WhatsAppMetaFake`), `SupportAssistantTest` e `SupportAssistantInviteTest`
(assistente de IA, com o modelo roteirizado e a Anthropic sem rede). Frontend (`frontend/apps/web/src/modules/superadmin`): testes das
telas (entre eles `pages/reviews/ReviewsPage.test.tsx`, com a divisão dos alvos, os filtros, a revisão em andamento,
os pré-requisitos e o repositório, e `pages/billing/BillingPage.test.tsx`, com a aba Regras), das rotas e dos
redirecionamentos (`routes.test.tsx`), da troca de versão (`pages/system/ReleaseDrawer.test.tsx`: notas salvas antes do
commit, do envio e da publicação), do Atendimento (`pages/support/SupportPage.test.tsx` e `AssistantDrawer.test.tsx`) e do WhatsApp
(`pages/integrations/whatsapp/WhatsAppPanel.test.tsx`), do menu (`src/layouts/superAdminNav.test.ts` e `SuperAdminShell.test.tsx`), das listagens montadas com `Table`/`Pagination`/`SearchBox`/`BulkBar` e `useListParams`
(`kit/listing.test.tsx`), das abas com `useUrlTab` (`kit/tabs.test.tsx`) e, em `src/components/formModal.test.tsx`, da
gaveta e do `FormModal`.
Ponta a ponta (`tests/e2e/tests`): `40-superadmin-panel` (menu, listas com busca,
filtros, paginação e ordenação, gavetas, abas na URL, redirecionamentos das URLs antigas, permissões por área,
impersonação e revisões; é o que o CI roda), `35-superadmin-review` (perfis e bloqueios reais), `30-superadmin` e
`30-billing` (fluxos completos; dependem da caixa do Mailpit pela própria instalação, que o modo HMR não expõe),
`08-ui-audit` (todas as páginas em 1366, 768 e 390px) e `09-ux-integrity`. As specs do Ops, do banco de dados, do
terminal e da antiga troca de versão por SSH foram apagadas com os recursos. Os resultados da última execução estão no relatório da
entrega.
