<?php

namespace App\Modules\Install;

use Illuminate\Console\Command;

/** Equivale a `node dist/cli.js install:token [--rotate]`. */
class InstallTokenCommand extends Command
{
    protected $signature = 'orvya:install-token {--rotate : Gera um novo token, invalidando o anterior}';

    protected $description = 'Gera ou rotaciona o token de instalação';

    public function handle(InstallService $install): int
    {
        if (! $install->ensureToken((bool) $this->option('rotate'))) {
            $this->line('Instalação já concluída ou token já existente (use --rotate).');
        }

        return self::SUCCESS;
    }
}
