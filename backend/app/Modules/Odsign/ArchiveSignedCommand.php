<?php

namespace App\Modules\Odsign;

use App\Core\Context\Ctx;
use App\Models\AuditLog;
use App\Models\Document;
use App\Models\Matter;
use App\Models\OdsignConnection;
use App\Models\OdsignEnvelope;
use App\Models\Tenant;
use Illuminate\Console\Command;

/**
 * Acervo da Assinatura digital: guarda nos documentos do Orvya o PDF dos envelopes concluídos antes da regra de guardar
 * todos (17/12/2026) e leva ao documento já guardado o contato e o processo vinculados depois ao envelope. Conta
 * desconectada só é contada: sem reconectar, o ODSign não entrega o arquivo. O que está em Excluídos fica de fora, e o
 * vínculo que alguém mudou em Documentos não muda.
 *
 *   php artisan orvya:odsign-arquivar              simula: só conta
 *   php artisan orvya:odsign-arquivar --executar   grava
 */
class ArchiveSignedCommand extends Command
{
    protected $signature = 'orvya:odsign-arquivar
        {--executar : Grava; sem a opção, só conta}
        {--escritorio= : Só o escritório com este ID}';

    protected $description = 'Guarda os documentos assinados que faltam e acerta o contato e o processo dos já guardados';

    public function handle(OdsignEnvelopesService $envelopes): int
    {
        $write = (bool) $this->option('executar');
        $rows = OdsignEnvelope::admin()->where('status', 'completed')->whereNull('deletedAt')->whereIn('tenantId', Tenant::admin()->whereNull('deletedAt')->select('id'))
            ->when($this->option('escritorio') ?: null, static fn ($q, $id) => $q->where('tenantId', $id));
        $connections = OdsignConnection::admin()->whereIn('status', OdsignConnectionService::LIVE)->whereNotNull('refreshTokenEnc')->get()->keyBy('tenantId');
        $counts = ['connected' => 0, 'disconnected' => 0, 'links' => 0, 'manual' => 0];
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
            [$before, $after, $manual] = self::gap($e);
            $counts['links'] += (int) ($after !== []);
            $counts['manual'] += (int) $manual;
            if ($write && $after !== []) {
                Ctx::runAsTenant($e->tenantId, static fn () => $envelopes->linkSigned($e, $before, $after));
            }
        }
        $this->table(['Situação', 'Quantidade'], [
            ['Concluídos sem o PDF, conta conectada', $counts['connected']],
            ['Concluídos sem o PDF, conta desconectada', $counts['disconnected']],
            ['Documentos com vínculo diferente do envelope', $counts['links']],
            ['Documentos com vínculo mudado em Documentos', $counts['manual']],
        ]);
        $this->info($write
            ? "Documentos guardados: {$result['stored']} · não guardados: {$result['failed']} · vínculos acertados: {$counts['links']}."
            : 'Simulação. Nada foi gravado; para gravar, use --executar.');

        return self::SUCCESS;
    }

    /**
     * O que falta levar do envelope ao documento. O documento nasce com os vínculos do envelope: se ainda tem o que o
     * envelope tinha antes do primeiro vínculo seguinte (na auditoria), ninguém o mudou e ele acompanha.
     *
     * @return array{0: array<string, ?string>, 1: array<string, ?string>, 2: bool} de, para, e se há vínculo mudado à mão
     */
    private static function gap(OdsignEnvelope $e): array
    {
        $document = Document::admin()->where('tenantId', $e->tenantId)->where('id', $e->signedDocumentId)->whereNull('deletedAt')->first();
        $before = ['contactId' => $document?->contactId, 'matterId' => $document?->matterId];
        $fields = $document ? array_filter(array_keys($before), static fn ($field) => $before[$field] !== $e->{$field}) : [];
        // Processo na lixeira: a exclusão soltou o documento, e a restauração o traz de volta.
        if (in_array('matterId', $fields, true) && $e->matterId && Matter::admin()->where('id', $e->matterId)->whereNotNull('deletedAt')->exists()) {
            $fields = array_diff($fields, ['matterId']);
        }
        if ($fields === []) {
            return [$before, [], false];
        }
        $links = AuditLog::admin()->where('tenantId', $e->tenantId)->where('entity', 'OdsignEnvelope')->where('entityId', $e->id)->where('action', 'odsign.envelope.link')
            ->where('createdAt', '>=', $document->createdAt)->orderBy('createdAt')->get(['before', 'after']);
        $after = [];
        foreach ($fields as $field) {
            $first = $links->first(static fn ($log) => array_key_exists($field, (array) $log->after));
            if ($first && ($first->before[$field] ?? null) === $before[$field]) {
                $after[$field] = $e->{$field};
            }
        }

        return [$before, $after, count($after) < count($fields)];
    }
}
