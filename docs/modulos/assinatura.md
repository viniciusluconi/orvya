# Módulo: assinatura digital

## Origem e destino

| Original (`orvya-main`) | Novo (`orvya-php/backend`) |
| --- | --- |
| `packages/shared/src/signatures.ts` | `app/Core/Shared/Signatures.php` |
| `packages/shared/src/schemas/signatures.ts` | `app/Core/Shared/Schemas/Signatures.php` |
| `signatures.controller.ts` | `app/Modules/Signatures/SignaturesController.php`, `PublicSignaturesController.php`, `SignatureCertificateController.php`, `routes.php` |
| `signatures.service.ts` | `SignaturesService.php` |
| `signing.service.ts` | `SigningService.php` |
| `seal.service.ts` | `SignatureSealService.php` |
| `pades.ts` | `Pades.php` |
| `evidence.ts` | `Evidence.php` (banco no PHP; JSON canônico e hash em `/v1/signatures/evidence/*`) |
| `signatures.module.ts` | `SignaturesModule.php` (`signature.invite`, `signature.seal`, cron `signature.maintenance`) |
| `compose.ts`, `pdf.ts`, `images.ts`, `id-document.ts`, `evidence-log.ts` | serviço Node, via `EngineClient` |

## Rotas (26, na ordem do controller)

- Escritório (16): `GET|POST /signatures`, `POST /signatures/upload`, `POST /signatures/batch`, `GET|PUT|DELETE /signatures/:id`, `PUT :id/fields`, `POST :id/send`, `:id/cancel`, `:id/retry`, `:id/signers/:signerId/link` (200), `:id/signers/:signerId/resend`, `GET :id/pdf`, `:id/files/:kind`, `:id/signers/:signerId/id-photos/:side`.
- Públicas (8): `POST /public/signatures/verify`, `GET :token`, `:token/document`, `:token/final`, `POST :token/code`, `:token/sign`, `:token/refuse`, `:token/id-photos`.
- Plataforma (2): `GET|POST /platform/signature-certificate`.

## Critérios de conclusão

- Mesmas rotas, decorators, mensagens e códigos: atendido, com as ressalvas abaixo.
- Ordem exigida pelos gatilhos: campos gravados com o envelope em `DRAFT`; ao assinar, só `value` e `filledAt` mudam (`signature_fields_frozen`); rascunho é excluído apagando o envelope e deixando o cascade levar as evidências (`signature_evidence_immutable`). Testado.
- Hash: gerado e conferido pelo código original no Node. `test_formato_do_hash_e_identico_ao_original` recalcula o hash de `CREATED` a partir do formato escrito à mão; o caso com localização confirma a cadeia íntegra com fracionários de 15 dígitos.
- Prova do e-mail compara o ISO em milissegundos gravado: os horários usam `Evidence::nowMs()`, sem microssegundos.

## Testes

`docker compose --project-directory orvya-php run --rm --no-deps setup php artisan test tests/Feature/SignaturesTest.php`

Resultado real: **21 passed, 257 assertions** (última execução). PAdES e `/id-document/analyze` simulados com `Http::fake()`; preparo, combinação, composição, relatório, imagens e evidências no serviço Node real. Banco, Redis e MinIO reais.

Casos portados: título pelo arquivo, isolamento e permissões, trava otimista e gatilho de campos, cota, FK entre envelopes, exclusão de rascunho, imagem/CPF/nascimento inválidos, documento em assinatura, revelação do link, grupos sequenciais, código por e-mail e cookie de prova, fotos (recusa, frente e verso, CPF), recusa, expiração pela manutenção, evidência imutável, selo com falha definitiva e retomada, selo com verificação pública, lease sem duplicar selo, vários documentos, limites, idempotência, limpeza em falha, visibilidade por documento, convite único, download da foto, lote (só `CANCEL`) e certificado.

### Não testado (sem declaração de equivalência)

- Selo com o serviço Java real: `Http::fake()` por instrução; validação PAdES real (`TOTAL_PASSED`) não foi exercida.
- OCR e rosto reais em `analyze` (cobertos só pelos testes do engine).
- DOCX com conteúdo externo: não há gerador de DOCX no teste; a recusa está no `prepare` do engine.
- Corrida real da cota (o original usa `Promise.all`; aqui os envios são sequenciais) e o SIGKILL do worker (simulado com o lease gravado).
- Modo somente leitura em `link`, ações de lote além de `CANCEL`, caminho feliz de `GET :id/pdf`, `Maps enrich` com chave, instalação de certificado bem-sucedida, limites de corpo de 8 e 4 MB (middleware já existente).
- O carimbo na página certa de cada via (`hasImage`, que dependia do pdf-lib no teste): conferidos número de páginas, largura e hash, não a imagem.

## Divergências e observações

- `GET /signatures/:id` e a verificação pública dependem do serviço Node para `verifyChain`: com ele fora do ar, respondem 503 `ENGINE_UNAVAILABLE`; no original era função local. Qualquer evidência nova também exige o serviço, com a chamada dentro da transação.
- A URL do PAdES vem só de `config('orvya.pades.url')` (`PADES_URL`); o apelido `ORVYA_PADES_URL` do original não existe no config.
- `/platform/signature-certificate` para usuário sem plataforma responde 404 (comportamento do `AuthGuard` já portado).
- `Pades.php` declara também as duas exceções; só são carregadas junto com a classe.
- Defeito mantido do original: `personId` é aceito na listagem e ignorado.

## Pendências

- **Selo PAdES com certificado real.** *Comportamento atual:* sem certificado instalado o selo fica pendente e o arquivo final não é publicado (`SignaturesTest::test_selo_aguarda_certificado_pronto_e_valido`, novo em 10/11/2026); o selo e a verificação pública só foram exercitados com o PAdES simulado. *Risco:* médio no primeiro uso real. *Próximo passo:* instalar um certificado de teste no serviço `pades` e conferir selo, verificação pública e `signature_expiry`.
- **Fotos de documento aceitas.** *Comportamento atual:* só a recusa foi exercitada no demo; a aceitação depende de uma foto real de RG/CNH (OCR e rosto no engine). *Próximo passo:* conferir com uma foto fictícia de documento de teste.
