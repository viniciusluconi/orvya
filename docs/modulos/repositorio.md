# Repositório (Super Admin › Repositório)

Operações de Git pelo painel: o estado do código local da instalação, o commit, o envio ao GitHub e, na troca de
versão, o pull do GitHub. É ferramenta de desenvolvimento: desligada em produção (`GIT_PANEL_ENABLED`; o nome antigo,
`REVIEWS_ENABLED`, ainda vale), com as rotas nem registradas e o item do menu escondido (`features.gitPanel` do
`/auth/me`). Até 01/12/2026 a área se chamava Revisões por IA e tinha também as revisões de código pela IA, que saíram
(ver [descontinuados](descontinuados.md)).

## Como funciona

- **Executor** (`php artisan orvya:admin-tasks-worker`, serviço `reviewer` do Compose, perfil `review`): roda o código da
  própria imagem, com a raiz do repositório montada em `/workspace` (`REVIEW_WORKSPACE`), e atende a fila `AdminTask`
  que o painel preenche. Cada tarefa roda num processo próprio (`orvya:admin-task-run`), uma por vez e com teto de
  45 minutos; o laço segue gravando o sinal de vida (`ExecutorStatus`, chave `repository:executor` no cache) com a
  situação do repositório e a tarefa em andamento. Não abre porta nem aceita comando externo.
- **Tarefas** (`AdminTaskService::KINDS`): `git.status` (leitura), `git.commit`, `git.push` e `git.pull` (escrita),
  `github.test` e `release.changelog` (as notas da versão no `CHANGELOG.md`, pela troca de versão). O índice único
  parcial `AdminTask_single_git_key` admite uma só operação de Git ativa (409 na segunda).
- **Commit** (`GitAssistant::commit`): um commit com tudo o que está pendente, com a mensagem informada (obrigatória;
  a primeira linha é o resumo). Recusa com merge ou rebase interrompido, conflito ou HEAD destacado.
- **Envio** (`GitAssistant::sync`): busca o GitHub, integra o remoto por merge quando ele está à frente (sem reescrever
  histórico) e envia. Nunca usa push forçado nem rebase. Com conflito, o merge é desfeito, nada muda e a resolução fica
  manual, no servidor.
- **Pull** (`GitAssistant::pull`, só na troca de versão): a mesma integração, sem enviar nada; exige o repositório sem
  alterações pendentes.
- Hooks e fsmonitor do repositório nunca rodam. Commit, envio e pull exigem escrita na área Operação
  (`platform.ops.write` e `platform.write`) e ficam registrados em Atividades.

## GitHub

Token cifrado em `integrations.github` (`GITHUB_TOKEN` no servidor tem prioridade), mascarado na tela e enviado só no
cabeçalho da requisição pelo ambiente do processo (`http.extraHeader`), nunca na linha de comando nem na URL. Ligar e
desligar não apaga o token. O teste (`github.test`) faz um `ls-remote` no `origin`.

Rotas (área Operação; leitura com `platform.ops.read`, o resto com `platform.ops.write`): `GET|PUT|DELETE
/superadmin/integrations/github`, `PUT …/github/enabled`, `POST …/github/test`, `POST …/github/tasks` e
`GET …/github/tasks/{id}`.

## Arquivos

| Camada | Arquivos |
| --- | --- |
| Backend | `backend/app/Modules/Repository/`: `RepositoryModule`, `routes.php`, `GitHubController`, `GitHubSettingsService`, `Schemas`, `Git/` (`GitRepository`, `GitHubService`, `GitAssistant`), `Tasks/` (`AdminTaskService`, `ExecutorStatus`), `Console/` (`AdminTasksWorkerCommand`, `AdminTaskRunCommand`); `backend/config/repository.php` |
| Frontend | `frontend/apps/web/src/modules/superadmin/pages/repository/` (`RepositoryPage`, `git.tsx` com as `GitOperations`, usadas também na troca de versão), `pages/integrations/GitHubPanel.tsx` e `executor.ts` |
| Testes | `backend/tests/Feature/Repository/GitTasksTest.php` (repositório real em pastas temporárias, sem rede) |

## Como subir

```bash
docker compose --profile review up -d --build
```
