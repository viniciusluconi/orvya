#!/usr/bin/env bash
# Lista os minutos (America/Sao_Paulo) em que um cron foi enfileirado, pelos registros jobs:* do JobsService.
# Uso: cron_minutes.sh <nome-do-cron> [janela-em-minutos=15]
cd /root/orvya-php
docker compose exec -T app php -r '
require "/var/www/html/vendor/autoload.php"; $app = require "/var/www/html/bootstrap/app.php"; $app->make(Illuminate\Contracts\Console\Kernel::class)->bootstrap();
$name = $argv[1]; $since = (time() - 60 * (int) $argv[2]) * 1000;
$min = [];
foreach (app(App\Core\Jobs\JobsService::class)->records() as $j) if (($j["name"] ?? "") === $name && ($j["createdAt"] ?? 0) >= $since) $min[] = (new DateTime("@".intdiv($j["createdAt"], 1000)))->setTimezone(new DateTimeZone("America/Sao_Paulo"))->format("H:i");
sort($min); echo implode(" ", array_unique($min)), "\n";
' "$1" "${2:-15}"
