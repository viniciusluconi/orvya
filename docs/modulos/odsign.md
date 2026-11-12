# Módulo ODSign (assinatura eletrônica)

Integração nova, sem equivalente no Orvya original: cada escritório conecta a própria conta do [ODSign](https://docs.odsign.com.br/integracoes) e envia documentos para assinatura pelo Orvya, com todas as formas de envio e de autenticação da API v1, acompanha cada destinatário, baixa o documento assinado e as provas e vincula os envelopes a contatos e processos. O item **ODSign** fica no menu lateral, depois de Documentos.

Fonte do contrato: `https://docs.odsign.com.br/api/openapi.yaml` (OpenAPI 3.1, conferido em 12/11/2026), as páginas de integrações da central de ajuda (visão geral, endpoints, webhooks, validação da assinatura, fluxo depois do envio e boas práticas) e as telas do app do ODSign.

## Arquivos

| Camada | Arquivos |
| --- | --- |
| Backend | `backend/app/Modules/Odsign/`: `OdsignClient` (API v1), `OdsignConnectionService` (conta do escritório), `OdsignEnvelopesService` (espelho, criação, ações, downloads, vínculos, arquivamento), `OdsignWebhooksService` e `OdsignWebhooksController` (webhooks), `OdsignController`, `Schemas`, `OdsignCatalog` (vocabulário da API), `OdsignModule` (jobs), `routes.php` |
| Banco | migration `2026_11_14_100000_create_odsign_integration`, tabelas `OdsignConnection` e `OdsignEnvelope` (RLS forçado com `tenant_isolation`, também em `database/sql/rls.sql`), models gerados |
| Frontend | `frontend/apps/web/src/modules/odsign/`: lista (`EnvelopesPage`), Configurar envelope (`EnvelopeComposePage`, `RecipientCard`), detalhes (`EnvelopeDetailPage`), configurações (`OdsignSettingsPage`), aba Assinaturas do contato (`ContactSignaturesTab`), ações e modais (`useEnvelopeActions`, `parts`) |
| Fora do módulo | item do menu (`AppShell`, `navIcons`), rotas (`router.tsx`), trilha (`NavigationBreadcrumb`), card em Configurações › Integrações, aba Assinaturas do contato, `features.odsign` em `/auth/me`, funcionalidade `odsign` no catálogo do Super Admin, ícones `signature`, `sms`, `chat` e `mark_email_read` (gerador `material-symbols.mjs`, v386) e `badge`, `call`, `contacts` no mapa `ICONS`, máscara da URL do webhook no nginx (`default.conf`, `default.hmr.conf` e o teste `nginx-logs`) |

## Conexão

Configurações em **ODSign › Configurações** (ou Configurações › Integrações), só para administradores do escritório:

1. Token da API (`ods_...`), criado no ODSign em Configurações › API, aba Tokens. O Orvya confere o token (`GET /envelopes?per_page=1`) antes de gravar, cifra com `Crypto` (v1) e importa em segundo plano os envelopes que ele alcança (`odsign.sync` completo). Prefira um usuário administrador dedicado à integração: o token de um remetente só alcança os envelopes dele.
2. Webhook: a tela mostra a URL do Orvya (`/api/v1/webhooks/odsign/tenant/{escritório}/{token}`) para cadastrar no ODSign, com todos os eventos de Envelope e Destinatário, e recebe o segredo `whsec_...` exibido uma vez pelo ODSign. "Gerar nova URL" troca o token da URL na hora.
3. Arquivamento automático: com a chave ligada (padrão), o PDF assinado dos envelopes vinculados a um contato ou processo entra em Documentos na conclusão. Cada envelope pode mudar a escolha.

Um `401` do ODSign marca a conexão como inválida (banner na lista e nas configurações) e chega à interface como `502 ODSIGN_UNAUTHORIZED`, nunca como `401`, que encerraria a sessão do Orvya.

## Rotas (18)

| Rota | Quem |
| --- | --- |
| `GET odsign/connection` | membros (detalhes só para administradores) |
| `PUT odsign/connection`, `POST odsign/connection/test`, `POST odsign/connection/webhook-url`, `DELETE odsign/connection` | `admin.access` |
| `GET odsign/envelopes`, `GET odsign/envelopes/counts`, `GET odsign/envelopes/export` (CSV), `POST odsign/sync` (`AllowReadOnly`) | membros |
| `POST odsign/envelopes` (multipart: `payload` JSON + `files[]`) | membros |
| `GET odsign/envelopes/{id}`, `PATCH odsign/envelopes/{id}` (vínculos), `POST .../send`, `POST .../resend`, `POST .../void`, `GET .../events`, `GET .../documents/{kind}`, `POST .../archive` | membros |
| `POST webhooks/odsign/tenant/{tenantId}/{token}` | `#[PublicRoute] #[SkipCsrf]` |

A funcionalidade `odsign` (Super Admin › Funcionalidades, ligada sem chave cadastrada) desliga o módulo para um escritório ou para todos: o menu some (`features.odsign`) e a API responde `403 FEATURE_DISABLED`. A interface só mostra o módulo quando `/auth/me` traz `features.odsign === true`, então um backend anterior ao módulo não exibe o item.

## O que a integração cobre

- **Envio**: até 10 documentos (PDF, JPG, PNG, DOC, DOCX, até 25 MB cada), carregados na hora ou escolhidos em Documentos do Orvya (o documento padrão vai em PDF) e, ao copiar um envelope concluído, o documento original dele; até 50 destinatários com função (assinatura obrigatória, presencial, apenas visualização, apenas cópia), forma de envio (e-mail, WhatsApp, SMS), forma de autenticação (link pessoal, assinatura manuscrita, token por e-mail, SMS ou WhatsApp, documento pessoal e selfie com documento), CPF/CNPJ antes de assinar, código para abrir por SMS ou WhatsApp (opção antiga da API), ordem de assinatura, assunto, mensagem, campos posicionados (assinatura, iniciais, data, nome, e-mail, empresa, cargo, texto, número, caixa de seleção, nota) e rascunho ou envio imediato. As regras da API são conferidas antes da chamada (token por e-mail só com envio por e-mail, celular para os tokens pelo celular etc.).
- **Pendências no envio**: o `422` do ODSign guarda o envelope como rascunho sem devolver o identificador; o Orvya localiza esse rascunho (mesmo assunto, criado agora), grava os vínculos e devolve `draftId`, para corrigir sem duplicar. Sem resposta na criação (tempo limite de 120 s), o aviso pede para atualizar a lista antes de repetir.
- **Acompanhamento**: espelho local (`OdsignEnvelope`) com as pastas do app do ODSign (todos, ação necessária, rascunhos, em curso, concluídos, expiram em breve, recusados e anulados), busca por assunto, destinatários (nome e e-mail) e identificador, período da última alteração, remetente, estado, contato e processo, ordenação por nome, estado e alteração, e exportação em CSV. Os detalhes são sempre conferidos no ODSign; sem resposta, mostram a última versão sincronizada, com o aviso.
- **Ações**: enviar rascunho, reenviar o convite, anular (motivos do app ou outro, até 200 caracteres), trilha de auditoria, abrir no ODSign o que a API não faz (assinar quando é a vez do usuário do token, corrigir, editar rascunho, ver as fotos do documento pessoal).
- **Downloads** (pelo servidor; o token nunca vai ao navegador): documento assinado, original, relatório (comprovante), trilha completa (.zip), contrato final e carimbo do tempo. O tipo do arquivo sai do `kind`, nunca da resposta.
- **Vínculos**: contato e processo por envelope (o contato também por destinatário, ao preencher com um contato do Orvya), aba Assinaturas do contato com o atalho "Enviar para assinatura" já preenchido, e "Salvar nos documentos do Orvya" (manual ou automático na conclusão), que grava o PDF como documento do contato e do processo, dentro da cota de armazenamento do plano.
- **Webhooks**: token da URL em tempo constante, `X-Signature` (HMAC-SHA256 do corpo bruto com o `whsec_...`) obrigatório, `test.ping` registrado como último evento, gravação idempotente em `WebhookEvent` (evento + envelope + destinatário + `sent_at`), estado do corpo aplicado na hora e processamento em fila (`odsign.webhook.process`, 6 tentativas) pelo detalhe do ODSign, porque a ordem de chegada não é garantida. Na conclusão e na recusa, quem criou o envelope pelo Orvya recebe o aviso no sino.
- **Conferência periódica**: `odsign.sync.all` às 7 e 37 de cada hora, com `from_date` desde a última alteração vista (10 min de sobreposição), recupera eventos perdidos, como recomenda o checklist de produção do ODSign.

## O que a API do ODSign não oferece (fica no app deles)

Modelos e "Salvar como modelo", pastas pessoais, contatos do ODSign, mensagem privada por destinatário, código de acesso combinado, lembretes e validade por envelope (valem os padrões da conta em Configurações › Conta › Padrões dos envelopes), correção de envelope enviado, exclusão e restauração (pasta Eliminados), assinatura pelo próprio app, fotos do documento pessoal e disponibilidade prévia das formas por plano e cota (o ODSign recusa no envio e o envelope fica como rascunho). A paginação segue a do Orvya (30, 60 ou 100 por página), e não a do app (5, 10, 25 ou 50).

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

`tests/Feature/OdsignFake.php` é a API v1 do ODSign em memória (`Http::fake` + `preventStrayRequests`): nenhuma chamada sai para o ODSign. As telas foram conferidas com Playwright e a API simulada (lista, menu de ações, detalhes, Configurar envelope vazio e preenchido, lista de formas de autenticação, configurações, tema escuro e celular).

## Publicação

O backend roda da imagem: as rotas, a migration e os jobs só entram depois do rebuild e de `orvya:setup` (migration `2026_11_14_100000` e `rls.sql`). Até lá, a interface (servida pelo Vite) não mostra o item, porque `/auth/me` ainda não traz `features.odsign`. A máscara da URL do webhook nos logs vale depois de recarregar o nginx.

## Pendências

- **Homologação com uma conta real não executada.** *Comportamento atual:* o contrato foi exercitado com o `OdsignFake`, construído a partir do OpenAPI e dos exemplos da documentação. *Risco:* médio no primeiro uso (formato de algum campo fora dos exemplos, como o `Content-Disposition` dos downloads). *Próximo passo:* conectar um token de uma conta de testes, enviar um rascunho e um envelope para o próprio e-mail ou celular e conferir o `Testar` do webhook.
- **Limite por envio do Orvya.** *Comportamento atual:* arquivos carregados na hora somam até 29 MB por envio (nginx e PHP); documentos já guardados no Orvya não contam nesse limite. *Próximo passo:* se for comum enviar arquivos maiores, subir os arquivos antes, um a um, para um armazenamento temporário.
