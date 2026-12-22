<?php

namespace App\Modules\Matters;

use App\Core\Context\Ctx;
use App\Core\Errors\AppError;
use App\Core\Errors\Errors;
use App\Core\Services\AuditService;
use App\Core\Services\EngineClient;
use App\Models\MatterInstance;
use App\Models\Movement;
use Illuminate\Support\Facades\Cache;
use Symfony\Component\HttpFoundation\Response;

/**
 * Documentos dos andamentos do TJPR (Projudi e eproc), abertos na hora pela conta da plataforma no tribunal.
 * Nada é gravado no armazenamento do Orvya: a lista (só nomes e tipos) fica em cache por algumas horas e o
 * arquivo passa pela memória até o navegador. Os links do tribunal valem só na sessão que os gerou, por isso
 * o engine relê a página do processo a cada pedido (services/engine/.../publicCourts/courtDocuments.ts).
 * Cada abertura fica na auditoria (`movement.court_document.open`): o tribunal registra o acesso em nome da conta.
 */
final class CourtDocuments
{
    /** Chaves dos andamentos lidos com a conta: "TJPR:PROJUDI:12", "TJPR:PROJUDI:G2:4", "TJPR:EPROC:7". */
    private const KEY = '/^TJPR:(PROJUDI|EPROC):(?:(G2):)?(\d{1,9})$/';

    private const LIST_TTL = 6 * 3600;

    public function __construct(private MattersService $matters, private EngineClient $engine) {}

    /** @return array{system: string, grade: string, sequence: int}|null */
    public static function keyOf(Movement $movement): ?array
    {
        if ($movement->source !== 'AUTOMATIC') {
            return null;
        }
        $aliases = is_array($movement->provenance) ? ($movement->provenance['sourceKeys'] ?? []) : [];
        foreach ([$movement->sourceKey, ...(is_array($aliases) ? $aliases : [])] as $key) {
            if (is_string($key) && preg_match(self::KEY, $key, $m)) {
                return ['system' => $m[1], 'grade' => $m[2] !== '' ? $m[2] : 'G1', 'sequence' => (int) $m[3]];
            }
        }

        return null;
    }

    /** O andamento tem documentos que podem ser abertos no tribunal (marca a ação na tela). */
    public static function supports(Movement $movement): bool
    {
        return self::keyOf($movement) !== null;
    }

    /** @return array{0: Movement, 1: array{system: string, grade: string, digits: string, sequence: int}} */
    private function resolve(string $matterId, string $movementId): array
    {
        $matter = $this->matters->getVisible($matterId);
        $movement = Movement::query()->where('matterId', $matterId)->where('id', $movementId)->first();
        if (! $movement) {
            throw Errors::notFound('Andamento não encontrado.');
        }
        if (self::keyOf($movement) === null) {
            throw new AppError(422, 'COURT_DOCUMENTS_UNSUPPORTED', 'Este andamento não tem documentos no tribunal que o Orvya consiga abrir.');
        }
        $ref = $this->refOf($matterId, (string) $matter->cnjNumber, $movement);
        if ($ref === null) {
            throw new AppError(422, 'COURT_DOCUMENTS_UNSUPPORTED', 'O processo não tem número CNJ para abrir os documentos no tribunal.');
        }

        return [$movement, $ref];
    }

    /**
     * Referência do andamento no tribunal, ou nula sem chave do TJPR ou sem número CNJ. No 2º grau o recurso pode ter
     * número próprio (agravo): o da instância do andamento vale antes.
     *
     * @return array{system: string, grade: string, digits: string, sequence: int}|null
     */
    private function refOf(string $matterId, string $cnjNumber, Movement $movement): ?array
    {
        $key = self::keyOf($movement);
        if ($key === null) {
            return null;
        }
        $number = null;
        if ($key['grade'] === 'G2' && $movement->instanceId) {
            $number = MatterInstance::query()->where('id', $movement->instanceId)->where('matterId', $matterId)->value('cnjNumber');
        }
        $digits = preg_replace('/\D/', '', (string) ($number ?: $cnjNumber));
        if (strlen($digits) !== 20) {
            return null;
        }

        return ['system' => $key['system'], 'grade' => $key['grade'], 'digits' => $digits, 'sequence' => $key['sequence']];
    }

    private static function cacheKey(Movement $movement, string $digits): string
    {
        return 'court-documents:'.Ctx::tenantId().':'.$movement->id.':'.$digits;
    }

    /**
     * @return list<array{id: string, name: string, type: ?string}>
     */
    private static function items(mixed $items): array
    {
        return array_values(array_map(static fn (array $item) => [
            'id' => (string) $item['id'],
            'name' => (string) $item['name'],
            'type' => isset($item['type']) ? (string) $item['type'] : null,
        ], is_array($items) ? array_filter($items, 'is_array') : []));
    }

    /** @return array{items: list<array{id: string, name: string, type: ?string}>} */
    public function list(string $matterId, string $movementId, bool $fresh = false): array
    {
        [$movement, $ref] = $this->resolve($matterId, $movementId);
        $cacheKey = self::cacheKey($movement, $ref['digits']);
        if ($fresh) {
            Cache::forget($cacheKey);
        }
        $items = Cache::remember($cacheKey, self::LIST_TTL, function () use ($ref) {
            $response = $this->engine->json('/v1/court/documents/list', ['ref' => $ref], 90);

            return self::items($response['items'] ?? null);
        });

        return ['items' => $items];
    }

    /**
     * Documentos de vários andamentos do processo de uma vez (a aba Andamentos lista sozinha ao abrir): o que já está
     * em cache sai dele, e o resto vai ao tribunal numa abertura por processo (sistema, instância e número), não uma
     * por andamento. Andamento que falhou ou não foi achado fica de fora da resposta e não entra no cache.
     *
     * @param  list<string>  $movementIds
     * @param  int  $timeout  espera máxima por processo no tribunal, em segundos
     * @return array{items: list<array{movementId: string, items: list<array{id: string, name: string, type: ?string}>}>}
     */
    public function listMany(string $matterId, array $movementIds, int $timeout = 150): array
    {
        $matter = $this->matters->getVisible($matterId);
        $movements = Movement::query()->where('matterId', $matterId)->whereIn('id', array_slice(array_values(array_unique($movementIds)), 0, 100))->get();
        $result = [];
        /** @var array<string, array{ref: array{system: string, grade: string, digits: string}, sequences: array<int, list<Movement>>}> $groups */
        $groups = [];
        foreach ($movements as $movement) {
            $ref = $this->refOf($matterId, (string) $matter->cnjNumber, $movement);
            if ($ref === null) {
                continue;
            }
            $cached = Cache::get(self::cacheKey($movement, $ref['digits']));
            if (is_array($cached)) {
                $result[] = ['movementId' => $movement->id, 'items' => $cached];

                continue;
            }
            $group = $ref['system'].':'.$ref['grade'].':'.$ref['digits'];
            $groups[$group] ??= ['ref' => ['system' => $ref['system'], 'grade' => $ref['grade'], 'digits' => $ref['digits']], 'sequences' => []];
            $groups[$group]['sequences'][$ref['sequence']][] = $movement;
        }
        foreach ($groups as $group) {
            try {
                $response = $this->engine->json('/v1/court/documents/list-many', ['batch' => $group['ref'] + ['sequences' => array_keys($group['sequences'])]], $timeout);
            } catch (\Throwable $e) {
                // O tribunal fora do ar ou a conta desligada não quebram a aba: os andamentos ficam sem a lista.
                report($e);

                continue;
            }
            foreach (is_array($response['items'] ?? null) ? $response['items'] : [] as $entry) {
                if (! is_array($entry) || ! is_array($entry['items'] ?? null)) {
                    continue;
                }
                $items = self::items($entry['items']);
                foreach ($group['sequences'][(int) ($entry['sequence'] ?? 0)] ?? [] as $movement) {
                    Cache::put(self::cacheKey($movement, $group['ref']['digits']), $items, self::LIST_TTL);
                    $result[] = ['movementId' => $movement->id, 'items' => $items];
                }
            }
        }

        return ['items' => $result];
    }

    /**
     * O arquivo de um documento, lido agora no tribunal, com a abertura na auditoria. `$via` diz quem abriu quando não
     * foi a tela (o Assistente, a pedido da pessoa).
     *
     * @return array{bytes: string, type: string, name: string}
     */
    public function file(string $matterId, string $movementId, string $documentId, ?string $via = null, int $timeout = 120): array
    {
        [$movement, $ref] = $this->resolve($matterId, $movementId);
        $response = $this->engine->response('/v1/court/documents/open', ['ref' => $ref, 'id' => $documentId], $timeout);
        $name = rawurldecode((string) $response->header('X-Document-Name')) ?: 'documento';
        $type = (string) ($response->header('Content-Type') ?: 'application/octet-stream');
        app(AuditService::class)->log([
            'action' => 'movement.court_document.open',
            'entity' => 'Movement',
            'entityId' => $movement->id,
            'after' => ['matterId' => $matterId, 'system' => $ref['system'], 'grade' => $ref['grade'], 'sequence' => $ref['sequence'], 'document' => $name] + ($via !== null ? ['via' => $via] : []),
        ]);

        return ['bytes' => $response->body(), 'type' => $type, 'name' => $name];
    }

    public function open(string $matterId, string $movementId, string $documentId): Response
    {
        ['bytes' => $bytes, 'type' => $type, 'name' => $name] = $this->file($matterId, $movementId, $documentId);
        $ascii = preg_replace('/[^\x20-\x7E]|["\\\\]/', '_', $name);

        $headers = [
            'Content-Type' => $type,
            'Content-Disposition' => "inline; filename=\"{$ascii}\"; filename*=UTF-8''".rawurlencode($name),
            'Cache-Control' => 'private, no-store',
            'X-Content-Type-Options' => 'nosniff',
        ];
        // Documento em HTML do eproc: sem scripts nem acesso à origem do app. No PDF, o `sandbox` impediria o
        // leitor do navegador de abrir o arquivo.
        if (str_contains(strtolower($type), 'html')) {
            $headers['Content-Security-Policy'] = 'sandbox';
        }

        return response($bytes, 200, $headers);
    }
}
