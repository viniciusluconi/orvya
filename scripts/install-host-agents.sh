#!/usr/bin/env bash
# Instala no servidor os agentes do Super Admin (systemd). Rode uma vez, como root, na pasta da instalação:
#   sudo scripts/install-host-agents.sh
# - orvya-deploy: troca de versão pelo Painel (scripts/deploy-agent.sh);
# - orvya-host: nome do host e servidores DNS por Configurações › Servidor (scripts/host-agent.sh).
# Os agentes observam storage/host-bridge, montada no contêiner app em /var/lib/orvya/host-bridge.
set -euo pipefail
ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
BRIDGE="$ROOT/storage/host-bridge"
[[ $EUID -eq 0 ]] || { echo "Rode como root (sudo)."; exit 1; }
command -v docker > /dev/null || { echo "Docker não encontrado."; exit 1; }

chmod +x "$ROOT/scripts/deploy-agent.sh" "$ROOT/scripts/host-agent.sh"
mkdir -p "$BRIDGE/deploy/requests/done" "$BRIDGE/deploy/status" "$BRIDGE/host/requests/done" "$BRIDGE/host/status"
# www-data (uid 33) do contêiner grava os pedidos; o agente (root) grava situação e log.
chown 33:33 "$BRIDGE/deploy/requests" "$BRIDGE/deploy/status" "$BRIDGE/host/requests" "$BRIDGE/host/status"

cat > /etc/systemd/system/orvya-deploy.service <<UNIT
[Unit]
Description=Orvya - troca de versão solicitada pelo Super Admin
After=docker.service
Requires=docker.service

[Service]
Type=oneshot
WorkingDirectory=$ROOT
ExecStart=$ROOT/scripts/deploy-agent.sh
TimeoutStartSec=3600
UNIT

cat > /etc/systemd/system/orvya-deploy.path <<UNIT
[Unit]
Description=Orvya - observa pedidos de troca de versão

[Path]
PathExistsGlob=$BRIDGE/deploy/requests/*.version
Unit=orvya-deploy.service

[Install]
WantedBy=multi-user.target
UNIT

cat > /etc/systemd/system/orvya-host.service <<UNIT
[Unit]
Description=Orvya - nome do host e DNS solicitados pelo Super Admin

[Service]
Type=oneshot
WorkingDirectory=$ROOT
ExecStart=$ROOT/scripts/host-agent.sh
TimeoutStartSec=300
UNIT

cat > /etc/systemd/system/orvya-host.path <<UNIT
[Unit]
Description=Orvya - observa pedidos de configuração do servidor

[Path]
PathExistsGlob=$BRIDGE/host/requests/*.req
Unit=orvya-host.service

[Install]
WantedBy=multi-user.target
UNIT

systemctl daemon-reload
systemctl enable --now orvya-deploy.path orvya-host.path
"$ROOT/scripts/host-agent.sh" --state
date -Iseconds > "$BRIDGE/deploy/agent-installed"
date -Iseconds > "$BRIDGE/host/agent-installed"
echo "Agentes instalados."
echo "Situação: systemctl status orvya-deploy.path orvya-host.path"
echo "Logs:     journalctl -u orvya-deploy.service -u orvya-host.service"
