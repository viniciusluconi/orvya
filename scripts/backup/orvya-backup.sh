#!/usr/bin/env bash
# Backup diário do Orvya em produção, guardado única e exclusivamente no AWS S3 (SSE-KMS).
# Gera banco, papéis, configuração e volumes numa pasta temporária, envia um .tar ao bucket, confere o hash do que
# voltou do destino e apaga a pasta. Nenhum conjunto fica no servidor: sem destino S3 válido, o backup não roda.
# Instalado em /usr/local/sbin/orvya-php-backup e chamado por orvya-php-backup.service (timer das 03:15).
# Configuração em /etc/orvya-backup/offsite.env: ORVYA_OFFSITE_TARGET (s3://bucket/prefixo), ORVYA_OFFSITE_ENCRYPTION=sse-kms,
# ORVYA_OFFSITE_KMS_KEY_ID (ARN), credenciais do usuário IAM orvya-backup-offsite (grava e lê, não apaga).
# Nunca apaga no destino: a retenção é política do bucket.
set -euo pipefail
umask 077
ROOT=${ORVYA_PHP_ROOT:-/opt/orvya}
PROJECT=${ORVYA_PHP_PROJECT:-orvya}
PG=${ORVYA_PHP_PG_CONTAINER:-${PROJECT}-prod-postgres}
WORK=${ORVYA_BACKUP_WORKDIR:-/var/tmp}
TARGET=${ORVYA_OFFSITE_TARGET:-}
KMS_KEY=${ORVYA_OFFSITE_KMS_KEY_ID:-}
FILES=(database.dump roles.sql production.env compose.production.yml minio.tar.gz database-control.tar.gz)

fail() { echo "Backup falhou: $1" >&2; exit 1; }

# O destino é obrigatório: não existe backup local de reserva.
[[ $TARGET =~ ^s3://[a-z0-9][a-z0-9.-]+(/[A-Za-z0-9._/-]*)?$ ]] || fail 'ORVYA_OFFSITE_TARGET deve ser s3://bucket/prefixo.'
[[ ${ORVYA_OFFSITE_ENCRYPTION:-} == sse-kms ]] || fail 'o backup só usa ORVYA_OFFSITE_ENCRYPTION=sse-kms.'
[[ $KMS_KEY =~ ^arn:aws[a-z-]*:kms:[a-z0-9-]+:[0-9]{12}:(key|alias)/[A-Za-z0-9/_-]+$ ]] || fail 'ORVYA_OFFSITE_KMS_KEY_ID deve ser o ARN da chave KMS do bucket.'
command -v aws >/dev/null || fail 'AWS CLI ausente no host.'
AWS=(aws)
[[ -z ${ORVYA_OFFSITE_S3_ENDPOINT:-} ]] || AWS+=(--endpoint-url "$ORVYA_OFFSITE_S3_ENDPOINT")

[[ -d $WORK && ! -L $WORK ]] || fail "pasta temporária inválida: $WORK."
exec 9>"$WORK/.orvya-backup.lock"
flock -n 9 || fail 'outro backup está em execução.'
# Com o lock, qualquer pasta restante é de execução interrompida e guarda segredos em claro.
rm -rf "$WORK"/orvya-backup.*

started=$(date -u +%Y-%m-%dT%H:%M:%SZ)
name=php-$(date -u +%Y%m%dT%H%M%SZ)
tmp=$(mktemp -d "$WORK/orvya-backup.XXXXXX")
trap 'rm -rf "$tmp"' EXIT
stage="$tmp/$name"
mkdir "$stage"

[[ $(docker inspect -f '{{.State.Running}}' "$PG" 2>/dev/null) == true ]] || fail "contêiner $PG parado."
docker exec "$PG" pg_dump -U orvya --format=custom orvya > "$stage/database.dump"
docker exec "$PG" pg_dumpall -U orvya --roles-only > "$stage/roles.sql"
install -m 600 "$ROOT/.env" "$stage/production.env"
install -m 600 "$ROOT/docker-compose.production.yml" "$stage/compose.production.yml"
image=$(docker inspect -f '{{.Config.Image}}' "$PG")
for spec in "${PROJECT}_miniodata:minio" "${PROJECT}_database-control:database-control"; do
  volume=${spec%%:*}; file=${spec#*:}
  docker volume inspect "$volume" >/dev/null || fail "volume ausente: $volume."
  docker run --rm --network none --read-only --user 0 --entrypoint tar -v "$volume:/data:ro" -v "$stage:/backup" "$image" \
    --exclude='./.minio.sys/tmp' -czf "/backup/$file.tar.gz" -C /data .
done

for file in "${FILES[@]}"; do [[ -s "$stage/$file" ]] || fail "arquivo vazio ou ausente: $file."; done
for file in minio database-control; do tar -tzf "$stage/$file.tar.gz" >/dev/null || fail "arquivo corrompido: $file.tar.gz."; done
# O índice do dump prova que o arquivo termina bem.
toc=$(docker exec -i "$PG" pg_restore --list < "$stage/database.dump") || fail 'dump ilegível.'
tables=$(grep -c 'TABLE DATA' <<<"$toc" || true)
(( tables > 0 )) || fail 'dump sem dados de tabelas.'
server=$(docker exec "$PG" psql -U orvya -d orvya -XAtc 'SHOW server_version')

(cd "$stage" && sha256sum -- "${FILES[@]}" > SHA256SUMS && sha256sum -c --quiet SHA256SUMS) || fail 'hashes não conferem.'
{
  printf '{\n  "version": 1,\n  "kind": "orvya-php",\n  "startedAt": "%s",\n  "completedAt": "%s",\n' "$started" "$(date -u +%Y-%m-%dT%H:%M:%SZ)"
  printf '  "gitCommit": "%s",\n  "project": "%s",\n  "postgres": "%s",\n  "tableDataEntries": %d,\n  "files": {\n' \
    "$(git -C "$ROOT" rev-parse --short HEAD 2>/dev/null || true)" "$PROJECT" "$server" "$tables"
  separator=''
  for file in "${FILES[@]}" SHA256SUMS; do
    printf '%s    "%s": { "bytes": %d, "sha256": "%s" }' "$separator" "$file" "$(stat -c %s "$stage/$file")" "$(sha256sum "$stage/$file" | cut -d' ' -f1)"
    separator=$',\n'
  done
  printf '\n  },\n  "confidentiality": "Contém segredos e dados privados. Manter só para root."\n}\n'
} > "$stage/manifest.json"

archive="$tmp/$name.tar"
tar -C "$stage" -cf "$archive" .
rm -rf "$stage"
sha=$(sha256sum "$archive" | cut -d' ' -f1)
remote="${TARGET%/}/$name.tar"
"${AWS[@]}" s3 cp --only-show-errors "$archive" "$remote" --metadata "sha256=$sha" --sse aws:kms --sse-kms-key-id "$KMS_KEY"
# Só conta como backup o que voltou do destino com o mesmo hash.
[[ $("${AWS[@]}" s3 cp --only-show-errors "$remote" - | sha256sum | cut -d' ' -f1) == "$sha" ]] || fail 'a cópia no S3 não confere.'
printf '{ "remote": "%s", "sha256": "%s", "bytes": %d, "tableDataEntries": %d, "postgres": "%s" }\n' \
  "$remote" "$sha" "$(stat -c %s "$archive")" "$tables" "$server"
