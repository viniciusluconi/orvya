<?php

namespace App\Modules\Odsign;

use App\Core\Context\Ctx;
use App\Models\OdsignConnection;
use App\Models\OdsignEnvelope;
use App\Models\Tenant;
use Illuminate\Console\Command;

/**
 * Acervo da Assinatura digital: guarda nos documentos do Orvya o PDF dos envelopes concluídos antes da regra de guardar
 * todos (17/12/2026) e leva ao documento já guardado o contato e o processo vinculados depois ao envelope. Conta
 * desconectada só é contada: sem reconectar, o ODSign não entrega o arquivo. O que está em Excluídos fica de fora, e o
 * vínculo que alguém mudou em Documentos não muda. Os avisos antigos recebem o processo do envelope, para só aparecerem a
 * quem o vê.
 *
 *   php artisan orvya:odsign-arquivar              simula: só conta
 *   php artisan orvya:odsign-arquivar --executar   grava
 */
class ArchiveSignedCommand extends Command
{
    protected $signature = 'orvya:odsign-arquivar
        {--executar : Grava; sem a opção, só conta}
        {--escritorio= : Só o escritório com este ID}';

    protected $description = 'Guarda os documentos assinados que faltam e acerta o contato e o processo dos já guardados e dos avisos';

    public function handle(OdsignEnvelopesService $envelopes): int
    {
        $write = (bool) $this->option('executar');
        $all = OdsignEnvelope::admin()->whereIn('tenantId', Tenant::admin()->whereNull('deletedAt')->select('id'))
            ->when($this->option('escritorio') ?: null, static fn ($q, $id) => $q->where('tenantId', $id));
        $rows = (clone $all)->where('status', 'completed')->whereNull('deletedAt');
        $connections = OdsignConnection::admin()->whereIn('status', OdsignConnectionService::LIVE)->whereNotNull('refreshTokenEnc')->get()->keyBy('tenantId');
        $counts = ['connected' => 0, 'disconnected' => 0, 'links' => 0, 'manual' => 0, 'notices' => 0];
        $result = ['stored' => 0, 'failed' => 0];
        foreach ((clone $rows)->whereNull('signedDocumentId')->lazyById(100, 'id') as $e) {
            $connection = $connections->get($e->tenantId);
            $counts[$connection ? 'connected' : 'disconnected']++;
            if ($write && $connection) {
                $outcome = Ctx::runAsTenant($e->tenantId, static fn () => $envelopes->archive($e, $connection));
                $result[$outcome === 'stored' ? 'stored' : 'failed']++;
            }
        }
        foreach ((clone $rows)->whereNotNull('signedDocumentId')->lazyById(100, 'id') as $e) {
            [$before, $after, $manual] = Ctx::runAsTenant($e->tenantId, static fn () => OdsignEnvelopesService::signedGap($e));
            $counts['links'] += (int) ($after !== []);
            $counts['manual'] += (int) $manual;
            if ($write && $after !== []) {
                Ctx::runAsTenant($e->tenantId, static fn () => $envelopes->linkSigned($e, $before, $after));
            }
        }
        foreach ((clone $all)->whereNotNull('matterId')->lazyById(100, 'id') as $e) {
            $counts['notices'] += Ctx::runAsTenant($e->tenantId, static fn () => $envelopes->scopeNotices($e, $write));
        }
        $this->table(['Situação', 'Quantidade'], [
            ['Concluídos sem o PDF, conta conectada', $counts['connected']],
            ['Concluídos sem o PDF, conta desconectada', $counts['disconnected']],
            ['Documentos com vínculo diferente do envelope', $counts['links']],
            ['Documentos com vínculo mudado em Documentos', $counts['manual']],
            ['Avisos de envelope sem o processo dele', $counts['notices']],
        ]);
        $this->info($write
            ? "Documentos guardados: {$result['stored']} · não guardados: {$result['failed']} · vínculos acertados: {$counts['links']} · avisos acertados: {$counts['notices']}."
            : 'Simulação. Nada foi gravado; para gravar, use --executar.');

        return self::SUCCESS;
    }
}
