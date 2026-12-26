#!/usr/bin/env bash
# O mesmo que rodar.sh, no emulador do Android: abre o app com o servidor de mentira, percorre os roteiros nos temas claro e
# escuro e guarda as capturas.
#
# Uso: simulador/rodar-android.sh <app.apk> <aparelho> [pasta das capturas]
# O aparelho é `celular`, `pequeno` (Android 8, tela baixa) ou `tablet`.
# Precisa do SDK do Android (ANDROID_HOME), de aceleração (/dev/kvm) e do Maestro. O APK é o de teste (-PorvyaTeste), montado
# com EXPO_PUBLIC_ORVYA_URL=http://localhost:8099.
set -euo pipefail

apk=$1
kind=$2
output=${3:-build/capturas-android/$kind}
here=$(cd "$(dirname "$0")" && pwd)
app=net.orvya.android.teste
mkdir -p "$output"

case $kind in
  celular) image='system-images;android-36;google_apis;x86_64' profile=pixel_7 ;;
  pequeno) image='system-images;android-26;google_apis;x86_64' profile=Nexus\ 5 ;;
  tablet) image='system-images;android-36;google_apis;x86_64' profile=Nexus\ 9 ;;
  *) echo "Aparelho desconhecido: $kind" && exit 1 ;;
esac

step() { echo "$(date +%T) $*"; }
tools=$ANDROID_HOME/cmdline-tools/latest/bin
adb=$ANDROID_HOME/platform-tools/adb

# As ferramentas que criam e as que ligam o aparelho nem sempre concordam sobre a pasta dele: aqui, ela é uma só.
export ANDROID_AVD_HOME=${ANDROID_AVD_HOME:-$HOME/.android/avd}
mkdir -p "$ANDROID_AVD_HOME"

step "Criando o aparelho: $profile, $image"
yes | "$tools/sdkmanager" --install "$image" emulator platform-tools > /dev/null 2>&1 || true
echo no | "$tools/avdmanager" create avd --force -n "orvya-$kind" -k "$image" -d "$profile" > /dev/null
config=$ANDROID_AVD_HOME/orvya-$kind.avd/config.ini
sed -i '/^hw.keyboard=/d; /^hw.ramSize=/d; /^disk.dataPartition.size=/d' "$config"
# O tablet, como o iPad: em pé é a posição de partida.
if [ "$kind" = tablet ]; then
  sed -i '/^hw.lcd.width=/d; /^hw.lcd.height=/d; /^hw.initialOrientation=/d' "$config"
  printf 'hw.lcd.width=1536\nhw.lcd.height=2048\nhw.initialOrientation=portrait\n' >> "$config"
fi
printf 'hw.keyboard=no\nhw.ramSize=4096\ndisk.dataPartition.size=4G\n' >> "$config"

"$ANDROID_HOME/emulator/emulator" -avd "orvya-$kind" -no-window -no-audio -no-boot-anim -no-snapshot \
  -gpu swiftshader_indirect -camera-back none -camera-front none > "$output/emulador.log" 2>&1 &
emulator=$!
SISTEMA=android ADB=$adb node "$here/servidor.mjs" > "$output/servidor.log" 2>&1 &
server=$!
clean() {
  timeout 30 "$adb" logcat -d -t 4000 > "$output/registro.log" 2> /dev/null || true
  timeout 10 "$adb" emu kill > /dev/null 2>&1 || true
  kill "$server" "$emulator" 2> /dev/null || true
}
trap clean EXIT

step 'Ligando o aparelho'
ready() {
  for _ in $(seq 150); do
    if ! kill -0 "$emulator" 2> /dev/null; then
      echo 'O emulador fechou sozinho:' && tail -20 "$output/emulador.log" && exit 1
    fi
    if [ "$(timeout 10 "$adb" shell getprop sys.boot_completed 2> /dev/null | tr -d '\r')" = 1 ]; then return 0; fi
    sleep 2
  done
  echo 'O emulador não ligou.' && exit 1
}
ready
step 'Reiniciando em português'
# O `root` reinicia o adb do aparelho, e logo depois de ligar a conexão pode cair no meio: insiste até ele voltar como root.
root() {
  for _ in $(seq 10); do
    timeout 20 "$adb" root > /dev/null 2>&1 || true
    sleep 3
    if [ "$(timeout 10 "$adb" shell id -u 2> /dev/null | tr -d '\r')" = 0 ]; then return 0; fi
  done
  echo 'O aparelho não voltou como root.' && exit 1
}
root
"$adb" shell 'setprop persist.sys.locale pt-BR; setprop persist.sys.timezone America/Sao_Paulo'
"$adb" shell 'stop; setprop sys.boot_completed 0; start'
ready
# O voltar é pelo gesto, o padrão dos aparelhos novos; o Android 8 só tem os três botões. As capturas mostram sempre a mesma
# barra do alto, e o teclado aparece como num aparelho de verdade.
"$adb" shell 'settings put secure show_ime_with_hard_keyboard 1
  settings put global sysui_demo_allowed 1
  settings put system accelerometer_rotation 0
  settings put secure stylus_handwriting_enabled 0
  cmd uimode night no
  cmd overlay enable com.android.internal.systemui.navbar.gestural' || true
demo() { "$adb" shell am broadcast -a com.android.systemui.demo -e command "$@" > /dev/null; }
demo enter
demo clock -e hhmm 0941
demo battery -e level 100 -e plugged false
demo network -e wifi show -e level 4 -e fully true
demo notifications -e visible false
"$adb" reverse tcp:8099 tcp:8099
step 'Instalando o app'
"$adb" install -r "$apk"
"$adb" shell pm get-app-links "$app" > /dev/null 2>&1 || true

# Os roteiros são os do iPhone, com o endereço do app trocado; os de `android` são só daqui.
flows=$(mktemp -d)
cp -R "$here/roteiros/." "$flows"
grep -rl 'appId: net.orvya.ios' "$flows" | xargs sed -i "s/appId: net.orvya.ios/appId: $app/"
# O menu lateral se puxa um pouco depois da borda, que é do gesto de voltar do sistema. E um pouco abaixo do meio: com o recorte
# da câmera no alto da tela, o meio cai junto do círculo de concluir da primeira atividade, e não no corpo da linha.
sed -i 's/start: 0%, 50%/start: 12%, 55%/; s/end: 85%, 50%/end: 85%, 55%/' "$flows/08-contatos.yaml"
grep -q 'start: 12%, 55%' "$flows/08-contatos.yaml"

# Do Android 13 em diante, quem avisa o que foi copiado é o sistema, e não o app.
node -e '
  const fs = require("node:fs");
  const file = process.argv[1];
  const flow = fs.readFileSync(file, "utf8");
  const next = flow.replace(/- extendedWaitUntil:\n    visible: .Número CNJ copiado.*\n    timeout: \d+\n/, "");
  if (next === flow) throw new Error("O roteiro de Processos mudou: ajuste rodar-android.sh.");
  fs.writeFileSync(file, next);
' "$flows/07-processos.yaml"
# No Android 8 não há pergunta: os avisos já vêm permitidos.
if [ "$kind" = pequeno ]; then rm "$flows/android/04-aviso.yaml"; fi
# A permissão e a barra de notificações são outras: o do Android é android/04-aviso.yaml.
rm "$flows/20-aviso.yaml"

export MAESTRO_CLI_NO_ANALYTICS=1 MAESTRO_CLI_ANALYSIS_NOTIFICATION_DISABLED=true MAESTRO_DISABLE_UPDATE_CHECK=true
export MAESTRO_DRIVER_STARTUP_TIMEOUT=180000
failed=0
run() {
  local report=$1
  shift
  maestro test --env IPAD=nao --env ANDROID=sim --format junit --output "$output/$report.xml" \
    --test-output-dir "$output" --debug-output "$output/detalhes" "$@"
}
shot() { "$adb" exec-out screencap -p > "$output/$1.png"; }

step 'Percorrendo as telas'
# Sem entrar, nenhum outro roteiro anda.
run entrada "$flows/entrada"
if [ "$kind" = tablet ]; then
  run tablet "$flows/android/tablet" || failed=1
else
  if [ "$kind" = celular ]; then run resultado "$flows" || failed=1; fi
  run android "$flows/android" || failed=1
fi
if [ "$kind" = tablet ]; then
  step 'Outros tamanhos de tela'
  "$adb" shell settings put system user_rotation 0
  # Largura x altura e densidade: tablet de 8, de 13 deitado, dobrável aberto e metade da tela de um tablet.
  for size in '8-polegadas 1200x1920 240' '13-deitado 2560x1600 200' 'dobravel 1840x2208 420' 'metade 800x1600 200'; do
    read -r name pixels density <<< "$size"
    "$adb" shell "wm size $pixels; wm density $density"
    sleep 6
    shot "97-$name"
  done
  "$adb" shell 'wm size reset; wm density reset'
  sleep 4
fi
# O Android 8 não tem tema escuro.
if [ "$kind" = pequeno ]; then exit $failed; fi
step 'Passando para o tema escuro'
"$adb" shell cmd uimode night yes
sleep 4
shot 60-virou-escuro
if [ "$kind" = tablet ]; then run tablet-escuro "$flows/android/tablet/escuro" || failed=1
else run escuro "$flows/escuro" || failed=1; fi
if "$adb" logcat -d | grep -E 'FATAL EXCEPTION|ReactNativeJS.*Error' > "$output/falhas.txt"; then
  step 'O app registrou falhas' && head -20 "$output/falhas.txt"
else rm -f "$output/falhas.txt"; fi
exit $failed
