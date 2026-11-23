# Documentos e publicações

Caminhos: origem em `apps/api/src/modules/` e `packages/shared/src/`; destino em `backend/app/`.

| Original | Novo |
| --- | --- |
| `documents/documents.controller.ts` | `Modules/Documents/DocumentsController.php`, `DocumentTemplatesController.php`, `routes.php` |
| `documents/documents.service.ts` | `Modules/Documents/DocumentsService.php` |
| `documents/templates.service.ts` | `Modules/Documents/TemplatesService.php` |
| `documents/docx-values.ts` | `Modules/Documents/DocxValues.php` |
| `documents/files.ts` | `Modules/Documents/Files.php` |
| `documents/docx.ts`, `docx-pdf.ts`, `html-export.ts` | `services/engine` (`/v1/documents/*`), chamado por `Modules/Documents/DocumentEngine.php` |
| `documents/documents.module.ts` | sem `DocumentsModule.php`: o original só declara controllers e services, sem jobs |
| `schemas/documents.ts` | `Core/Shared/Schemas/Documents.php`, `Modules/Documents/Schemas.php` |
| `documentVariables.ts` | `Core/Shared/DocumentVariables.php` |
| `publications/publications.controller.ts` | `Modules/Publications/PublicationsController.php`, `PublicationSearchesController.php`, `routes.php` |
| `publications/publications.service.ts` | `Modules/Publications/PublicationsService.php` |
| `publications/publication.provider.ts` | `PublicationProvider.php`, `ManualPublicationProvider.php`, `PublicationCsv.php` |
| `search-api/djen.provider.ts` (token `PUBLICATION_PROVIDER`) | `EnginePublicationProvider.php`, que chama `/v1/court/publications/fetchNew` |
| `publications/publication.rules.ts` | `PublicationRules.php` |
| `publications/publication-link.ts` | `PublicationLink.php` |
| `publications/publications.module.ts` | `PublicationsModule.php` (só o vínculo do provedor) |
| `schemas/publications.ts` | `Core/Shared/Schemas/Publications.php`, `Modules/Publications/Schemas.php` |

**Rotas:** 29 de documentos (16 em `/document-templates`, 13 em `/documents`) e 14 de publicações (4 em `/publication-searches`, 10 em `/publications`), na ordem dos controllers originais. A matriz registra 29/29 e 14/14.

**Jobs e crons:** nenhum nos módulos `documents` e `publications` do original. O único relacionado é `searchApi.publications`, do módulo `search-api` (ver Pendências).

**Vínculo com processos:** `MattersService::create` e `update` chamam `PublicationLink::linkPublicationsToMatters` nos mesmos pontos do original (ao criar com número; ao editar se o número mudou), em `try/catch`. Coberto de ponta a ponta por `PublicationsTest`.

**Critérios de conclusão:** cada service comparado método a método com o original; contrato de entrada e saída igual (nomes, status, mensagens); isolamento por escritório; permissões por perfil; armazenamento e cota; DOCX e PDF pelo serviço Node; transições concorrentes de publicação.

## Testes

Executados um arquivo por vez, em 09/11/2026:

| Arquivo | Resultado |
| --- | --- |
| `DocumentsTest.php` | 23 aprovados, 193 asserções |
| `DocumentsDocxTest.php` | 8 aprovados, 219 asserções, incluindo o caso com o serviço Node real |
| `DocumentsFilesTest.php` | 19 aprovados, 106 asserções |
| `DocumentsHttpTest.php` | 3 aprovados, 27 asserções, com multipart e corrida reais |
| `PublicationsTest.php` | 15 aprovados, 259 asserções |
| `PublicationsConcurrencyTest.php` | 3 aprovados, 21 asserções |
| `MattersTest.php` | 36 aprovados, 541 asserções |

`MattersTest.php` falhou uma vez (23 falhas, 13 aprovados, erro em `parent::setUp()`) e passou nas duas execuções seguintes sem nenhuma alteração de código. A causa não foi identificada; outros agentes trabalhavam no mesmo projeto naquele momento.

Todos os casos de `documents.api`, `documents-docx.api`, `publications.api` e `publications-concurrency.api` têm correspondente em PHP, além dos de publicações em `office-authorization`.

**Sem teste automatizado em PHP, portanto sem equivalência declarada:**

- Cancelar a leitura do armazenamento quando o cliente abandona o download (`files.test.ts`). `connection_aborted()` não simula isso na CLI.
- Falha do vínculo não derrubar o salvamento do processo (segunda metade do caso AUTZ-08). O `try/catch` foi conferido só por leitura.
- `docx.test.ts` e `docx-pdf.test.ts` existem em `services/engine`, mas não foram rodados nesta tarefa. Em PHP, o serviço real é exercitado por `test_servico_real_inspeciona_preenche_e_exporta`.
- Telas não conferidas no navegador.

## Divergências

- Serviço Node fora do ar: geração, validação e exportação respondem 503 `ENGINE_UNAVAILABLE`, e `capabilities` responde `pdfAvailable: false`. No original o código roda no próprio processo. A cota não é consumida (testado).
- Multipart: resolvido pelo REV-003 (`Core/Http/Multipart.php`); partes repetidas sem colchetes viram lista, como no multer (`DocumentsHttpTest` confere pelo PHP-FPM real).
- `fixFileName`: o PHP já recebe bytes UTF-8; só nomes que não são UTF-8 válido são lidos como latin1.
- Busca textual: `%` e `_` valem literalmente (`Db::likeEscape`, regra do guia); no Prisma funcionam como curinga. Sem teste específico neste módulo.
- `duplicate` corta o título em 190 pontos de código; o original corta em unidades UTF-16. Só difere com caracteres fora do plano básico.

**Comportamentos do original mantidos, possivelmente defeitos:**

- Excluir documento é exclusão lógica: a cota é devolvida e o objeto continua no armazenamento.
- `createFiles` não removia os objetos já gravados quando um arquivo do lote falhava (corrigido, §11 da revisão funcional).
- Data inválida como `31/02` no texto da publicação avança para março, como o `new Date` do V8.
- `createLink`, `createFromTemplate` e `update` de documento não geram auditoria.

## Alterações posteriores ao porte (13/11/2026)

A partir dos artigos da central de ajuda (artigo "Variáveis dos modelos", hoje fora deste repositório):

- **Logotipo do escritório.** Configurações › Escritório › **Logotipo** envia, troca e remove a imagem (PNG, JPEG ou GIF de até 1 MB, formato conferido pela assinatura do arquivo; `GET`/`POST`/`DELETE /office/logo`, só administradores). A chave fica em `Tenant.logoKey` (migration `2026_11_17_100000_office_logo`), o arquivo em `tenants/<id>/office-logo/`, fora da cota de armazenamento (como a foto do perfil). `TemplatesService::generate` envia a imagem ao serviço em toda geração de modelo Word (`DocumentEngine::fillDocx`, campo `logo` de `/v1/documents/docx/fill`, que o engine 1.1.3 já aceitava) e o `${Logo_escritório}` deixa de sair em branco. `GET /office` passou a trazer `hasLogo`; sem ele (API anterior), a tela não mostra o cartão.
- **Variáveis.** `${Titulo_eleitor_pessoa}` lê `documents.voter.number` (o que o formulário grava; `voterId` fica como reserva); `${IE_pessoa}` tem campo próprio, **Inscrição estadual** na pessoa jurídica (`documents.stateRegistration`, schemas PHP e Zod; o campo aparece a partir da API 1.1.4); `${Tratamento_pessoa}` sai por extenso (Sr., Dra.…) e `${Grau_processo}` com o rótulo (1º Grau…); `${Ficha_processo}` com os quatro dígitos da tela (0012); os polos usam o polo gravado na parte (`MatterParty.pole`) ou, sem ele, `Matters::matterPartyPole`, a mesma lista ampla da função `matter_party_pole` do banco (Apelante/Apelado, Agravante/Agravado, Requerida…), e terceiros incluem o polo `THIRD`.
- **PDF do cálculo salvo em Documentos** com a data no formato brasileiro: descrição "Cálculo - 01/10/2026" e arquivo "Cálculo - 01-10-2026.pdf" (antes 2026-10-01).
- **Erros do arquivo .docx** e da planilha de contatos mostram o motivo do servidor (campo `file`) no aviso, e não só "Revise os campos indicados".

## Armazenamento ilimitado (23/11/2026)

- Documentos, modelos, anexos e o PDF do cálculo não esbarram mais em cota: o armazenamento é ilimitado em todos os
  planos, no teste grátis e fora dele ([planos](planos.md)), e nenhum envio responde 402 por falta de espaço.
- O que este documento chama de cota passou a ser só o contador do espaço usado pelo escritório
  (`Tenant.storageUsedBytes`): sobe no envio e na cópia e desce na exclusão e na falha, sem corrida
  (`PlanLimitsService::reserveStorage` e `addStorage`, sem limite).

## Pendências

Situação conferida em 10/11/2026. Resolvido e retirado desta lista: o cron `searchApi.publications` (`0 */2 * * *`) está registrado em `Modules/SearchApi/SearchApiModule.php` e coberto em `SearchApiGatewayTest` (padrão do cron e entrega dos alertas); `MonitorsService::import` chama `PublicationLink::linkPublicationsToMatters` depois de criar o processo (novo `MonitorsTest::test_importar_vincula_as_publicacoes_ja_recebidas_do_numero_so_no_escritorio`, que falha sem a chamada); o seed de publicações foi portado em `database/seeders/Demo/DemoPublications.php` (o seed `rich` do demo grava 120 publicações, buscas em diários e buscas automáticas). Também retirado: a busca textual com `%` e `_` literais, coberta em `DocumentsTest::test_busca_trata_porcentagem_e_sublinhado_como_texto` (§14 da revisão funcional).

- `createFiles` sem limpeza quando um arquivo do lote falha: corrigido com aprovação (linhas numa transação; objetos gravados removidos e cota devolvida em falha; §11 da revisão funcional).
- **Teste do seed de publicações** (`publications-seed.api.test.ts`). *Comportamento atual:* sem equivalente automatizado, porque o seed de demonstração recusa os ambientes `testing` e os bancos `*_test`. *Risco:* baixo (o seed só alimenta o demo). *Próximo passo:* se for útil, um teste que rode `DemoPublications::seed` com um `DemoContext` montado sobre um escritório de teste.
