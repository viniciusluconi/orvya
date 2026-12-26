#!/usr/bin/env bash
# Abre o app no simulador com o servidor de mentira, percorre os roteiros com o aparelho no claro e no escuro e guarda as capturas.
#
# Uso: simulador/rodar.sh <Orvya.app> [aparelho] [pasta das capturas]
# O aparelho é um iPhone ou um iPad, que tem os próprios roteiros. O nome pode ser só o começo ("iPad Pro 11-inch"): o resto
# muda com o Xcode.
# Precisa do Xcode e do Maestro (https://maestro.dev). O app tem de ter sido montado com
# EXPO_PUBLIC_ORVYA_URL=http://localhost:8099.
set -euo pipefail

app=$1
model=${2:-iPhone 17 Pro}
output=${3:-build/capturas}
here=$(cd "$(dirname "$0")" && pwd)
mkdir -p "$output"

# O teclado do iPhone precisa aparecer nas capturas dos formulários.
defaults write com.apple.iphonesimulator ConnectHardwareKeyboard -bool false
types=$(xcrun simctl list devicetypes | sed -nE 's/^(.*) \(com\.apple.*$/\1/p')
if ! grep -qFx "$model" <<< "$types"; then model=$(grep -F -m1 "$model" <<< "$types"); fi
echo "Aparelho: $model"
# Para o que muda num roteiro que serve aos dois.
case $model in iPad*) ipad=sim ;; *) ipad=nao ;; esac
id=$(xcrun simctl create "Orvya $model" "$model")
APARELHO=$id node "$here/servidor.mjs" > "$output/servidor.log" 2>&1 &
server=$!
clean() {
  kill "$server" 2> /dev/null || true
  xcrun simctl delete "$id" 2> /dev/null || true
}
trap clean EXIT

step() { echo "$(date +%T) $*"; }

step 'Ligando o aparelho'
xcrun simctl boot "$id"
xcrun simctl bootstatus "$id" -b > /dev/null
# Aparelho em português, como o do escritório; idioma e teclado valem depois de reiniciar.
step 'Reiniciando em português'
xcrun simctl spawn "$id" defaults write -g AppleLanguages -array pt-BR
xcrun simctl spawn "$id" defaults write -g AppleLocale -string pt_BR
xcrun simctl spawn "$id" defaults write -g AppleKeyboards -array 'pt_BR@sw=QWERTY;hw=Automatic' 'emoji@sw=Emoji'
xcrun simctl shutdown "$id"
xcrun simctl boot "$id"
xcrun simctl bootstatus "$id" -b > /dev/null
step "Idioma: $(xcrun simctl spawn "$id" defaults read -g AppleLanguages | tr -d '\n ')"
open -a Simulator --args -CurrentDeviceUDID "$id" || true
xcrun simctl status_bar "$id" override --time 9:41 --batteryState charged --batteryLevel 100 --cellularBars 4 --wifiBars 3
# Numa máquina lenta, o aparelho recém-ligado ainda recusa a instalação por algum tempo.
for attempt in 1 2 3 4 5 6; do
  step "Instalando o app ($attempt)"
  if xcrun simctl install "$id" "$app"; then break; fi
  if [ "$attempt" = 6 ]; then exit 1; fi
  sleep 30
done
step 'Percorrendo as telas'

export MAESTRO_CLI_NO_ANALYTICS=1 MAESTRO_CLI_ANALYSIS_NOTIFICATION_DISABLED=true MAESTRO_DISABLE_UPDATE_CHECK=true
export MAESTRO_DRIVER_STARTUP_TIMEOUT=300000
run() {
  local report=$1
  shift
  maestro --device "$id" test --env IPAD="$ipad" --env ANDROID=nao --format junit --output "$output/$report.xml" --test-output-dir "$output" \
    --debug-output "$output/detalhes" "$@"
}
# Numa máquina lenta, o controle do simulador às vezes cai no meio, ou um toque se perde antes de chegar ao app. Só isso
# merece outra tentativa, uma vez: uma tela errada, não.
flows() {
  if run "$@"; then return 0; fi
  if grep -q 'became unreachable' "$output/$1.xml"; then
    step 'O controle do simulador caiu: de novo'
    run "$@"
    return
  fi
  local again=() flow
  while IFS= read -r flow; do again+=("$flow"); done < <(node "$here/toque-perdido.mjs" "$output" "$1.xml")
  if [ "${#again[@]}" = 0 ]; then return 1; fi
  step "O simulador perdeu o toque: de novo ${again[*]##*/}"
  run "$1-de-novo" "${again[@]}"
}
# Com o aparelho no escuro, o app do iPhone e do iPad continua claro: as capturas daqui em diante têm de sair claras.
darken() {
  step 'Passando para o tema escuro'
  xcrun simctl ui "$id" appearance dark
  # O simulador do iPad demora a avisar o app.
  sleep 15
  xcrun simctl io "$id" screenshot "$output/$1.png"
}
# Sem entrar, nenhum outro roteiro anda: para aqui, em vez de esperar cada um falhar.
flows entrada "$here/roteiros/entrada"
if [ "$ipad" = sim ]; then
  flows ipad "$here/roteiros/ipad"
  darken 79-ipad-virou-escuro
  flows ipad-escuro "$here/roteiros/ipad/escuro"
else
  flows resultado "$here/roteiros"
  darken 60-virou-escuro
  flows escuro "$here/roteiros/escuro"
fi
