#!/usr/bin/env bash
# Instala o backup do Orvya no host: scripts em /usr/local/sbin e unidades em /etc/systemd/system.
# Os backups vão única e exclusivamente para o AWS S3 (/etc/orvya-backup/offsite.env); nada é guardado no servidor.
# Remove o fluxo antigo (conjunto local em /var/backups/orvya-php + envio separado às 04:15).
set -euo pipefail
[[ $(id -u) == 0 ]] || { echo 'Rode como root.' >&2; exit 1; }
here=$(cd "$(dirname "$0")" && pwd)
units="$here/../../infra/systemd"
[[ -f /etc/orvya-backup/offsite.env ]] || { echo 'Falta /etc/orvya-backup/offsite.env com o destino S3.' >&2; exit 1; }

install -m 0755 "$here/orvya-backup.sh" /usr/local/sbin/orvya-php-backup
install -m 0755 "$here/orvya-backup-age.sh" /usr/local/sbin/orvya-php-backup-age

# Fluxo antigo: envio separado e alerta com o nome antigo.
for unit in orvya-php-backup-offsite orvya-php-backup-offsite-age; do
  systemctl disable --now "$unit.timer" 2>/dev/null || true
  rm -f "/etc/systemd/system/$unit.service" "/etc/systemd/system/$unit.timer"
done
rm -f /usr/local/sbin/orvya-php-backup-offsite /usr/local/sbin/orvya-php-backup-offsite-age
rm -rf /etc/systemd/system/orvya-php-backup.service.d

for unit in orvya-php-backup.service orvya-php-backup.timer orvya-php-backup-age.service orvya-php-backup-age.timer; do
  install -m 0644 "$units/$unit" "/etc/systemd/system/$unit"
done
systemctl daemon-reload
systemctl enable --now orvya-php-backup.timer orvya-php-backup-age.timer
systemctl list-timers 'orvya-php-backup*' --no-pager
