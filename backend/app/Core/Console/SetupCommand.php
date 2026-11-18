<?php

namespace App\Core\Console;

use App\Core\Services\StorageService;
use App\Modules\Install\InstallService;
use Database\Seeders\DevelopmentSeeder;
use Database\Seeders\GlobalSeeder;
use Illuminate\Console\Command;

/**
 * Prepara a instalação a cada subida: esquema, RLS, armazenamento e catálogos globais. Os dados fictícios de
 * desenvolvimento só entram com DEMO_SEED ligado e fora de produção (config orvya.demo_seed).
 */
class SetupCommand extends Command
{
    protected $signature = 'orvya:setup';

    protected $description = 'Prepara banco, armazenamento e dados iniciais';

    public function handle(StorageService $storage): int
    {
        $this->call('orvya:migrate');
        $this->call('orvya:rls');
        $storage->ensureBucket();
        if (class_exists(GlobalSeeder::class)) {
            $this->call('db:seed', ['--class' => GlobalSeeder::class, '--database' => 'admin', '--force' => true]);
        }
        if (config('orvya.demo_seed') && config('app.env') !== 'production' && class_exists(DevelopmentSeeder::class)) {
            $this->call('db:seed', ['--class' => DevelopmentSeeder::class, '--database' => 'admin', '--force' => true]);
        }
        if (class_exists(InstallService::class)) {
            try {
                // Equivale ao onApplicationBootstrap da API original: gera o token na primeira subida e o mostra uma única vez.
                app(InstallService::class)->ensureToken(false);
            } catch (\Throwable $e) {
                $this->error('Falha ao preparar token de instalação: '.$e->getMessage());
            }
        }
        $this->info('Instalação preparada');

        return self::SUCCESS;
    }
}
