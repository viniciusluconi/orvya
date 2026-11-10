#!/bin/sh
# Garante os diretórios graváveis também quando o código vem de um volume montado (desenvolvimento).
set -e
mkdir -p storage/framework/cache storage/framework/sessions storage/framework/views storage/logs bootstrap/cache /var/lib/orvya/database
chown -R www-data:www-data storage bootstrap/cache /var/lib/orvya/database 2>/dev/null || true
exec "$@"
