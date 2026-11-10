# ops-agent — arquivos de instalação

Instalados por `infra/scripts/install-ops-agent.sh` (idempotente, executar como root):

Requer Node 22 ou superior, instalado fora de `/root` e `/home` para respeitar `ProtectHome`.

| Arquivo | Destino |
|---|---|
| `orvya-ops-agent.service` | `/etc/systemd/system/` (usuário `orvya-ops`, sem grupo `docker`, sandbox systemd) |
| `50-orvya-ops.rules` | `/etc/polkit-1/rules.d/` (reiniciar/iniciar apenas as units da allowlist) |
| `orvya-logrotate.service` e `../systemd/orvya-backup.service` | `/etc/systemd/system/` (oneshots executados como root; o agente só pode iniciá-los) |
| `agent.json` | `/etc/orvya-ops/agent.json` (só é copiado se ainda não existir) |

Configuração em **JSON** (o agente não tem dependências npm; JSON é subconjunto de YAML 1.2).
O segredo HMAC fica em `/etc/orvya-ops/agent.env` (`OPS_AGENT_HMAC_SECRET`, mesmo valor do `.env` da api).
Opcional: `OPS_AGENT_HMAC_READ_SECRET` habilita a chave `primary-read`, restrita a GET e sem valores de ambiente nem
argumentos de containers. Para o worker usar só essa chave, deixe `OPS_AGENT_HMAC_SECRET` vazio no ambiente dele: o processo
prefere a chave completa quando as duas existem, e o Compose atual entrega o mesmo `.env` à api e ao worker. O instalador não
grava essa variável em `agent.env`; adicione-a manualmente.
As listas `protected*` do `agent.json` são acréscimos: as regras da plataforma (projeto `orvya`, nomes `orvya_*`, labels)
vêm de `apps/ops-agent/src/spec.ts` e valem mesmo com o arquivo antigo.
O `agent.json` deste diretório escuta em `0.0.0.0:7070`, mas o agente encerra conexões cujo IP não esteja em `allowedClients`
(loopback e redes Docker 172.16.0.0/12 — a api alcança via `host.docker.internal`). HMAC é sempre obrigatório.
Como o arquivo instalado não é sobrescrito, ele pode divergir deste modelo: confira `/etc/orvya-ops/agent.json`.
Mudanças na config exigem `systemctl restart orvya-ops-agent` (via SSH).


## Terminal CLI com abas

A página Super Admin → CLI abre shells como root por SSH com chave restrita e verificação do host.
Cada aba tem uma sessão no servidor tmux `orvya-cli`. O cadastro `CliTerminal` guarda o usuário,
nome e ordem de criação; a primeira aba retoma o identificador anterior, preservando sessões existentes.
Recarregar, navegar ou desconectar preserva o shell. Fechar uma aba exige confirmação e encerra apenas
sua sessão tmux; processos que se desvinculam do terminal (por exemplo, serviços) podem continuar.

`CLI_MAX_TABS` limita abas não encerradas por usuário (padrão 8, máximo 16).
`CLI_MAX_CONNECTIONS` limita conexões simultâneas por usuário em todas as janelas/workers
(padrão 16, máximo 64). As reservas de conexão ficam no Redis; os metadados das abas ficam no PostgreSQL.
Os limites atuais de conexão de 30 minutos, inatividade de 10 minutos e login recente de 15 minutos
continuam válidos. A desconexão por tempo não encerra o shell: o usuário pode autenticar novamente e retomá-lo.

Na atualização, aplique a migração `20261107130000_cli_terminal_tabs`, execute `db:rls` e atualize
`/usr/local/libexec/orvya-cli-shell` por `infra/scripts/install-cli.sh`, antes de disponibilizar a nova API/interface.
O fluxo normal `infra/scripts/redeploy.sh` já instala o helper; a inicialização da API aplica as migrações
quando `DATABASE_MIGRATE_URL` está disponível (caso contrário, aplique-as previamente com a credencial de migração).
O helper requer `tmux` e `flock` e mantém locks e marcadores de sessões encerradas em
`/var/lib/orvya-cli/sessions`, com permissões privadas. Não remova esses marcadores enquanto houver
conexões em trânsito: eles impedem que uma abertura atrasada recrie uma aba fechada.
Se o SSH falhar ao fechar, a aba fica com encerramento pendente; repetir o fechamento conclui a operação.

Validação: `cli.api.test.ts` cobre autorização, concorrência, tickets, imagens e encerramento individual;
`cli-shell.test.ts` usa um socket tmux temporário; `33-cli-tabs.spec.ts` e `33-cli-controls.spec.ts`
validam a interface com SSH/API simulados, sem executar comandos na VPS.
