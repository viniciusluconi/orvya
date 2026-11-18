#!/usr/bin/env bash
# Orvya (Laravel): comandos do ambiente Docker em Linux, macOS e WSL.
set -euo pipefail
cd "$(dirname "$0")/.."

ensure_env() {
  [ -f .env ] && return 0
  cp .env.example .env
  for key in SESSION_SECRET ENCRYPTION_KEY; do sed -i.bak "s|^$key=\$|$key=$(openssl rand -base64 32 | tr -d '\n' | sed 's/[&|]/\\&/g')|" .env; done
  sed -i.bak "s|^APP_KEY=\$|APP_KEY=base64:$(openssl rand -base64 32 | tr -d '\n' | sed 's/[&|]/\\&/g')|" .env
  for key in POSTGRES_PASSWORD APP_DB_PASSWORD ADMIN_DB_PASSWORD REDIS_PASSWORD S3_SECRET_KEY; do sed -i.bak "s|^$key=\$|$key=$(openssl rand -hex 16)|" .env; done
  for key in ENGINE_TOKEN REALTIME_TOKEN; do sed -i.bak "s|^$key=\$|$key=$(openssl rand -hex 32)|" .env; done
  # Senha das contas fictícias: própria de cada instalação, nunca a do README.
  sed -i.bak "s|^DEMO_PASSWORD=\$|DEMO_PASSWORD=Demo-$(openssl rand -hex 8)|" .env
  rm -f .env.bak
  echo 'Arquivo .env criado com segredos locais.'
}

command="${1:-help}"
[ $# -gt 0 ] && shift
case "$command" in
  env) ensure_env ;;
  up) ensure_env; docker compose up -d --build "$@" ;;
  down) docker compose down "$@" ;;
  rebuild) ensure_env; docker compose build --no-cache "$@"; docker compose up -d "$@" ;;
  logs) docker compose logs -f --tail=200 "$@" ;;
  status) docker compose ps ;;
  shell) docker compose exec app bash ;;
  artisan) docker compose exec app php artisan "$@" ;;
  test) docker compose exec app php artisan test "$@" ;;
  reset) docker compose down -v; ensure_env; docker compose up -d --build ;;
  *) echo 'Comandos: up | down | rebuild | logs | status | shell | artisan | test | reset' ;;
esac
