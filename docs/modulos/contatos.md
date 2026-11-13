# Contatos

| Original | Novo |
| --- | --- |
| `apps/api/src/modules/contacts/contacts.controller.ts` | `backend/app/Modules/Contacts/ContactsController.php`, `routes.php` |
| `apps/api/src/modules/contacts/contacts.service.ts` | `backend/app/Modules/Contacts/ContactsService.php` |
| `packages/shared/src/schemas/contacts.ts` | `backend/app/Modules/Contacts/Schemas.php` |

**Rotas:** as 14 de `/contacts`, na ordem do controller original.

**Critérios de conclusão:** contrato de entrada e saída igual ao original (nomes, status, mensagens); isolamento por escritório; permissões por perfil; importação CSV e exportação XLSX; mesclagem com todos os vínculos.

**Testes:** `tests/Feature/ContactsTest.php`, 10 testes e 68 asserções aprovados (os dois últimos: conteúdo e formatação da planilha, e memória no teto): criação e formato JSON, validação com `fieldErrors`, 404 de outro escritório, sessão e CSRF, permissões, notificações e parâmetros repetidos, mesclagem, importação e exportação.

**Divergências:** nenhuma identificada.

**Telas:** conferidas no navegador em 10/11/2026 (Playwright, demo): lista, novo, mesclar, detalhe e edição, para os quatro perfis do Silva e o coordenador do Oliveira, sem erro de console nem resposta 4xx/5xx; um contato `REV-` foi criado pela tela (201).

**Aba Cobranças (12/11/2026):** com acesso ao financeiro e ao menos uma conta de cobrança credenciada, o detalhe do contato tem a aba Cobranças, depois de Honorários, com as cobranças vinculadas a ele em todas as contas (Asaas e Efí), inclusive as emitidas fora do Orvya depois de vinculadas em Cobranças › Vincular ao cadastro de contatos. A duplicidade de CPF/CNPJ que impede o vínculo automático aparece nesse modal, com o atalho para mesclar os contatos (ver `docs/modulos/asaas.md`).

## Pendências

- **Mesclar contatos não move os envelopes do ODSign (13/11/2026, para decisão).** *Comportamento atual:* `ContactsService::merge` leva para o contato mantido partes de processo, financeiro, documentos, cobranças, cálculos, atendimentos e acessos, mas não `OdsignEnvelope.contactId`: os envelopes do contato mesclado somem da aba **Assinaturas** do contato mantido (continuam no ODSign e na lista de envelopes). *Próximo passo:* o responsável decide se os envelopes acompanham a mesclagem (uma linha no `merge`, com teste) ou ficam com o contato original como registro histórico; a recomendação é movê-los, como os documentos.

Sem outra pendência aberta. A exportação no teto de 20.000 contatos (recusa acima com `EXPORT_LIMIT_EXCEEDED`, como o original) passou a ler os contatos em blocos e gravar a planilha em streaming (`Core/Support/XlsxStream`): pico de 13 MB, antes 315 MB (§11 da revisão funcional; `ContactsTest::test_exportacao_no_teto_cabe_com_folga_na_memoria`).
