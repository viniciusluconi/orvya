<?php

namespace App\Core\Console;

use App\Core\Services\AuditService;
use App\Modules\Trash\TrashService;
use Illuminate\Console\Command;
use Illuminate\Support\Carbon;

/**
 * Apaga de vez os documentos excluídos antes de existir a lixeira de documentos: o registro saía das telas, mas o arquivo
 * continuava no armazenamento. Não roda sozinho: sem `--executar`, só conta; com ele, exige `--confirmar=EXPURGAR`. Os
 * excluídos depois saem pela rotina diária da lixeira. Não há volta: rode antes um backup do banco e do bucket.
 */
class PurgeDeletedDocumentsCommand extends Command
{
    protected $signature = 'orvya:expurgar-documentos-excluidos
        {--escritorio= : só um escritório (id)}
        {--executar : remove de fato; sem a opção, apenas conta}
        {--confirmar= : precisa ser EXPURGAR junto com --executar}';

    protected $description = 'Apaga de vez os documentos excluídos antes da lixeira de documentos, com os arquivos';

    public function handle(TrashService $trash, AuditService $audit): int
    {
        $tenantId = $this->option('escritorio') ?: null;
        // Quem excluiu há menos de 30 dias ainda pode restaurar.
        $until = Carbon::parse(TrashService::DOCUMENTS_SINCE)->min(Carbon::now()->subDays(TrashService::DAYS));
        $expired = TrashService::expiredDocuments(null, $until, $tenantId);
        $count = (clone $expired)->count();
        $bytes = (int) (clone $expired)->sum('sizeBytes');
        $this->line(sprintf('%d %s de %d %s, %s MB em arquivos, excluídos antes de %s.', $count, $count === 1 ? 'documento' : 'documentos',
            $offices = (clone $expired)->distinct()->count('tenantId'), $offices === 1 ? 'escritório' : 'escritórios',
            number_format($bytes / 1048576, 1, ',', '.'), $until->copy()->setTimezone('America/Sao_Paulo')->format('d/m/Y H:i')));
        if (! $this->option('executar')) {
            $this->info('Simulação: nada foi apagado.');

            return self::SUCCESS;
        }
        if ($this->option('confirmar') !== 'EXPURGAR') {
            $this->error('Para apagar de vez, use --executar --confirmar=EXPURGAR.');

            return self::FAILURE;
        }
        $purged = $trash->purgeDocuments($expired);
        $audit->log(['action' => 'trash.purge', 'after' => ['documents' => $purged, 'before' => $until->toIso8601String()], 'tenantId' => $tenantId]);
        $this->info("Apagados de vez: $purged.");

        return $purged === $count ? self::SUCCESS : self::FAILURE;
    }
}
