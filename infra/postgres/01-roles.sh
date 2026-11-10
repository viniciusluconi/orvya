#!/bin/bash
# Papéis de banco, com a mesma separação da aplicação original:
#  - orvya       : dono do esquema; aplica migrations e RLS.
#  - orvya_app   : runtime dos escritórios, sujeito a RLS (sem BYPASSRLS).
#  - orvya_admin : Super Admin, instalação, autenticação e jobs (BYPASSRLS), sempre auditado na aplicação.
set -e
psql -v ON_ERROR_STOP=1 --username "$POSTGRES_USER" --dbname "$POSTGRES_DB" <<-EOSQL
  DO \$\$ BEGIN
    IF NOT EXISTS (SELECT FROM pg_roles WHERE rolname = 'orvya_app') THEN
      CREATE ROLE orvya_app LOGIN PASSWORD '${APP_DB_PASSWORD}' NOSUPERUSER NOBYPASSRLS;
    END IF;
    IF NOT EXISTS (SELECT FROM pg_roles WHERE rolname = 'orvya_admin') THEN
      CREATE ROLE orvya_admin LOGIN PASSWORD '${ADMIN_DB_PASSWORD}' NOSUPERUSER BYPASSRLS;
    END IF;
  END \$\$;
  ALTER ROLE orvya_app NOSUPERUSER NOBYPASSRLS NOCREATEROLE NOCREATEDB NOREPLICATION;
  ALTER ROLE orvya_admin NOSUPERUSER BYPASSRLS NOCREATEROLE NOCREATEDB NOREPLICATION;
  CREATE DATABASE orvya_test OWNER ${POSTGRES_USER};
  CREATE EXTENSION IF NOT EXISTS pg_trgm;
  CREATE EXTENSION IF NOT EXISTS unaccent;
EOSQL
psql -v ON_ERROR_STOP=1 --username "$POSTGRES_USER" --dbname orvya_test -c "CREATE EXTENSION IF NOT EXISTS pg_trgm; CREATE EXTENSION IF NOT EXISTS unaccent;"
