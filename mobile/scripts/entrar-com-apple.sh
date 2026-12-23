#!/usr/bin/env bash
# "Entrar com a Apple" só funciona se o perfil de provisionamento tiver a capacidade. Sem ela, tira o recurso do projeto, e o
# app sai sem o botão em vez de falhar na assinatura. Escreve 1 (com o botão) ou 0, para EXPO_PUBLIC_APPLE_SIGN_IN.
#
# Uso, no macOS: scripts/entrar-com-apple.sh <perfil.mobileprovision>
set -euo pipefail
cd "$(dirname "$0")/.."

plist=/usr/libexec/PlistBuddy
capability=com.apple.developer.applesignin
profile=$(mktemp)
trap 'rm -f "$profile"' EXIT
security cms -D -i "$1" > "$profile" 2> /dev/null

if $plist -c "Print Entitlements:$capability" "$profile" > /dev/null 2>&1; then
  echo 1
else
  echo 'O perfil não tem "Sign in with Apple": este build sai sem "Continuar com a Apple".' >&2
  $plist -c "Delete :$capability" ios/Orvya/Orvya.entitlements > /dev/null 2>&1 || true
  echo 0
fi
