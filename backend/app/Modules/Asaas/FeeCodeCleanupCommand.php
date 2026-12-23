<?php

namespace App\Modules\Asaas;

use App\Models\FinancialEntry;
use Illuminate\Console\Command;

/**
 * Tira do número do documento o código interno das tarifas de cobrança gravadas antes de 12/2026 (as novas já nascem sem
 * ele). Sem opções, só simula e conta. O valor, a categoria e a data não mudam.
 *
 *   php artisan orvya:tarifas-sem-codigo              simula: quantas tarifas, em quantos escritórios
 *   php artisan orvya:tarifas-sem-codigo --executar   grava
 */
class FeeCodeCleanupCommand extends Command
{
    protected $signature = 'orvya:tarifas-sem-codigo {--executar : Grava a mudança}';

    protected $description = 'Simula (ou grava) a retirada do código interno do número do documento das tarifas de cobrança';

    public function handle(): int
    {
        $fees = static fn () => FinancialEntry::admin()->where('direction', 'OUT')->where('documentNumber', 'like', TenantAsaasService::OLD_FEE_CODE.'%');
        $this->line('Tarifas com o código interno: '.$fees()->count().', em '.$fees()->distinct()->count('tenantId').' escritórios.');
        if (! $this->option('executar')) {
            $this->warn('Simulação: nada foi gravado. Para gravar: --executar.');

            return self::SUCCESS;
        }
        $this->info('Tarifas corrigidas: '.$fees()->update(['documentNumber' => null]).'.');

        return self::SUCCESS;
    }
}
