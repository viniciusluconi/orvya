# Recursos descontinuados: assinatura digital, certificados A1, WhatsApp e intimações eletrônicas

Removidos em 11/2026, no aplicativo e no Super Admin. Esta página registra o que saiu, o que ficou de propósito e como expurgar os dados preservados.

## O que saiu

| Recurso | Situação antes da remoção | Removido |
| --- | --- | --- |
| Assinatura eletrônica de documentos | Operacional: envelopes, signatários, campos, envio e reenvio, páginas públicas `/assinar/:token` e `/verificar`, código por e-mail, fotos de documento (OCR e rosto no engine), evidências encadeadas, relatório, selo PAdES pelo serviço Java e Google Maps nas evidências. O selo dependia de certificado instalado pelo Super Admin e ficava pendente sem ele. | Módulo `Signatures` (26 rotas, jobs `signature.invite` e `signature.seal`, cron `signature.maintenance`), telas, serviço `pades` e seu volume no Compose, rotas `/v1/signatures/*` do engine, dependências exclusivas (`tesseract.js`, `@tesseract.js-data/por`, `onnxruntime-node`, `@pdf-lib/fontkit`, `pdfjs-dist`), modelo de rosto, fontes e selos ICP-Brasil do PDF, integração Google Maps do Super Admin, cota `maxSignatureSends`, recurso `signatures` dos planos, métricas do workspace, preferência de notificação, alerta `signature_expiry`, e-mails `signature.*`. |
| Certificado digital A1 do escritório | Cadastro incompleto: upload de `.pfx`/`.p12` com senha cifrada e OAB, sem nenhum consumidor (nada lia o arquivo). | Aba "Certificado Digital", rotas `office/certificates`, métodos em `OfficeController` e `TeamsService`, modelo `DigitalCertificate`, schema `certificate`. |
| WhatsApp por escritório | Já indisponível: a tela só informava que não havia provedor conectado; não havia conector, credencial, job nem dependência. | Tela e rota `integrations/whatsapp` do escritório, campo `whatsappEnabled` dos planos, add-on `WHATSAPP_INTEGRATION`, flag `whatsapp`, textos promocionais e legais. Continua fora. O WhatsApp **da plataforma** voltou em 11/2026, só para o suporte do Orvya (Super Admin › Atendimento › WhatsApp): ver [atendimento pelo WhatsApp](atendimento-whatsapp.md). |
| Acesso, cadastro e recuperação de senha por SMS (SMS+) | Operacional desde 13/11/2026: com o SMS+ ligado no Super Admin, o cadastro confirmava o celular por SMS, o app só abria depois da confirmação do celular, o login oferecia **Receber código por SMS** e a recuperação de senha podia ir por SMS; o webhook do SMS+ atualizava o status de entrega. | Removido em 22/11/2026: `SmsMaisService`, `PhoneVerificationService`, `SmsWebhookController` e `#[AllowPendingPhone]`; rotas `auth/login/code`, `auth/login/code/verify`, `auth/login/link/verify`, `auth/phone/code`, `auth/phone/verify`, `webhooks/smsmais` e `superadmin/integrations/sms*`; `smsVerificationEnabled` em `/public/settings` e `phoneVerificationRequired` em `/auth/me`; a tela de confirmação do celular, o código por SMS do login e da recuperação, a aba SMS+ de Integrações. O celular continua obrigatório no cadastro, sem confirmação; o código do cadastro vai por e-mail e o celular de Meu perfil é salvo sem código (`PUT /auth/phone`). A migration `2026_11_22_160000_remove_sms_verification` apaga os tokens cifrados do SMS+ (`GlobalSetting` `sms.smsmais*`). Ficam no banco, sem uso novo, as tabelas `PhoneVerification`, `SmsMessage` e `LoginChallenge` e as colunas `User.phoneVerifiedAt`, `PendingSignup.channel` e `PasswordResetToken.channel`: os avisos pelo WhatsApp do Orvya (aceite no app e envios) e o atendimento (reconhecer a pessoa pelo número e a agenda da Nova conversa) passam a usar o celular da conta, confirmado ou não. |
| Intimações eletrônicas individuais (`INTIMACAO`) | Cadastro com captura parcial: a pesquisa guardava tribunais (`courtCodes`), e a captura do DJEN a cada 2 h consultava esses tribunais pelo nome/OAB. Credenciais de portal e certificado individual nunca existiram (a tela dizia que seriam pedidas depois). | Aba "Intimações eletrônicas", ramificações `INTIMACAO` do formulário, do schema, do serviço e do filtro `?kind=`, lista `SUBPOENA_COURTS`, coluna `courtCodes`; `kind` só aceita `DIARIO` (CHECK no banco e 422 na API). |

Ficam: assinaturas comerciais (`Subscription`), documentos comuns e vias assinadas já geradas (como documentos), certificados técnicos da Efí, TLS, CA do banco, o certificado da integração global JUS.BR/PJe, pesquisas por nome/OAB em diários (`DIARIO`), captura pelo DJEN, publicações já recebidas, importação CSV/JSON e distribuição aos responsáveis.

As 9 tabelas do módulo Ops, retirado na reformulação do Super Admin ([operação](operacao.md)), foram para o mesmo esquema em 18/11/2026 (migration `2026_11_22_140000_archive_ops_tables`, com os segredos dos agentes apagados). Não têm `tenantId`: não geram aviso aos escritórios nem entram na exportação, mas aparecem na listagem e saem no expurgo definitivo.

## O que a migration faz

`backend/database/migrations/2026_11_11_100000_archive_discontinued_signatures_certificates_intimacoes.php` roda sozinha no `orvya:setup` e não apaga dados de usuário nem arquivos:

- Move `Signature*` (7 tabelas, 7 tipos e os 2 gatilhos de imutabilidade) e `DigitalCertificate` para o esquema `arquivo_descontinuado`, sem as FKs para tabelas vivas: excluir documento, limpar o escritório ou apagar usuário não leva evidências por cascata.
- Copia as pesquisas `INTIMACAO` para `arquivo_descontinuado."PublicationSearchIntimacao"`, com os IDs das publicações que capturaram (`publicationIds`), e só então as apaga; as publicações continuam, sem o vínculo `searchId`.
- Tira da cota de armazenamento os artefatos e fotos arquivados. A via assinada que ainda é documento ativo continua contando como documento.
- Remove configuração sem dado de usuário: colunas `Plan.maxSignatureSends` e `Plan.whatsappEnabled`, `features.signatures`, `customLimits.maxSignatureSends`, add-on e flags, preferência `signatures`, links de notificação para `/app/assinaturas`, regra `signature_expiry`, a chave do Google Maps (`maps.google`) e e-mails `signature.*` pendentes (ficam `CANCELED`).
- Permissões do arquivo: `orvya_app` não acessa o esquema; `orvya_admin` só lê e apaga (para o expurgo do escritório excluído). A evidência continua imutável. A migration `2026_11_11_110000` cria o registro dos avisos (`AvisoEscritorio`) e tira o RLS forçado das tabelas do arquivo, para que o dono do esquema sem SUPERUSER (banco gerenciado) enxergue as linhas no expurgo.

Vias assinadas: o arquivo da via (em `tenants/<id>/signatures/`) é o mesmo do PDF final arquivado. Por isso a troca de arquivo segue recusada (`SIGNED_DOCUMENT_IMMUTABLE`), e a limpeza de conta do escritório remove o registro do documento, mas não esse arquivo.

## Aviso aos escritórios e prazo de 90 dias

- O cron diário `discontinuedArchive.notice` (09:20, `DiscontinuedArchiveService::notifyPending`) avisa uma única vez cada escritório não excluído que tem dados no arquivo: e-mail (`discontinued.notice`) e notificação importante no aplicativo para os administradores ativos (sem administrador, o titular), com o que foi preservado e a data-limite. O aviso fica em `arquivo_descontinuado."AvisoEscritorio"` (data, prazo de 90 dias, destinatários). Sem destinatário ativo o aviso fica pendente, inclusive quando há registro antigo com zero destinatários. Um novo aviso efetivo dá o prazo completo; vale o dia inteiro da data informada, no horário de Brasília.
- Até o prazo, um administrador pede a exportação a suporte@orvya.net, e o Super Admin a gera em Escritórios › Exportações, como qualquer exportação completa. O ZIP traz `data/arquivo_descontinuado/<Tabela>.jsonl` (sem campos `*Enc`/`*Hash`, imagens em base64) e, com arquivos, os PDFs e fotos em `tenants/<id>/signatures/`. Os arquivos de certificado A1 (`tenants/<id>/certificates/`) ficam fora: estão cifrados com a chave da plataforma, e o escritório tem o original.
- Pedido de guarda por mais tempo (obrigação legal, processo em andamento) recebido no prazo: registre no atendimento e não rode o expurgo até resolver (exporte para o escritório ou guarde o backup pelo período pedido).
- O expurgo do escritório excluído (`TenantsAdminService::purge`) apaga também as linhas dele em `arquivo_descontinuado`, inclusive o aviso, e os arquivos saem com o prefixo `tenants/<id>/`, como antes.

## Expurgo definitivo (manual)

Não roda no setup nem em produção sem decisão explícita. Faça antes o backup do banco e do bucket.

```bash
docker compose run --rm --no-deps setup php artisan orvya:expurgar-arquivo-descontinuado
```

Sem opções, só lista as tabelas, os registros e quantos arquivos seriam removidos. Para expurgar:

```bash
docker compose run --rm --no-deps setup php artisan orvya:expurgar-arquivo-descontinuado --executar --confirmar=EXPURGAR
```

O comando recusa `--executar` enquanto houver escritório não expurgado com dados sem aviso válido, com o prazo de 90 dias em curso ou com exportação na fila ou em execução. Mostra a data do último prazo. Na execução, o comando revalida essas condições sob trava exclusiva; um novo pedido de exportação não é registrado enquanto o expurgo está em execução. Depois disso, remove do armazenamento os artefatos, fotos de documento e certificados A1 que nenhum documento usa (inclusive documentos na lixeira), depois apaga o esquema `arquivo_descontinuado` inteiro e registra `platform.discontinuedArchive.purge` na auditoria. Se algum arquivo não puder ser removido, o esquema fica, para nova tentativa.

Fora do banco, ficam para decisão do responsável:

- O volume Docker do certificado do selo (`<projeto>_pades-certificate`). Saiu do Compose, mas o Docker não o apaga: `docker volume rm <projeto>_pades-certificate`, depois do backup.
- A chave do Google Maps apagada da configuração continua válida no Google Cloud até ser revogada lá.
- Variáveis `PADES_*`, `TSA_URL` e `GOOGLE_MAPS_API_KEY` que estejam num `.env` existente deixam de ser lidas e podem ser retiradas.

## Validação (10/11/2026, bancos descartáveis)

- **Instalação nova** (`orvya:setup` em banco vazio, com seeds de desenvolvimento): migrations, RLS e seeds concluídos; nenhuma tabela, tipo ou função de assinatura no esquema `public`.
- **Atualização** (banco preparado com o código anterior, seeds de desenvolvimento e dados sintéticos de assinatura, certificado A1, WhatsApp, Maps e intimações): os 2 envelopes, 8 artefatos, 2 evidências, 2 fotos, 2 certificados e 2 pesquisas de intimação foram para o arquivo; 54 documentos e 120 publicações continuaram (60 delas sem o vínculo com a pesquisa arquivada); a cota caiu exatamente os bytes dos artefatos e fotos arquivados, menos a via assinada; o expurgo de um escritório excluído apagou as linhas dele no arquivo; o expurgo manual removeu 5 arquivos, manteve a via assinada ativa e apagou o esquema; um novo `orvya:setup` depois do expurgo não fez nada.
- **Testes:** backend 1.265 testes, 4 falhas, todas presentes também na `main` neste ambiente (SMTP, Asaas da plataforma, ferramentas de cópia de banco e um caso de monitoramento); `RecursosDescontinuadosTest` 7/7 (rotas removidas, esquema `public`, CHECK de `kind`, expurgo do escritório, aviso único com prazo de 90 dias, expurgo recusado no prazo, exportação do arquivo sem segredos nem certificados); paridade de contratos com 93 divergências registradas em `accepted.json`; vitest 731/731; engine 94/94; `tsc` sem erros em web, shared, ui e engine.
- **Aviso e prazo** (banco de atualização): 2 escritórios avisados, 3 e-mails e 3 notificações, prazo de 90 dias registrado; a segunda execução do cron não repetiu nada; a exportação trouxe as 10 tabelas do arquivo e os PDFs e fotos, sem `tokenHash` nem certificados; o expurgo foi recusado com o prazo em curso e concluído depois dele.
