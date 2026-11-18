<?php

namespace App\Modules\PublicTools;

use App\Core\Errors\AppError;
use App\Core\Errors\Errors;
use App\Core\Jobs\JobsService;
use App\Core\Services\EngineClient;
use App\Core\Services\RateLimitService;
use App\Core\Services\SettingsService;
use App\Core\Support\Crypto;
use Illuminate\Support\Carbon;
use Illuminate\Support\Facades\Redis;
use Throwable;

/**
 * "Veja seus processos pela OAB" (site, sem login): quantas publicações e processos distintos dos últimos 12 meses o
 * DJEN tem para uma OAB e UF. Só contagens, sem nomes de partes. Cache de 24 h por OAB e UF; limites por IP, por OAB e
 * por dia (teto próprio, Super Admin › Configurações); a consulta usa a prioridade baixa do limitador único do DJEN no
 * engine, que cede a vez à captura dos escritórios. Desligada por padrão ("public.tools").
 */
class OabPreviewService
{
    public const JOB = 'public.oab-preview.run';

    private const CACHE_TTL = 86400;

    private const STATUS_TTL = 3600;

    public function __construct(private SettingsService $settings, private RateLimitService $rate, private JobsService $jobs, private EngineClient $engine) {}

    /** @return array{oabPreviewEnabled: bool, oabPreviewDailyCap: int} */
    public function config(): array
    {
        $v = $this->settings->get('public.tools', []);
        $v = is_array($v) ? $v : [];

        return ['oabPreviewEnabled' => (bool) ($v['oabPreviewEnabled'] ?? false), 'oabPreviewDailyCap' => (int) ($v['oabPreviewDailyCap'] ?? 300)];
    }

    public function assertEnabled(): void
    {
        if (! $this->config()['oabPreviewEnabled']) {
            throw new AppError(503, 'TOOL_DISABLED', 'A busca pela OAB estará disponível em breve.');
        }
    }

    private static function cacheKey(string $oab, string $uf): string
    {
        return "oab-preview:cache:$uf:$oab";
    }

    /**
     * @param  array{oab: string, uf: string, altcha: string}  $input
     * @return array<string, mixed> 200 com o resultado do cache ou 202 com o id da consulta
     */
    public function request(string $ip, array $input): array
    {
        $this->assertEnabled();
        ProofOfWork::verify($input['altcha']);
        $oab = ltrim($input['oab'], '0') ?: '0';
        $uf = $input['uf'];
        $this->rate->hit('oab-preview:ip:'.$ip, 10, 3600);
        $cached = Redis::connection()->get(self::cacheKey($oab, $uf));
        if (is_string($cached) && ($data = json_decode($cached, true)) && is_array($data)) {
            return ['status' => 'done', 'cached' => true] + $data;
        }
        // Teto por OAB (a mesma inscrição consultada por muitos) e teto diário da ferramenta.
        $this->rate->hit("oab-preview:oab:$uf:$oab", 5, 86400);
        $day = Carbon::now((string) config('orvya.commercial_timezone'))->format('Y-m-d');
        $this->rate->hit("oab-preview:day:$day", $this->config()['oabPreviewDailyCap'], 86400);
        $id = Crypto::token(18);
        Redis::connection()->setex("oab-preview:status:$id", self::STATUS_TTL, json_encode(['status' => 'queued']));
        $this->jobs->enqueue(self::JOB, ['id' => $id, 'oab' => $oab, 'uf' => $uf, '__tenantId' => null], ['jobId' => "oab-preview-$id", 'attempts' => 2, 'backoff' => ['type' => 'fixed', 'delay' => 30000]]);

        return ['status' => 'queued', 'id' => $id];
    }

    /** @return array<string, mixed> */
    public function status(string $id): array
    {
        if (! preg_match('/^[A-Za-z0-9_-]{16,40}$/D', $id)) {
            throw Errors::notFound();
        }
        $raw = Redis::connection()->get("oab-preview:status:$id");
        $data = is_string($raw) ? json_decode($raw, true) : null;
        if (! is_array($data)) {
            throw Errors::notFound('Consulta não encontrada ou expirada.');
        }

        return $data;
    }

    /** Job: consulta o DJEN pelo engine (baixa prioridade) e guarda o resultado no cache e no status. */
    public function run(string $id, string $oab, string $uf): void
    {
        $redis = Redis::connection();
        $redis->setex("oab-preview:status:$id", self::STATUS_TTL, json_encode(['status' => 'running']));
        $tz = (string) config('orvya.commercial_timezone');
        $until = Carbon::now($tz);
        $since = $until->copy()->subYear();
        try {
            $r = $this->engine->json('/v1/court/publications/oabPreview', ['oabNumber' => $oab, 'uf' => $uf, 'since' => $since->format('Y-m-d'), 'until' => $until->format('Y-m-d'), 'maxPages' => 20], 900);
            $result = is_array($r['result'] ?? null) ? $r['result'] : [];
            $data = ['publications' => (int) ($result['publications'] ?? 0), 'matters' => (int) ($result['matters'] ?? 0), 'complete' => (bool) ($result['complete'] ?? true), 'since' => $since->format('Y-m-d')];
            $redis->setex(self::cacheKey($oab, $uf), self::CACHE_TTL, json_encode($data));
            $redis->setex("oab-preview:status:$id", self::STATUS_TTL, json_encode(['status' => 'done', 'cached' => false] + $data));
        } catch (Throwable $e) {
            $redis->setex("oab-preview:status:$id", self::STATUS_TTL, json_encode(['status' => 'failed']));
            throw $e;
        }
    }
}
