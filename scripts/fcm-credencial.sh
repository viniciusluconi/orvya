#!/usr/bin/env bash
# Instala a credencial do FCM (push do app Android) a partir do JSON da conta de serviço do Firebase
# (Configurações do projeto › Contas de serviço › Gerar nova chave privada) e recria os serviços que enviam push.
#
#   scripts/fcm-credencial.sh /caminho/lunar-subject-505108-f6-xxxx.json
#
# Grava FCM_PROJECT_ID, FCM_CLIENT_EMAIL e FCM_PRIVATE_KEY no .env (cópia anterior em .env.bak-fcm-<data>), apaga o JSON
# depois de instalado e confere a autorização no Google sem enviar push.
set -euo pipefail
cd "$(dirname "$0")/.."

json="${1:?Informe o caminho do JSON da conta de serviço}"
[ -f "$json" ] || { echo "Arquivo não encontrado: $json" >&2; exit 1; }

cp -p .env ".env.bak-fcm-$(date -u +%Y%m%dT%H%M%SZ)"
python3 -I - "$json" .env <<'PY'
import json, sys
src, env = sys.argv[1], sys.argv[2]
d = json.load(open(src))
assert d.get("type") == "service_account" and d.get("private_key") and d.get("client_email"), "JSON não é de conta de serviço"
vals = {
    "FCM_PROJECT_ID": d["project_id"],
    "FCM_CLIENT_EMAIL": d["client_email"],
    # Uma linha só, com \n literal (o FcmClient troca por quebra de linha); aspas simples: o Compose não interpreta.
    "FCM_PRIVATE_KEY": "'" + d["private_key"].replace("\n", "\\n") + "'",
}
lines = [l for l in open(env).read().splitlines() if l.split("=", 1)[0] not in vals]
lines += ["", "# Push do app Android (FCM HTTP v1), instalado por scripts/fcm-credencial.sh"] + [f"{k}={v}" for k, v in vals.items()]
open(env, "w").write("\n".join(lines) + "\n")
print("Credencial de", vals["FCM_CLIENT_EMAIL"], "gravada no .env")
PY
chmod 600 .env
shred -u "$json" 2>/dev/null || rm -f "$json"

docker compose up -d --no-build app horizon scheduler
docker compose exec -T app php -r '
require "vendor/autoload.php"; $app = require "bootstrap/app.php"; $app->make(Illuminate\Contracts\Console\Kernel::class)->bootstrap();
$c = new App\Modules\Alerts\FcmClient();
if (! $c->configured()) { fwrite(STDERR, "FCM não configurado no container\n"); exit(1); }
$m = new ReflectionMethod($c, "bearer"); $m->setAccessible(true); $m->invoke($c);
echo "FCM autorizado pelo Google\n";'
