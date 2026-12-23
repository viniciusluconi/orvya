<?php

namespace App\Modules\Rgps;

use App\Core\Context\Ctx;
use App\Core\Errors\AppError;
use App\Core\Errors\Errors;
use App\Core\Http\UploadFile;
use App\Core\Jobs\JobHandle;
use App\Core\Jobs\JobsService;
use App\Core\Services\EngineClient;
use App\Core\Services\RateLimitService;
use App\Core\Services\StorageService;
use App\Models\Tenant;
use App\Modules\Superadmin\ZipBuilder;
use Illuminate\Support\Carbon;
use Illuminate\Support\Facades\Cache;
use Illuminate\Support\Str;
use Throwable;

/**
 * Ferramentas dos cálculos previdenciários:
 * - leitura de documentos pela Fábrica (CNIS, carta de concessão, RDCTC, PAP, PrevJud e arquivos `.calc`): o arquivo
 *   fica no armazenamento só até o job `rgps.reading` terminar, e o resultado volta para a tela que pediu; o de um job
 *   que não chegou a rodar sai na varredura diária `rgps.readings.sweep`;
 * - pesquisa de enquadramentos de tempo especial e tabelas públicas de índices (consultas GET da Fábrica, sem cota),
 *   com cache;
 * - segmentador de PDF, feito no próprio Orvya (engine), sem enviar o arquivo para fora.
 */
class RgpsToolsService
{
    public const READING_JOB = 'rgps.reading';

    public const SWEEP_JOB = 'rgps.readings.sweep';

    /** Folga para o documento de uma leitura ainda na fila não ser removido pela varredura. */
    private const READING_MAX_HOURS = 24;

    private const SPLIT_MAX_BYTES = 80 * 1024 * 1024;

    private const SPLIT_MAX_RANGES = 60;

    public function __construct(
        private RgpsCalculationsService $calculations,
        private FabricaSettings $fabrica,
        private FabricaClient $client,
        private StorageService $storage,
        private JobsService $jobs,
        private RateLimitService $rate,
        private EngineClient $engine,
    ) {}

    // ------------------------------------------------------------------ leituras

    /** @return array{id: string} */
    public function startReading(string $type, ?UploadFile $file): array
    {
        $this->calculations->assertAccess();
        if (! $this->fabrica->active()) {
            throw Errors::rule('RGPS_INTEGRATION_OFF', 'A integração com a Fábrica de Cálculos não está ativa. Avise o administrador da plataforma.');
        }
        if ($file === null || $file->size === 0) {
            throw Errors::field('file', 'Selecione o arquivo.');
        }
        if ($file->size > RgpsCatalog::READING_MAX_BYTES) {
            throw Errors::field('file', 'O arquivo passa de 20 MB, o limite da Fábrica de Cálculos.');
        }
        $def = RgpsCatalog::READINGS[$type];
        $mime = self::mimeOf($file);
        if ($def['mimes'] !== [] && ! in_array($mime, $def['mimes'], true)) {
            throw Errors::field('file', 'Formato não aceito para '.mb_strtolower($def['label']).'.');
        }
        $this->rate->hit('rgps:reading:'.Ctx::tenantId(), 40, 600);
        $key = $this->storage->key(Ctx::tenantId(), 'rgps-readings', $file->originalname);
        $this->storage->put($key, $file->buffer, $mime);
        $id = 'rgps-reading-'.Str::uuid();
        try {
            $this->jobs->enqueue(self::READING_JOB, ['key' => $key, 'type' => $type, 'name' => mb_substr($file->originalname, 0, 200), 'mime' => $mime], [
                'jobId' => $id,
                'attempts' => 4,
                'backoff' => ['type' => 'exponential', 'delay' => 10000],
                'removeOnComplete' => ['age' => 3600],
                'removeOnFail' => ['age' => 3600],
            ]);
        } catch (Throwable $e) {
            $this->remove($key);
            throw $e;
        }

        return ['id' => $id];
    }

    /** Job `rgps.reading`. @param array<string, mixed> $data */
    public function processReading(array $data, JobHandle $job): array
    {
        $key = (string) ($data['key'] ?? '');
        $type = (string) ($data['type'] ?? '');
        $def = RgpsCatalog::READINGS[$type] ?? null;
        if ($def === null || $key === '') {
            return ['ok' => false, 'error' => 'Leitura inválida.'];
        }
        try {
            $this->calculations->assertAccess();
            $bytes = $this->storage->getBuffer($key);
            $envelope = $this->client->upload($def['path'], $bytes, (string) ($data['name'] ?? 'arquivo'), (string) ($data['mime'] ?? 'application/octet-stream'));
        } catch (FabricaException $e) {
            if ($e->retryable() && $job->attemptsMade + 1 < $job->maxAttempts) {
                throw $e;
            }
            $this->remove($key);

            return ['ok' => false, 'error' => $e->describe()];
        } catch (Throwable $e) {
            if ($job->attemptsMade + 1 < $job->maxAttempts) {
                throw $e;
            }
            $this->remove($key);

            return ['ok' => false, 'error' => 'Não foi possível ler o arquivo. Tente novamente.'];
        }
        $this->remove($key);

        return ['ok' => true, 'type' => $type, 'result' => $envelope['result'] ?? null, 'messages' => array_values((array) ($envelope['messages'] ?? []))];
    }

    /**
     * Cron `rgps.readings.sweep`: remove o documento cujo job se esgotou sem rodar (manutenção do banco, worker morto na
     * última tentativa). Nada no banco aponta para ele, por isso a busca é pelo prefixo de cada escritório.
     *
     * @return array{removed: int}
     */
    public function sweepReadings(): array
    {
        $target = $this->storage->target();
        $limit = Carbon::now()->subHours(self::READING_MAX_HOURS)->getTimestamp();
        $removed = 0;
        foreach (Tenant::admin()->orderBy('id')->pluck('id') as $tenantId) {
            $prefix = dirname($this->storage->key($tenantId, 'rgps-readings')).'/';
            $token = null;
            do {
                $page = $target['client']->listObjectsV2(array_filter(['Bucket' => $target['bucket'], 'Prefix' => $prefix, 'ContinuationToken' => $token]));
                foreach ($page['Contents'] ?? [] as $object) {
                    if ($object['LastModified']->getTimestamp() < $limit) {
                        $this->storage->remove($object['Key'], $target);
                        $removed++;
                    }
                }
                $token = empty($page['IsTruncated']) ? null : ($page['NextContinuationToken'] ?? null);
            } while ($token !== null);
        }

        return ['removed' => $removed];
    }

    /** Situação de uma leitura da própria pessoa (o resultado fica 1 h no registro do job). */
    public function reading(string $id): array
    {
        $this->calculations->assertAccess();
        $job = str_starts_with($id, 'rgps-reading-') ? $this->jobs->find($id) : null;
        if ($job === null || ($job['name'] ?? null) !== self::READING_JOB || ($job['tenantId'] ?? null) !== Ctx::tenantId() || ($job['userId'] ?? null) !== Ctx::userId()) {
            throw Errors::notFound('Leitura não encontrada. Envie o arquivo de novo.');
        }
        $state = (string) ($job['state'] ?? 'waiting');
        $result = is_array($job['result'] ?? null) ? $job['result'] : null;
        if ($state === 'completed' && $result !== null) {
            return ($result['ok'] ?? false)
                ? ['state' => 'done', 'result' => $result['result'] ?? null, 'messages' => $result['messages'] ?? []]
                : ['state' => 'failed', 'error' => (string) ($result['error'] ?? 'A leitura não foi concluída.')];
        }
        if ($state === 'failed') {
            return ['state' => 'failed', 'error' => 'A leitura não foi concluída. Envie o arquivo de novo.'];
        }

        return ['state' => 'running'];
    }

    // ------------------------------------------------------------------ consultas

    /** Enquadramentos de tempo especial (Decretos 53.831/64, 83.080/79, 2.172/97 e 3.048/99). @param array<string, mixed> $q */
    public function specialTime(array $q): array
    {
        $this->calculations->assertAccess();
        if (! $this->fabrica->active()) {
            throw Errors::rule('RGPS_INTEGRATION_OFF', 'A pesquisa de tempo especial depende da integração com a Fábrica de Cálculos, que não está ativa.');
        }
        $query = array_filter([
            'termo' => isset($q['termo']) ? trim((string) $q['termo']) : null,
            'decretos' => ! empty($q['decretos']) ? implode(',', $q['decretos']) : null,
            'tipos' => ! empty($q['tipos']) ? implode(',', $q['tipos']) : null,
            'page' => 'size:'.(int) $q['size'].',page:'.(int) $q['page'],
        ], static fn ($v) => $v !== null && $v !== '');
        $this->rate->hit('rgps:special-time:'.Ctx::userId(), 120, 600);
        $envelope = $this->cached('rgps:tempo-especial:'.sha1((string) json_encode($query)), 6 * 3600, fn () => $this->client->get('/rgps/api/v1/enquadramentos-tempo-especial', $query));

        return [
            'items' => array_values((array) ($envelope['result'] ?? [])),
            'page' => (array) ($envelope['page-info'] ?? ['current' => (int) $q['page'], 'last' => 1, 'size' => (int) $q['size'], 'count' => 0]),
        ];
    }

    /** Tabelas públicas de índices da Fábrica (piso e teto, reajustes dos benefícios). @param array<string, mixed> $q */
    public function table(string $table, array $q): array
    {
        $this->calculations->assertAccess();
        $query = array_filter(['competenciaInicial' => $q['competenciaInicial'] ?? null, 'competenciaFinal' => $q['competenciaFinal'] ?? null]);
        $envelope = $this->cached("rgps:tabela:{$table}:".sha1((string) json_encode($query)), 12 * 3600, fn () => $this->client->get(RgpsCatalog::TABLES[$table], $query, false));

        return ['items' => array_values((array) ($envelope['result'] ?? []))];
    }

    /**
     * @param  callable(): array<string, mixed>  $fetch
     * @return array<string, mixed>
     */
    private function cached(string $key, int $ttl, callable $fetch): array
    {
        try {
            $hit = Cache::get($key);
        } catch (Throwable) {
            $hit = null;
        }
        if (is_array($hit)) {
            return $hit;
        }
        try {
            $value = $fetch();
        } catch (FabricaException $e) {
            throw match ($e->kind) {
                'input' => Errors::rule('RGPS_REJECTED', $e->describe()),
                'quota' => Errors::rateLimited('A Fábrica de Cálculos limitou as consultas agora. Tente de novo em instantes.'),
                'auth' => new AppError(503, 'RGPS_INTEGRATION_OFF', $e->getMessage()),
                default => new AppError(503, 'RGPS_UNAVAILABLE', $e->getMessage().' Tente novamente em instantes.'),
            };
        }
        try {
            Cache::put($key, $value, $ttl);
        } catch (Throwable) {
        }

        return $value;
    }

    // ------------------------------------------------------------------ segmentador de PDF (no Orvya)

    /**
     * Separa o PDF nos intervalos pedidos ("1-3, 4, 5-12"): um intervalo devolve o PDF; vários, um ZIP. Feito pelo
     * engine do Orvya (pdf-lib), sem a Fábrica de Cálculos.
     *
     * @return array{bytes: string, name: string, contentType: string}
     */
    public function splitPdf(?UploadFile $file, string $ranges): array
    {
        $this->calculations->assertAccess();
        if ($file === null || $file->size === 0) {
            throw Errors::field('file', 'Selecione o PDF.');
        }
        if ($file->size > self::SPLIT_MAX_BYTES || ! str_starts_with($file->buffer, '%PDF')) {
            throw Errors::field('file', $file->size > self::SPLIT_MAX_BYTES ? 'O PDF passa de 80 MB.' : 'O arquivo não é um PDF.');
        }
        $list = self::ranges($ranges);
        $this->rate->hit('rgps:split:'.Ctx::userId(), 30, 600);
        $out = $this->engine->json('/v1/pdf/split', ['pdfBase64' => base64_encode($file->buffer), 'ranges' => $list], 180);
        $segments = is_array($out) ? (array) ($out['segments'] ?? []) : [];
        if ($segments === []) {
            throw Errors::upstream('O PDF não pôde ser separado.');
        }
        $base = trim((string) preg_replace('/[^\pL\pN ._-]+/u', ' ', (string) preg_replace('/\.pdf$/i', '', $file->originalname))) ?: 'documento';
        $base = mb_substr($base, 0, 80);
        if (count($segments) === 1) {
            $s = $segments[0];

            return ['bytes' => (string) base64_decode((string) ($s['pdfBase64'] ?? ''), true), 'name' => "{$base} - páginas {$s['from']}-{$s['to']}.pdf", 'contentType' => 'application/pdf'];
        }
        $zip = new ZipBuilder;
        foreach ($segments as $i => $s) {
            $zip->add(sprintf('%02d - %s - páginas %d-%d.pdf', $i + 1, $base, (int) $s['from'], (int) $s['to']), (string) base64_decode((string) ($s['pdfBase64'] ?? ''), true));
        }

        return ['bytes' => $zip->toBuffer(), 'name' => "{$base} - segmentos.zip", 'contentType' => 'application/zip'];
    }

    /** @return list<array{from: int, to: int}> */
    public static function ranges(string $text): array
    {
        $out = [];
        foreach (preg_split('/[,;]/', $text) ?: [] as $part) {
            $part = trim($part);
            if ($part === '') {
                continue;
            }
            [$from, $to] = array_map('intval', array_map('trim', explode('-', $part, 2) + [1 => $part]));
            if ($from < 1 || $to < $from) {
                throw Errors::field('ranges', "Intervalo inválido: {$part}.");
            }
            $out[] = ['from' => $from, 'to' => $to];
        }
        if ($out === []) {
            throw Errors::field('ranges', 'Informe os intervalos de páginas.');
        }
        if (count($out) > self::SPLIT_MAX_RANGES) {
            throw Errors::field('ranges', 'São aceitos até '.self::SPLIT_MAX_RANGES.' intervalos por vez.');
        }

        return $out;
    }

    private static function mimeOf(UploadFile $file): string
    {
        $mime = strtolower(trim(explode(';', $file->mimetype)[0]));
        $ext = strtolower((string) pathinfo($file->originalname, PATHINFO_EXTENSION));

        return match (true) {
            $ext === 'pdf' || str_starts_with($file->buffer, '%PDF') => 'application/pdf',
            $ext === 'json' => 'application/json',
            $ext === 'txt' => 'text/plain',
            $ext === 'calc' => 'application/octet-stream',
            $mime !== '' => $mime,
            default => 'application/octet-stream',
        };
    }

    private function remove(string $key): void
    {
        try {
            $this->storage->remove($key);
        } catch (Throwable) {
        }
    }
}
