<?php

namespace App\Modules\Publications;

use App\Core\Services\EngineClient;
use Illuminate\Support\Carbon;

/**
 * Provedor real do original (`DjenPublicationProvider`, de search-api): a leitura do DJEN vive no serviço Node
 * (`POST /v1/court/publications/fetchNew`, ver services/engine/README.md).
 */
class EnginePublicationProvider implements PublicationProvider
{
    public string $name = 'DJEN';

    public bool $automatic = true;

    /** A leitura pagina o DJEN e respeita as pausas do limitador do serviço. */
    private const TIMEOUT = 600;

    public function __construct(private EngineClient $engine) {}

    public function fetchNew(array $search, ?Carbon $since): array
    {
        $response = $this->engine->json('/v1/court/publications/fetchNew', ['search' => $search, 'since' => $since?->copy()->utc()->format('Y-m-d\TH:i:s.v\Z')], self::TIMEOUT);

        return array_map(static fn (array $item) => ['publishedAt' => Carbon::parse($item['publishedAt'])->utc()] + $item, $response['result'] ?? []);
    }
}
