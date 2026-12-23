#!/usr/bin/env bash
# Monta o app para o simulador do iPhone em build/Orvya.app, falando com o servidor de mentira (simulador/servidor.mjs).
# Uso, no macOS com o Xcode e depois de `npm ci`: simulador/montar.sh
set -euo pipefail
cd "$(dirname "$0")/.."
export EXPO_PUBLIC_ORVYA_URL=${EXPO_PUBLIC_ORVYA_URL:-http://localhost:8099}
# O simulador não tem perfil de assinatura: mostra o botão da Apple como no app enviado.
export EXPO_PUBLIC_APPLE_SIGN_IN=1

(cd ios && pod install)
xcodebuild -workspace ios/Orvya.xcworkspace -scheme Orvya -configuration Release \
  -sdk iphonesimulator -destination 'generic/platform=iOS Simulator' -derivedDataPath build/simulador \
  CODE_SIGN_IDENTITY=- CODE_SIGNING_REQUIRED=NO AD_HOC_CODE_SIGNING_ALLOWED=YES ONLY_ACTIVE_ARCH=YES ARCHS="$(uname -m)" \
  build > build.log 2>&1 \
  || { grep -nE "error:|fatal|\*\* BUILD" build.log | head -60; tail -40 build.log; exit 1; }
rm -rf build/Orvya.app
cp -R build/simulador/Build/Products/Release-iphonesimulator/Orvya.app build/Orvya.app
echo "App montado em build/Orvya.app"
