<?php

namespace App\Core\Console;

use App\Core\Services\StorageService;
use Illuminate\Console\Command;

/** Prepara a instalação a cada subida: esquema, RLS, armazenamento, catálogos globais e dados de desenvolvimento. */
class SetupCommand extends Command
{
    protected $signature = 'orvya:setup';

    protected $description = 'Prepara banco, armazenamento e dados iniciais';

    public function handle(StorageService $storage): int
    {
        $this->call('orvya:migrate');
        $this->call('orvya:rls');
        $storage->ensureBucket();
        if (class_exists(\Database\Seeders\GlobalSeeder::class)) {
            $this->call('db:seed', ['--class' => \Database\Seeders\GlobalSeeder::class, '--database' => 'admin', '--force' => true]);
        }
        if (config('app.env') !== 'production' && class_exists(\Database\Seeders\DevelopmentSeeder::class)) {
            $this->call('db:seed', ['--class' => \Database\Seeders\DevelopmentSeeder::class, '--database' => 'admin', '--force' => true]);
        }
        if (class_exists(\App\Modules\Install\InstallService::class)) {
            try {
                // Equivale ao onApplicationBootstrap da API original: gera o token na primeira subida e o mostra uma única vez.
                app(\App\Modules\Install\InstallService::class)->ensureToken(false);
            } catch (\Throwable $e) {
                $this->error('Falha ao preparar token de instalação: '.$e->getMessage());
            }
        }
        $this->info('Instalação preparada');

        return self::SUCCESS;
    }
}
