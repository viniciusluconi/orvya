# Módulo ODSign (assinatura eletrônica)

Integração nova, sem equivalente no Orvya original: cada escritório conecta a própria conta do [ODSign](https://docs.odsign.com.br/integracoes) e envia documentos para assinatura pelo Orvya, com todas as formas de envio e de autenticação da API v1, acompanha cada destinatário, baixa o documento assinado e as provas e vincula os envelopes a contatos e processos. O item **Assinaturas eletrônicas** fica no menu lateral logo abaixo da Área de trabalho, com o ícone comum `signature` e as cores dos demais itens (pedido do responsável em 13/11/2026; antes usava o símbolo e as cores do ODSign).

Fonte do contrato: `https://docs.odsign.com.br/api/openapi.yaml` (OpenAPI 3.1, conferido em 12/11/2026), as páginas de integrações da central de ajuda (visão geral, endpoints, webhooks, validação da assinatura, fluxo depois do envio e boas práticas) e as telas do app do ODSign.

## Arquivos

| Camada | Arquivos |
| --- | --- |
| Backend | `backend/app/Modules/Odsign/`: `OdsignClient` (API v1), `OdsignConnectionService` (conta do escritório), `OdsignEnvelopesService` (espelho, criação, ações, downloads, vínculos, arquivamento), `OdsignWebhooksService` e `OdsignWebhooksController` (webhooks), `OdsignController`, `Schemas`, `OdsignCatalog` (vocabulário da API), `OdsignModule` (jobs), `routes.php` |
| Banco | migration `2026_11_14_100000_create_odsign_integration`, tabelas `OdsignConnection` e `OdsignEnvelope` (RLS forçado com `tenant_isolation`, também em `database/sql/rls.sql`), models gerados |
| Frontend | `frontend/apps/web/src/modules/odsign/`: lista (`EnvelopesPage`), Configurar envelope (`EnvelopeComposePage`, `RecipientCard`), detalhes (`EnvelopeDetailPage`), configurações (`OdsignSettingsPage`), aba Assinaturas do contato (`ContactSignaturesTab`, com o menu Mais ações de cada envelope), ações e modais (`useEnvelopeActions`, com excluir, "Anular e excluir" e restaurar; `parts`, com o `VoidModal` nos dois modos; `BulkDialogs` para anular e vincular em lote) |
| Fora do módulo | item do menu (`AppShell`, no fim do menu, com o símbolo da marca em `modules/odsign/OdsignSymbol` no ultramar oficial e o fundo lavanda da marca no hover e no ativo; tokens `identity-odsign` e `identity-odsign-soft`), rotas (`router.tsx`), trilha (`NavigationBreadcrumb`), item ODSign do menu secundário de Configurações › Integrações (`/app/integrations/odsign`, que abre as mesmas configurações pelo `OdsignSettings`), card Assinaturas eletrônicas na Área de trabalho (`WorkspaceOverview` e `useCompletedEnvelopes`), aba Assinaturas do contato, `features.odsign` em `/auth/me`, funcionalidade `odsign` no catálogo do Super Admin, ícones `signature`, `sms`, `chat` e `mark_email_read` e as variantes preenchidas de `edit_document`, `block` e `edit` dos selos de estado (gerador `material-symbols.mjs`, v386) e `badge`, `call`, `contacts` no mapa `ICONS`, máscara da URL do webhook no nginx (`default.conf`, `default.hmr.conf` e o teste `nginx-logs`) |

## Conexão

Configurações em **ODSign › Configurações** (ou Configurações › Integrações › ODSign, no menu secundário), só para administradores do escritório:

1. Token da API (`ods_...`), criado no ODSign em Configurações › API, aba Tokens. O Orvya confere o token (`GET /envelopes?per_page=1`) antes de gravar, cifra com `Crypto` (v1) e importa em segundo plano os envelopes que ele alcança (`odsign.sync` completo). Prefira um usuário administrador dedicado à integração: o token de um remetente só alcança os envelopes dele.
2. Webhook: a tela mostra a URL do Orvya (`/api/v1/webhooks/odsign/tenant/{escritório}/{token}`) para cadastrar no ODSign, com todos os eventos de Envelope e Destinatário, e recebe o segredo `whsec_...` exibido uma vez pelo ODSign. "Gerar nova URL" troca o token da URL na hora.
3. Arquivamento automático: com a chave ligada (padrão), o PDF assinado dos envelopes vinculados a um contato ou processo entra em Documentos na conclusão. Cada envelope pode mudar a escolha.

Um `401` do ODSign marca a conexão como inválida (banner na lista e nas configurações) e chega à interface como `502 ODSIGN_UNAUTHORIZED`, nunca como `401`, que encerraria a sessão do Orvya.

## Rotas (19)

| Rota | Quem |
| --- | --- |
| `GET odsign/connection` | membros (detalhes só para administradores) |
| `PUT odsign/connection`, `POST odsign/connection/test`, `POST odsign/connection/webhook-url`, `DELETE odsign/connection` | `admin.access` |
| `GET odsign/envelopes`, `GET odsign/envelopes/counts`, `GET odsign/envelopes/export` (CSV), `POST odsign/sync` (`AllowReadOnly`) | membros |
| `POST odsign/envelopes` (multipart: `payload` JSON + `files[]`) | membros |
| `GET odsign/envelopes/{id}` (também o excluído), `PATCH odsign/envelopes/{id}` (vínculos), `POST .../send`, `POST .../resend`, `POST .../void`, `DELETE odsign/envelopes/{id}` (exclui do Orvya; em curso, com `reason` no corpo, anula antes), `POST .../restore`, `GET .../events`, `GET .../documents/{kind}`, `POST .../archive` | membros |
| `POST webhooks/odsign/tenant/{tenantId}/{token}` | `#[PublicRoute] #[SkipCsrf]` |

A funcionalidade `odsign` (Super Admin › Funcionalidades, ligada sem chave cadastrada) desliga o módulo para um escritório ou para todos: o menu some (`features.odsign`) e a API responde `403 FEATURE_DISABLED`. A interface só mostra o módulo quando `/auth/me` traz `features.odsign === true`, então um backend anterior ao módulo não exibe o item.

## O que a integração cobre

- **Envio**: até 10 documentos (PDF, JPG, PNG, DOC, DOCX, até 25 MB cada), carregados na hora ou escolhidos em Documentos do Orvya (o documento padrão vai em PDF) e, ao copiar um envelope concluído, o documento original dele; até 50 destinatários com função (assinatura obrigatória, presencial, apenas visualização, apenas cópia), forma de envio (e-mail, WhatsApp, SMS), forma de autenticação (link pessoal, assinatura manuscrita, token por e-mail, SMS ou WhatsApp, documento pessoal e selfie com documento), CPF/CNPJ antes de assinar, código para abrir por SMS ou WhatsApp (opção antiga da API), ordem de assinatura, assunto, mensagem, campos posicionados (assinatura, iniciais, data, nome, e-mail, empresa, cargo, texto, número, caixa de seleção, nota) e rascunho ou envio imediato. As regras da API são conferidas antes da chamada (token por e-mail só com envio por e-mail, celular para os tokens pelo celular etc.). O e-mail do destinatário é obrigatório só com envio por e-mail: com WhatsApp ou SMS fica opcional e, vazio, não segue para o ODSign (pedido do responsável em 16/11/2026; a API v1 ainda o exige, veja Pendências). Configurar envelope mostra, nesta ordem, Adicionar documentos, Adicionar destinatários e Vincular no Orvya abertos e Adicionar mensagem e Campos no documento recolhidos (o assunto vem do primeiro documento); um erro de validação abre a seção recolhida para o campo entrar no resumo. Em Documentos do Orvya, as caixas de seleção juntam vários documentos, mesmo de buscas diferentes, para incluir de uma vez (até o limite de 10).
- **Pendências no envio**: o `422` do ODSign guarda o envelope como rascunho sem devolver o identificador; o Orvya localiza esse rascunho (mesmo assunto, criado agora), grava os vínculos e devolve `draftId`, para corrigir sem duplicar. Sem resposta na criação (tempo limite de 120 s), o aviso pede para atualizar a lista antes de repetir.
- **Acompanhamento**: espelho local (`OdsignEnvelope`) com as pastas do app do ODSign (todos, ação necessária, rascunhos, em curso, concluídos, expiram em breve, recusados e anulados, e Excluídos, a Eliminados de lá, com o período e a ordem pela data da exclusão), busca por assunto, destinatários (nome e e-mail) e identificador, período da última alteração, remetente, estado, contato e processo, ordenação por nome, estado e alteração, e exportação em CSV (Atualizar e Exportar CSV ficam só com ícone no cabeçalho, como a engrenagem das configurações). A coluna Estado mostra, nos envelopes em curso, a barra de progresso e quem está na vez e, nos demais, o selo do estado no fundo suave do status, com o ícone preenchido (Concluído em verde, Rascunho em cinza, Recusado em vermelho, Expirado e A corrigir em âmbar). Os detalhes são sempre conferidos no ODSign; sem resposta, mostram a última versão sincronizada, com o aviso.
- **Ações**: enviar rascunho, reenviar o convite, anular (envelope em curso ou em correção; motivos do app ou outro, até 200 caracteres; não dá para desfazer), trilha de auditoria, abrir no ODSign o que a API não faz (assinar quando é a vez do usuário do token, corrigir, editar rascunho, ver as fotos do documento pessoal).
- **Excluir e restaurar** (pedido do responsável em 14/11/2026, porque rascunhos, enviados e os demais não saíam da lista): as regras do Eliminar do app do ODSign (central de ajuda, "Excluir e restaurar envelopes"). Rascunho, concluído, recusado, anulado e expirado saem direto, sem chamar o ODSign e sem a conta conectada; em curso ou a corrigir, "Anular e excluir" pede o motivo, anula no ODSign (`POST /envelopes/{id}/void`) e depois exclui, e sem o motivo a API responde `422 ODSIGN_DELETE_IN_PROGRESS`. Se o ODSign não encontra o envelope na conta conectada (eliminado lá ou de outra conta), a cópia sai só do Orvya, com o aviso; os detalhes marcam esse caso com `missing` e oferecem "Excluir do Orvya". A API do ODSign não exclui nem restaura: a cópia local fica marcada em `deletedAt`/`deletedById`, vai para a pasta Excluídos e sai das demais pastas, dos contadores, do contato e do processo; os avisos do envelope contam como lidos para todos (com `alert.read`), o webhook atrasado não avisa nem muda o estado dele, a conferência não o importa de novo e o arquivamento automático não roda. Detalhes, histórico e downloads continuam disponíveis, como no envelope eliminado do ODSign. Restaurar (`POST odsign/envelopes/{id}/restore`, idempotente) é também o Desfazer do aviso da exclusão. O excluído que muda de situação no ODSign depois da exclusão (um rascunho enviado pelo app deles, por exemplo) volta sozinho para as pastas; a comparação com a data da exclusão evita que uma leitura anterior a "Anular e excluir" o traga de volta. Na interface: Excluir no menu de cada envelope (lista, detalhes e aba Assinaturas do contato) e no aviso do rascunho, "Anular e excluir" nos envelopes em curso e Restaurar no botão principal, no menu e em lote na pasta Excluídos.
- **Ações em lote**: caixa de seleção em cada linha da lista (todas as pastas, com "Selecionar todos os N resultados") e da aba Assinaturas do contato, com Enviar rascunhos, Reenviar convites, Baixar documentos assinados (um por vez), Salvar nos documentos do Orvya, Vincular contato ou processo (um vínculo para todos; o campo em branco mantém o vínculo atual de cada envelope), Anular envelopes (um motivo para todos, no próprio modal, sem confirmação extra), Excluir envelopes (sem os em curso, como no Eliminar em lote do ODSign: anule antes) e, na pasta Excluídos, Restaurar envelopes. Valem as condições do menu de cada envelope: os que não se aplicam continuam selecionados e são ignorados, e o aviso final conta os processados e as falhas. Trocar de pasta ou de filtro limpa a seleção. No Histórico do envelope, os eventos escolhidos são copiados ou exportados em CSV (a trilha de auditoria não muda pelo Orvya).
- **Área de trabalho**: com o módulo ligado, o card Assinaturas eletrônicas, ao lado de Processos, mostra Em curso (contador `progress`), Concluídos hoje e Concluídos na semana (de domingo a sábado, como a agenda), com links para as pastas; os rótulos são curtos como os dos cards vizinhos, porque "Envelopes" em cada linha quebrava em telas de 1366 a 1536 px (o texto completo fica na dica). A API não tem os contadores de concluídos por data: o navegador conta pela data de conclusão, no fuso do usuário, os concluídos alterados nos últimos 7 dias (até 1.000), o que cobre a semana inteira.
- **Downloads** (pelo servidor; o token nunca vai ao navegador): documento assinado, original, relatório (comprovante), trilha completa (.zip), contrato final e carimbo do tempo. O tipo do arquivo sai do `kind`, nunca da resposta.
- **Vínculos**: contato e processo por envelope (o contato também por destinatário, ao preencher com um contato do Orvya), aba Assinaturas do contato com o atalho "Enviar para assinatura" já preenchido, e "Salvar nos documentos do Orvya" (manual ou automático na conclusão), que grava o PDF como documento do contato e do processo, dentro da cota de armazenamento do plano.
- **Webhooks**: token da URL em tempo constante, `X-Signature` (HMAC-SHA256 do corpo bruto com o `whsec_...`) obrigatório, `test.ping` registrado como último evento, gravação idempotente em `WebhookEvent` (evento + envelope + destinatário + `sent_at`), estado do corpo aplicado na hora e processamento em fila (`odsign.webhook.process`, 6 tentativas) pelo detalhe do ODSign, porque a ordem de chegada não é garantida.
- **Avisos**: envelope concluído, recusado, anulado ou expirado avisa no sino todos os usuários ativos do escritório, e não só quem enviou (vale também para os criados direto no ODSign), na categoria Documentos e com a preferência **Assinaturas eletrônicas (ODSign)** em Meu perfil › Notificações, que vem ligada. O webhook avisa a conclusão (com o resultado do arquivamento automático), a recusa (com o motivo) e a anulação (com o motivo); a conferência periódica e a abertura dos detalhes avisam as mudanças que o webhook não trouxe, como a expiração. Cada envelope gera um aviso por situação: o webhook repetido, a conferência e a abertura não avisam de novo, e a importação inicial não avisa.
- **Contador do menu**: o item ODSign mostra quantos desses avisos a pessoa ainda não abriu (`unseen` em `GET odsign/envelopes/counts`). Abrir os detalhes do envelope marca os avisos dele como lidos e publica `alert.read`, então o contador e o sino diminuem na hora. Com a API anterior, sem `unseen`, o item segue com o contador de Ação necessária.
- **Conferência periódica**: `odsign.sync.all` às 7 e 37 de cada hora, com `from_date` desde a última alteração vista (10 min de sobreposição), recupera eventos perdidos, como recomenda o checklist de produção do ODSign.

## O que a API do ODSign não oferece (fica no app deles)

Modelos e "Salvar como modelo", pastas pessoais, contatos do ODSign, mensagem privada por destinatário, código de acesso combinado, lembretes e validade por envelope (valem os padrões da conta em Configurações › Conta › Padrões dos envelopes), correção de envelope enviado, exclusão e restauração no ODSign (pasta Eliminados; o Orvya só exclui e restaura a própria cópia, na pasta Excluídos), assinatura pelo próprio app, fotos do documento pessoal e disponibilidade prévia das formas por plano e cota (o ODSign recusa no envio e o envelope fica como rascunho). A paginação segue a do Orvya (30, 60 ou 100 por página), e não a do app (5, 10, 25 ou 50).

## Testes (resultado real, 12/11/2026)

| Execução | Resultado |
| --- | --- |
| `tests/Feature/OdsignTest.php` (contêiner `review-checks`) | 13 passed (272 assertions) |
| `OdsignTest`, `RlsCoberturaTest`, `AuthTest` e afins (`--filter`) | 83 passed (889 assertions) |
| `backend-static` (PHPStan) | sem erros |
| `backend-style` (Pint) | sem apontamentos nos arquivos do módulo (os 2 restantes são anteriores: `2026_11_13_200000_phone_verification_sms.php` e `GoogleAuthTest.php`) |
| vitest: `src/modules/odsign`, `integrations`, `layouts`, `icons.coverage`, `ui.test`, `ux-integrity` | 79 passed (10 arquivos) |
| vitest `packages/shared/src/nginx-logs.test.ts` | 30 passed |
| `tsc --noEmit` (apps/web) | sem erros no módulo; resta 1 erro anterior, de trabalho em andamento (`superadmin/pages/tenant/MembersTab.tsx` importa `TenantFormModal`, que não existe) |

### Excluir, anular e excluir e restaurar (resultado real, 14/11/2026)

| Execução | Resultado |
| --- | --- |
| `backend-tests` com `--filter="Odsign\|RlsCobertura\|Alert"` (contêiner `review-checks`), com o teste novo da exclusão | 105 passed (1117 assertions) |
| `backend-static` (PHPStan) | sem erros |
| `backend-style` (Pint) | sem apontamentos nos arquivos do módulo (o restante é anterior: `2026_11_13_200000_phone_verification_sms.php`) |
| `frontend-types` e `frontend-lint` | sem erros |
| `frontend-tests` (vitest completo, com os 3 testes novos de excluir e restaurar) | 785 passed (130 arquivos) em `apps/web` e 207 passed em `packages/shared` |

As telas novas (menus, modais e pasta Excluídos) foram conferidas pelos testes de componente, não no navegador.

### E-mail opcional com WhatsApp ou SMS (resultado real, 16/11/2026)

| Execução | Resultado |
| --- | --- |
| `backend-tests` com `--filter=Odsign` (contêiner `review-checks`), com o teste novo do envio sem e-mail e da recusa do ODSign | 16 passed (427 assertions) |
| `backend-static` (PHPStan) e `backend-style` (Pint) | sem erros e sem apontamentos |
| `frontend-types` e `frontend-lint` | sem erros |
| `frontend-tests` (vitest completo) | 823 passed e 1 falha fora do módulo (`calculations/CalculationPage.test.tsx`, "aparece como indisponível na seleção": o `findByRole` passou do limite de 1 s com a máquina carregada; o arquivo passa isolado) em `apps/web`; 207 passed em `packages/shared` |
| vitest `odsign.test.tsx` e `CalculationPage.test.tsx` isolados | 16 passed |

O cartão de destinatário com WhatsApp e com SMS (E-mail opcional e recusa do ODSign no campo) foi conferido numa prévia isolada do componente, no Chromium; a tela Configurar envelope completa não foi aberta no navegador.

`tests/Feature/OdsignFake.php` é a API v1 do ODSign em memória (`Http::fake` + `preventStrayRequests`): nenhuma chamada sai para o ODSign. As telas foram conferidas com Playwright e a API simulada (lista, menu de ações, detalhes, Configurar envelope vazio e preenchido, lista de formas de autenticação, configurações, tema escuro e celular).

## Publicação

O backend roda da imagem: as rotas, a migration e os jobs só entram depois do rebuild e de `orvya:setup` (migration `2026_11_14_100000` e `rls.sql`). Até lá, a interface (servida pelo Vite) não mostra o item, porque `/auth/me` ainda não traz `features.odsign`. A máscara da URL do webhook nos logs vale depois de recarregar o nginx.

## Pendências

- **Homologação com uma conta real não executada.** *Comportamento atual:* o contrato foi exercitado com o `OdsignFake`, construído a partir do OpenAPI e dos exemplos da documentação. *Risco:* médio no primeiro uso (formato de algum campo fora dos exemplos, como o `Content-Disposition` dos downloads). *Próximo passo:* conectar um token de uma conta de testes, enviar um rascunho e um envelope para o próprio e-mail ou celular e conferir o `Testar` do webhook.
- **E-mail opcional com WhatsApp ou SMS depende do ODSign.** *Comportamento atual:* o Orvya aceita destinatário sem e-mail quando a forma de envio é WhatsApp ou SMS e não manda `recipients[i][email]`, mas a API v1 do ODSign (OpenAPI conferido em 16/11/2026) ainda exige o e-mail de todos. A recusa, uma validação de formato em inglês que não cria rascunho, volta em português no campo E-mail. *Risco:* enquanto a API não mudar, quem deixa o e-mail vazio precisa preenchê-lo e enviar de novo. *Próximo passo:* quando o ODSign aceitar destinatário só com o celular, mudar o padrão de `OdsignFake::$emailRequired` para `false`.
- **Limite por envio do Orvya.** *Comportamento atual:* arquivos carregados na hora somam até 29 MB por envio (nginx e PHP); documentos já guardados no Orvya não contam nesse limite. *Próximo passo:* se for comum enviar arquivos maiores, subir os arquivos antes, um a um, para um armazenamento temporário.
