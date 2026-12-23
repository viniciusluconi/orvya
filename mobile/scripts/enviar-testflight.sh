#!/usr/bin/env bash
# Monta o app assinado para a App Store e o envia ao TestFlight, só para teste interno: o build sai marcado para não poder
# ir à revisão nem à loja. Roda no macOS, depois de `npm ci` e `pod install`.
#
# Uso: enviar-testflight.sh <versão> <build>
#   ENVIAR=nao monta e assina, sem enviar (ensaio).
#   Segredos no ambiente: IOS_DIST_CERT_P12_BASE64, IOS_DIST_CERT_PASSWORD, ASC_KEY_ID, ASC_ISSUER_ID e
#   ASC_KEY_P8_BASE64. O perfil vem da Apple; IOS_APPSTORE_PROFILE_BASE64 só vale quando a chave não responde.
#
# Certificado, perfil e chave existem só durante o envio, num chaveiro e numa pasta temporários.
set -euo pipefail
cd "$(dirname "$0")/.."

version=$1
build=$2
bundle=net.orvya.ios
plist=/usr/libexec/PlistBuddy

work=$(mktemp -d)
chmod 700 "$work"
keychain="$work/orvya.keychain-db"
installed=
clean() {
  security delete-keychain "$keychain" 2> /dev/null || true
  [ -z "$installed" ] || rm -f "$installed"
  rm -rf "$work"
}
trap clean EXIT

echo "== Certificado e perfil"
printf '%s' "$IOS_DIST_CERT_P12_BASE64" | base64 --decode > "$work/dist.p12"
if ! node scripts/app-store-connect.mjs perfil "$work/app.mobileprovision"; then
  echo "A Apple não entregou o perfil: vale o do segredo IOS_APPSTORE_PROFILE_BASE64."
  printf '%s' "$IOS_APPSTORE_PROFILE_BASE64" | base64 --decode > "$work/app.mobileprovision"
fi
IOS_APPSTORE_PROFILE_BASE64=$(base64 < "$work/app.mobileprovision" | tr -d '\n')
export IOS_APPSTORE_PROFILE_BASE64
password=$(openssl rand -hex 24)
security create-keychain -p "$password" "$keychain"
security set-keychain-settings -lut 7200 "$keychain"
security unlock-keychain -p "$password" "$keychain"
security import "$work/dist.p12" -P "$IOS_DIST_CERT_PASSWORD" -A -t cert -f pkcs12 -k "$keychain" > /dev/null
security set-key-partition-list -S apple-tool:,apple: -k "$password" "$keychain" > /dev/null
security list-keychains -d user -s "$keychain" $(security list-keychains -d user | tr -d '"')

security cms -D -i "$work/app.mobileprovision" > "$work/profile.plist"
profile() { $plist -c "Print $1" "$work/profile.plist"; }
profile_name=$(profile Name)
team=$(profile TeamIdentifier:0)
installed="$HOME/Library/Developer/Xcode/UserData/Provisioning Profiles/$(profile UUID).mobileprovision"
mkdir -p "$(dirname "$installed")"
cp "$work/app.mobileprovision" "$installed"

echo "== Versão $version ($build)"
$plist -c "Set :CFBundleShortVersionString $version" -c "Set :CFBundleVersion $build" ios/Orvya/Info.plist

EXPO_PUBLIC_APPLE_SIGN_IN=$(scripts/entrar-com-apple.sh "$work/app.mobileprovision")
export EXPO_PUBLIC_APPLE_SIGN_IN
scripts/conferir-assinatura.sh ios/Orvya/Orvya.entitlements

# A assinatura manual vale só para o app: as bibliotecas do CocoaPods não aceitam perfil.
TEAM="$team" PROFILE="$profile_name" python3 -I - <<'PY'
import os
path = 'ios/Orvya.xcodeproj/project.pbxproj'
text = open(path).read()
line = 'PRODUCT_BUNDLE_IDENTIFIER = net.orvya.ios;'
assert line in text, 'identificador do app não encontrado no projeto'
signing = (
    f'{line} CODE_SIGN_STYLE = Manual; DEVELOPMENT_TEAM = {os.environ["TEAM"]}; '
    '"CODE_SIGN_IDENTITY[sdk=iphoneos*]" = "Apple Distribution"; '
    f'PROVISIONING_PROFILE_SPECIFIER = "{os.environ["PROFILE"]}";'
)
open(path, 'w').write(text.replace(line, signing))
PY

echo "== Build"
xcodebuild archive -workspace ios/Orvya.xcworkspace -scheme Orvya -configuration Release \
  -destination 'generic/platform=iOS' -archivePath "$work/Orvya.xcarchive" -derivedDataPath build/distribuicao \
  OTHER_CODE_SIGN_FLAGS="--keychain $keychain" > archive.log 2>&1 \
  || { grep -nE "error:|fatal|\*\* ARCHIVE" archive.log | head -40; tail -40 archive.log; exit 1; }

app="$work/Orvya.xcarchive/Products/Applications/Orvya.app"
codesign --verify --deep --strict "$app"
codesign -d --entitlements - --xml "$app" 2> /dev/null | plutil -convert xml1 -o "$work/assinado.plist" -
found() { $plist -c "Print $1" "$app/Info.plist"; }
[ "$(found CFBundleIdentifier)" = "$bundle" ]
[ "$(found CFBundleShortVersionString) $(found CFBundleVersion)" = "$version $build" ]
$plist -c 'Print aps-environment' "$work/assinado.plist" | grep -qx production
echo "App assinado: $bundle $version ($build), avisos em produção."

cat > "$work/ExportOptions.plist" <<PLIST
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>method</key><string>app-store-connect</string>
  <key>destination</key><string>export</string>
  <key>testFlightInternalTestingOnly</key><true/>
  <key>signingStyle</key><string>manual</string>
  <key>signingCertificate</key><string>Apple Distribution</string>
  <key>teamID</key><string>$team</string>
  <key>provisioningProfiles</key><dict><key>$bundle</key><string>$profile_name</string></dict>
  <key>manageAppVersionAndBuildNumber</key><false/>
  <key>uploadSymbols</key><true/>
</dict>
</plist>
PLIST

export_archive() {
  xcodebuild -exportArchive -archivePath "$work/Orvya.xcarchive" -exportOptionsPlist "$work/ExportOptions.plist" \
    -exportPath "$work/saida" "$@" > export.log 2>&1 \
    || { grep -nE "error|Error" export.log | head -20; tail -30 export.log; return 1; }
}

if [ "${ENVIAR:-sim}" = nao ]; then
  export_archive
  ls -lh "$work/saida"/*.ipa | awk '{print "Ensaio pronto, sem envio: " $5}'
  exit 0
fi

echo "== Envio"
node scripts/app-store-connect.mjs chave "$work/AuthKey_$ASC_KEY_ID.p8"
$plist -c 'Set :destination upload' "$work/ExportOptions.plist"
export_archive -authenticationKeyPath "$work/AuthKey_$ASC_KEY_ID.p8" \
  -authenticationKeyID "$ASC_KEY_ID" -authenticationKeyIssuerID "$ASC_ISSUER_ID"
grep -E "Upload succeeded|EXPORT SUCCEEDED" export.log
