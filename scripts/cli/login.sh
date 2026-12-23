#!/bin/sh
# Entrada do root pela CLI do Superadmin (docs/modulos/cli.md). O systemd abre um destes por tentativa, como o usuário orvya-cli,
# com a conexão do serviço (gateway.py) na entrada e na saída. O su lê a senha na primeira linha e é o único que decide se ela
# vale, com as mesmas regras de quem entra pelo terminal do servidor (PAM). Certa, o agente segue com o resto da conexão.
LC_ALL=C su --shell /usr/bin/python3 root -- -I "$(dirname "$0")/agent.py"
# Sem a senha certa, quem espera do outro lado recebe só o código da falha (1: a senha não confere).
printf 'FIM %s\n' "$?" 2>/dev/null || true
