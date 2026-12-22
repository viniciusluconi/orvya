<?php

namespace App\Modules\SearchApi;

use App\Core\Context\Ctx;
use App\Core\Services\EngineClient;
use App\Core\Support\Js;
use Illuminate\Support\Facades\Cache;

/**
 * Gateway do `SearchApiService` original: os conectores, a configuração e a auditoria do painel vivem no serviço Node
 * (`POST /v1/court/admin/<método>` com `{ context, args }` e resposta `{ result }`).
 */
class SearchApiService
{
    private const TIMEOUT = 1800;

    private const CATALOG_KEY = 'searchApi:catalog';

    /** Mesmo prazo da disponibilidade guardada pelo serviço (availability.ts). */
    private const CATALOG_TTL = 60;

    public function __construct(private EngineClient $engine) {}

    /** `Ctx` do original no serviço. Campos nulos ficam de fora. */
    public static function context(): array
    {
        $c = Ctx::get();

        return array_filter([
            'requestId' => $c->requestId, 'ip' => $c->ip, 'userAgent' => $c->userAgent, 'userId' => $c->userId, 'userName' => $c->userName,
            'tenantId' => $c->tenantId, 'platformRole' => $c->platformRole, 'sessionId' => $c->sessionId,
            'impersonatedBy' => $c->impersonatedBy, 'impersonationMode' => $c->impersonationMode,
            'member' => $c->member ? ['profile' => $c->member->profile] : null,
        ], static fn ($value) => $value !== null);
    }

    /** Lê o corpo cru para preservar objetos vazios da resposta, que `json()` transformaria em listas. */
    private function call(string $method, array $args = [], bool $assoc = false): mixed
    {
        $raw = $this->engine->binary('/v1/court/admin/'.$method, ['context' => Js::obj(self::context()), 'args' => $args], self::TIMEOUT);
        $body = json_decode($raw, $assoc);

        return $assoc ? ($body['result'] ?? null) : ($body->result ?? null);
    }

    /** O painel mudou algo que afeta a disponibilidade das modalidades. */
    private function mutate(string $method, array $args = []): mixed
    {
        $result = $this->call($method, $args);
        Cache::forget(self::CATALOG_KEY);

        return $result;
    }

    public function weeklyOabRerun(): bool
    {
        return $this->call('weeklyOabRerun') === true;
    }

    public function catalog(): mixed
    {
        return $this->call('catalog');
    }

    private function catalogItems(): array
    {
        return Cache::remember(self::CATALOG_KEY, self::CATALOG_TTL, fn () => $this->call('catalog', [], true)['items'] ?? []);
    }

    public function modalityById(string $id): ?array
    {
        foreach ($this->catalogItems() as $item) {
            if ($item['id'] === $id) {
                return $item;
            }
        }

        return null;
    }

    /** A disponibilidade já vem no catálogo: no original, as duas consultas leem o mesmo retrato de 60 s. */
    public function modalityWithAvailability(string $id): ?array
    {
        return $this->modalityById($id);
    }

    public function availability(): mixed
    {
        return $this->call('availability');
    }

    public function overview(string $period): mixed
    {
        return $this->call('overview', [$period]);
    }

    /** Visão geral: uma linha por integração (estado em três cores, consultas e erros no período). */
    public function board(string $period): mixed
    {
        return $this->call('board', [$period]);
    }

    /** Saídas alternativas dos tribunais (VMs da AWS): saúde, reservas automáticas e hosts. */
    public function egress(): mixed
    {
        return $this->call('egress');
    }

    /** Página pública de status: só nome e estado, guardada por 60 s (rota sem login). */
    public function publicStatus(): mixed
    {
        return Cache::remember('searchApi:publicStatus', 60, fn () => $this->call('publicStatus', [], true));
    }

    /** Cobertura pública dos tribunais (página do site), guardada por 10 min (rota sem login). */
    public function publicCoverage(): mixed
    {
        return Cache::remember('searchApi:publicCoverage', 600, fn () => $this->call('publicCoverage', [], true));
    }

    /**
     * Estado geral para a API pública, sem nomes de tribunais nem fontes: `DOWN` só quando algum tribunal ficou sem
     * nenhum caminho de consulta. Um tribunal fora do ar na consulta direta continua coberto pela reserva da base
     * nacional enquanto ela responde (algum tribunal lido só por ela não está fora). Instabilidade não tira a
     * cobertura. Sem a lista das fontes, vale o estado geral.
     *
     * @return array{at: mixed, overall: string}
     */
    public function publicOverall(): array
    {
        $status = self::asArray($this->publicStatus());
        $at = $status['at'] ?? null;
        if (($status['overall'] ?? null) !== 'DOWN') {
            return ['at' => $at, 'overall' => 'OPERATIONAL'];
        }
        try {
            $coverage = self::asArray($this->publicCoverage());
        } catch (\Throwable) {
            return ['at' => $at, 'overall' => 'DOWN'];
        }
        $source = [];
        foreach ($coverage['groups'] ?? [] as $group) {
            foreach ($group['courts'] ?? [] as $court) {
                $source[$court['acronym'] ?? ''] = $court['source'] ?? null;
            }
        }
        $items = [];
        foreach ($status['groups'] ?? [] as $group) {
            foreach ($group['items'] ?? [] as $item) {
                $items[] = $item;
            }
        }
        if (! $source || ! $items) {
            return ['at' => $at, 'overall' => 'DOWN'];
        }
        $nationalUp = false;
        foreach ($items as $item) {
            if (($source[$item['name'] ?? ''] ?? null) === 'JUSBR' && ($item['state'] ?? null) !== 'DOWN') {
                $nationalUp = true;
            }
        }
        foreach ($items as $item) {
            if (($item['state'] ?? null) === 'DOWN' && (! $nationalUp || ($source[$item['name'] ?? ''] ?? null) === 'JUSBR')) {
                return ['at' => $at, 'overall' => 'DOWN'];
            }
        }

        return ['at' => $at, 'overall' => 'OPERATIONAL'];
    }

    private static function asArray(mixed $value): array
    {
        return is_array($value) ? $value : json_decode(json_encode($value), true) ?? [];
    }

    /** Cobertura para quem está logado (IA de suporte): tribunais e sistemas, sem dizer por qual caminho cada um é lido. */
    public function courtCoverage(): array
    {
        $coverage = self::asArray($this->publicCoverage());
        foreach ($coverage['groups'] ?? [] as $g => $group) {
            foreach ($group['courts'] ?? [] as $c => $court) {
                unset($coverage['groups'][$g]['courts'][$c]['source']);
            }
        }
        if (isset($coverage['summary'])) {
            $coverage['summary'] = ['courts' => $coverage['summary']['courts'] ?? null];
        }

        return $coverage;
    }

    public function detail(string $slug, string $period): mixed
    {
        return $this->call('detail', [$slug, $period]);
    }

    public function events(string $slug, int $page, int $limit): mixed
    {
        return $this->call('events', [$slug, $page, $limit]);
    }

    public function credentials(): mixed
    {
        return $this->call('credentials');
    }

    public function coverage(): mixed
    {
        return $this->call('coverage');
    }

    public function captcha(string $period): mixed
    {
        return $this->call('captcha', [$period]);
    }

    public function captchaSolves(int $page, int $limit): mixed
    {
        return $this->call('captchaSolves', [$page, $limit]);
    }

    public function trts(string $period): mixed
    {
        return $this->call('trts', [$period]);
    }

    public function saveTrts(array $input): mixed
    {
        return $this->mutate('saveTrts', [Js::obj($input)]);
    }

    public function saveCourt(string $slug, array $input): mixed
    {
        return $this->mutate('saveCourt', [$slug, Js::obj($input)]);
    }

    public function testCourt(string $slug, ?string $grade = null): mixed
    {
        return $this->mutate('testCourt', $grade === null ? [$slug] : [$slug, $grade]);
    }

    public function account(string $slug, string $operation, ?array $input = null): mixed
    {
        return $this->mutate('account', $input === null ? [$slug, $operation] : [$slug, $operation, Js::obj($input)]);
    }

    public function saveCaptcha(array $input): mixed
    {
        return $this->mutate('saveCaptcha', [Js::obj($input)]);
    }

    public function testCaptcha(): mixed
    {
        return $this->mutate('testCaptcha');
    }

    public function clearCaptcha(): mixed
    {
        return $this->mutate('clearCaptcha');
    }

    public function source(string $kind): mixed
    {
        return $this->call('source', [$kind]);
    }

    public function saveSource(string $kind, array $input): mixed
    {
        return $this->mutate('saveSource', [$kind, Js::obj($input)]);
    }

    public function testSource(string $kind): mixed
    {
        return $this->mutate('testSource', [$kind]);
    }

    public function restart(string $kind): mixed
    {
        return $this->mutate('restart', [$kind]);
    }

    public function removeSource(string $kind): mixed
    {
        return $this->mutate('removeSource', [$kind]);
    }

    public function dailyRun(): mixed
    {
        return $this->call('dailyRun');
    }

    public function jobStatus(string $id): mixed
    {
        return $this->call('jobStatus', [$id]);
    }
}
