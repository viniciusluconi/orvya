<?php

namespace App\Core\Console;

use App\Core\Services\AuditService;
use App\Core\Services\StorageService;
use App\Modules\Superadmin\DiscontinuedArchiveService;
use Illuminate\Console\Command;
use Illuminate\Support\Facades\DB;
use Throwable;

/**
 * Expurgo definitivo do esquema `arquivo_descontinuado` (migration 2026_11_11_100000): envelopes, evidências, fotos de
 * documento e artefatos da assinatura digital, certificados A1 do escritório e pesquisas de intimações eletrônicas.
 *
 * Não roda sozinho, nem no setup. Só expurga depois que todos os escritórios com dados foram avisados e o prazo de
 * 90 dias de cada aviso terminou (DiscontinuedArchiveService::purgeBlockers). Sem `--executar`, apenas lista o que seria
 * removido e o que ainda impede o expurgo. Com `--executar`, exige
 * `--confirmar=EXPURGAR`, remove do armazenamento os arquivos que nenhum documento ativo usa (a via assinada que
 * segue como documento fica) e apaga o esquema. Rode antes um backup do banco e do bucket.
 */
class PurgeDiscontinuedArchiveCommand extends Command
{
    private const SCHEMA = 'arquivo_descontinuado';

    protected $signature = 'orvya:expurgar-arquivo-descontinuado
        {--executar : remove de fato; sem a opção, apenas simula}
        {--confirmar= : precisa ser EXPURGAR junto com --executar}';

    protected $description = 'Expurga os dados preservados da assinatura digital, dos certificados A1 e das intimações eletrônicas';

    public function handle(StorageService $storage, AuditService $audit, DiscontinuedArchiveService $archive): int
    {
        $db = DB::connection('owner');
        if (! $db->selectOne('SELECT 1 AS ok FROM pg_namespace WHERE nspname = ?', [self::SCHEMA])) {
            $this->info('Nada a expurgar: o esquema '.self::SCHEMA.' não existe.');

            return self::SUCCESS;
        }
        $tables = array_map(static fn ($r) => $r->name, $db->select("SELECT table_name AS name FROM information_schema.tables WHERE table_schema = ? AND table_type = 'BASE TABLE' ORDER BY 1", [self::SCHEMA]));
        $counts = [];
        foreach ($tables as $table) {
            $counts[$table] = (int) $db->table(self::SCHEMA.".$table")->count();
        }
        $keys = $this->storageKeys($tables);
        $shared = [];
        foreach (array_chunk($keys, 1000) as $batch) {
            // A via na lixeira ainda pode ser restaurada pelo escritório.
            array_push($shared, ...$db->table('Document')->whereIn('storageKey', $batch)->distinct()->pluck('storageKey')->all());
        }
        $remove = array_values(array_diff($keys, $shared));

        $this->table(['Tabela', 'Registros'], array_map(static fn ($t) => [self::SCHEMA.".$t", $counts[$t]], $tables));
        $this->line(sprintf('Arquivos no armazenamento: %d a remover; %d mantidos por terem documento correspondente, inclusive na lixeira.', count($remove), count($shared)));

        $blockers = $archive->purgeBlockers();
        foreach ($blockers as $blocker) {
            $this->warn("Impede o expurgo: $blocker");
        }
        $this->line('Antes de expurgar, confira no suporte pedidos de exportação pendentes e de guarda por prazo maior.');

        if (! $this->option('executar')) {
            $this->warn('Simulação: nada foi removido. Para expurgar: --executar --confirmar=EXPURGAR (com backup feito).');

            return self::SUCCESS;
        }
        if ($blockers !== []) {
            $this->error('Expurgo recusado: o aviso aos escritórios ou o prazo de '.DiscontinuedArchiveService::NOTICE_DAYS.' dias ainda não se completou.');

            return self::FAILURE;
        }
        if ($this->option('confirmar') !== 'EXPURGAR') {
            $this->error('Confirme com --confirmar=EXPURGAR.');

            return self::FAILURE;
        }

        $dropped = $db->transaction(function () use ($db, $archive, $storage, $remove) {
            if (! $db->selectOne('SELECT pg_try_advisory_xact_lock(hashtextextended(?, 0)) AS locked', [DiscontinuedArchiveService::PURGE_LOCK])->locked) {
                $this->error('Há um pedido de exportação ou outro expurgo sendo registrado. Tente novamente.');

                return self::FAILURE;
            }
            if (! $archive->exists()) {
                $this->info('Nada a expurgar: o esquema '.self::SCHEMA.' não existe.');

                return self::SUCCESS;
            }
            // A prévia pode ter sido feita antes de um novo pedido. Sob a trava, nenhum pedido entra até o fim.
            if ($archive->purgeBlockers() !== []) {
                $this->error('Expurgo recusado: ainda há impedimentos. Refaça a simulação.');

                return self::FAILURE;
            }
            $failed = 0;
            foreach ($remove as $key) {
                try {
                    $storage->remove($key);
                } catch (Throwable) {
                    $failed++;
                }
            }
            if ($failed > 0) {
                // O esquema fica: sem ele, as chaves dos arquivos que sobraram se perderiam.
                $this->error($failed.' arquivo(s) não foram removidos; o esquema foi mantido para nova tentativa.');

                return self::FAILURE;
            }
            $db->unprepared('DROP SCHEMA '.self::SCHEMA.' CASCADE');

            return true;
        });
        if ($dropped !== true) {
            return $dropped;
        }
        $audit->log(['action' => 'platform.discontinuedArchive.purge', 'entity' => 'Schema', 'entityId' => self::SCHEMA, 'tenantId' => null, 'after' => ['counts' => $counts, 'objects' => count($remove)]]);
        $this->info('Expurgo concluído: '.count($remove).' arquivo(s) e o esquema '.self::SCHEMA.' removidos.');

        return self::SUCCESS;
    }

    /** @param list<string> $tables @return list<string> */
    private function storageKeys(array $tables): array
    {
        $db = DB::connection('owner');
        $keys = [];
        foreach ([['SignatureArtifact', 'storageKey'], ['SignatureIdPhoto', 'storageKey'], ['DigitalCertificate', 'storageKey']] as [$table, $column]) {
            if (in_array($table, $tables, true)) {
                $keys = [...$keys, ...$db->table(self::SCHEMA.".$table")->whereNotNull($column)->pluck($column)->all()];
            }
        }

        return array_values(array_unique($keys));
    }
}
