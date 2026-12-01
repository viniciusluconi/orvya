#!/usr/bin/env bash
# Alerta de idade do backup do Orvya no AWS S3 (único destino dos backups): lê o destino (conjuntos php-*), não um registro local.
# Falha de listagem, destino vazio ou destino não configurado é alerta, nunca zero saudável.
set -uo pipefail
TARGET=${ORVYA_OFFSITE_TARGET:-}
MAX_HOURS=${ORVYA_OFFSITE_MAX_AGE_HOURS:-26}
SET_PREFIX=${ORVYA_OFFSITE_SET_PREFIX:-php-}

alert() {
  echo "ALERTA backup no S3: $1" >&2
  if [[ -n ${ORVYA_OFFSITE_ALERT_URL:-} ]]; then
    curl -fsS --max-time 15 -X POST -H 'Content-Type: application/json' -d "{\"text\":\"Orvya, backup no S3: $1\"}" "$ORVYA_OFFSITE_ALERT_URL" >/dev/null \
      || echo 'Falha ao entregar o alerta.' >&2
  fi
  exit 1
}

[[ -n $TARGET ]] || alert 'ORVYA_OFFSITE_TARGET não definido: não há destino de backup.'
[[ $TARGET =~ ^s3://([a-z0-9][a-z0-9.-]+)(/[A-Za-z0-9._/-]*)?$ ]] || alert 'ORVYA_OFFSITE_TARGET inválido.'
bucket=${BASH_REMATCH[1]}
prefix=${BASH_REMATCH[2]#/}
[[ -z $prefix || $prefix == */ ]] || prefix+=/
[[ $MAX_HOURS =~ ^[0-9]+$ ]] || alert 'ORVYA_OFFSITE_MAX_AGE_HOURS inválido.'
command -v aws >/dev/null || alert 'AWS CLI ausente no host.'
AWS=(aws)
[[ -z ${ORVYA_OFFSITE_S3_ENDPOINT:-} ]] || AWS+=(--endpoint-url "$ORVYA_OFFSITE_S3_ENDPOINT")

latest=$("${AWS[@]}" s3api list-objects-v2 --bucket "$bucket" --prefix "${prefix}${SET_PREFIX}" --query 'sort_by(Contents, &LastModified)[-1].LastModified' --output json 2>/dev/null | tr -d '"') \
  || alert 'não foi possível listar o destino.'
[[ -n $latest && $latest != None && $latest != null ]] || alert 'nenhuma cópia no destino.'
modified=$(date -u -d "$latest" +%s 2>/dev/null) || alert 'data inválida no destino.'
age=$(( ($(date -u +%s) - modified) / 3600 ))
(( age <= MAX_HOURS )) || alert "última cópia com ${age}h, limite de ${MAX_HOURS}h."
echo "Backup no S3 em dia: ${age}h."
