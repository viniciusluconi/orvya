# Contatos

| Original | Novo |
| --- | --- |
| `apps/api/src/modules/contacts/contacts.controller.ts` | `backend/app/Modules/Contacts/ContactsController.php`, `routes.php` |
| `apps/api/src/modules/contacts/contacts.service.ts` | `backend/app/Modules/Contacts/ContactsService.php` |
| `packages/shared/src/schemas/contacts.ts` | `backend/app/Modules/Contacts/Schemas.php` |

**Rotas:** as 14 de `/contacts`, na ordem do controller original.

**Critérios de conclusão:** contrato de entrada e saída igual ao original (nomes, status, mensagens); isolamento por escritório; permissões por perfil; importação CSV e exportação XLSX; mesclagem com todos os vínculos.

**Testes:** `tests/Feature/ContactsTest.php`, 8 testes e 49 asserções aprovados: criação e formato JSON, validação com `fieldErrors`, 404 de outro escritório, sessão e CSRF, permissões, notificações e parâmetros repetidos, mesclagem, importação e exportação.

**Divergências:** nenhuma identificada. Telas ainda não conferidas no navegador.
