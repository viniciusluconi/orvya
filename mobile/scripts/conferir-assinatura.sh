#!/usr/bin/env bash
# Confere o certificado de distribuição e o perfil da App Store antes do build: validade, correspondência entre os dois
# e capacidades exigidas pelo app. Roda em Linux e macOS e escreve só nomes, datas e capacidades, nunca o conteúdo.
#
# Uso: conferir-assinatura.sh [arquivo.entitlements]
#   Variáveis: IOS_DIST_CERT_P12_BASE64, IOS_DIST_CERT_PASSWORD e IOS_APPSTORE_PROFILE_BASE64.
set -euo pipefail

work=$(mktemp -d)
trap 'rm -rf "$work"' EXIT
chmod 700 "$work"

missing=()
for name in IOS_DIST_CERT_P12_BASE64 IOS_DIST_CERT_PASSWORD IOS_APPSTORE_PROFILE_BASE64; do
  [ -n "${!name:-}" ] || missing+=("$name")
done
if [ ${#missing[@]} -gt 0 ]; then
  echo "::error::Segredos ausentes: ${missing[*]}"
  exit 1
fi

printf '%s' "$IOS_DIST_CERT_P12_BASE64" | base64 --decode > "$work/dist.p12"
printf '%s' "$IOS_APPSTORE_PROFILE_BASE64" | base64 --decode > "$work/profile.mobileprovision"

# O .p12 exportado pelo Chaves usa cifras antigas: o OpenSSL 3 só o abre com -legacy.
export P12_PASS="$IOS_DIST_CERT_PASSWORD"
openssl pkcs12 -in "$work/dist.p12" -passin env:P12_PASS -nokeys -clcerts -out "$work/cert.pem" 2>/dev/null \
  || openssl pkcs12 -legacy -in "$work/dist.p12" -passin env:P12_PASS -nokeys -clcerts -out "$work/cert.pem" 2>/dev/null \
  || { echo "::error::Não foi possível abrir o certificado: confira IOS_DIST_CERT_P12_BASE64 e IOS_DIST_CERT_PASSWORD."; exit 1; }
unset P12_PASS

openssl smime -inform der -verify -noverify -in "$work/profile.mobileprovision" -out "$work/profile.plist" 2>/dev/null \
  || { echo "::error::Não foi possível ler o perfil: confira IOS_APPSTORE_PROFILE_BASE64."; exit 1; }

openssl x509 -in "$work/cert.pem" -outform der -out "$work/cert.der"

python3 -I - "$work" "${1:-}" <<'PY'
import datetime, hashlib, plistlib, subprocess, sys

work, wanted_path = sys.argv[1], sys.argv[2]
profile = plistlib.load(open(f'{work}/profile.plist', 'rb'))
cert = open(f'{work}/cert.der', 'rb').read()
subject = subprocess.run(['openssl', 'x509', '-inform', 'der', '-in', f'{work}/cert.der', '-noout', '-enddate'], capture_output=True, text=True, check=True).stdout.strip()
ends = datetime.datetime.strptime(subject.split('=', 1)[1], '%b %d %H:%M:%S %Y %Z')
now = datetime.datetime.now(datetime.timezone.utc).replace(tzinfo=None)
errors = []

print(f"Certificado: válido até {ends:%d/%m/%Y}")
if ends < now:
    errors.append('O certificado de distribuição venceu.')

expires = profile['ExpirationDate']
entitlements = profile['Entitlements']
print(f"Perfil: {profile['Name']} · válido até {expires:%d/%m/%Y} · app {entitlements.get('application-identifier')}")
if expires < now:
    errors.append('O perfil de provisionamento venceu.')
if hashlib.sha256(cert).digest() not in {hashlib.sha256(bytes(c)).digest() for c in profile['DeveloperCertificates']}:
    errors.append('O perfil não inclui o certificado de distribuição cadastrado.')
else:
    print('O perfil inclui o certificado cadastrado.')
if profile.get('ProvisionedDevices') or profile.get('ProvisionsAllDevices'):
    errors.append('O perfil não é do tipo App Store.')

ignore = {'application-identifier', 'com.apple.developer.team-identifier', 'get-task-allow', 'keychain-access-groups', 'beta-reports-active'}
print('Capacidades do perfil: ' + (', '.join(sorted(k for k in entitlements if k not in ignore)) or 'nenhuma'))
if wanted_path:
    wanted = plistlib.load(open(wanted_path, 'rb'))
    lacking = sorted(k for k in wanted if k not in entitlements and k not in ignore)
    if lacking:
        errors.append('O app usa capacidades que o perfil não tem: ' + ', '.join(lacking))

for error in errors:
    print(f'::error::{error}')
sys.exit(1 if errors else 0)
PY
