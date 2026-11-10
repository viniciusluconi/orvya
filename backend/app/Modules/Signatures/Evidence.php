<?php

namespace App\Modules\Signatures;

use App\Core\Context\Ctx;
use App\Core\Database\Db;
use App\Core\Services\EngineClient;
use App\Core\Support\Js;
use App\Models\SignatureEvidence;
use DateTimeInterface;
use Illuminate\Support\Carbon;
use stdClass;

/**
 * Trilha de evidências (evidence.ts). O JSON canônico e o hash vêm do serviço Node (`evidence/build` e
 * `evidence/verify`, mesmo código do original), para o formato do hash não depender da serialização do PHP.
 */
final class Evidence
{
    public static function sha256(string $value): string
    {
        return hash('sha256', $value);
    }

    /** Agora em milissegundos exatos: as colunas são timestamp(3) e as provas comparam o ISO gravado. */
    public static function nowMs(): Carbon
    {
        return Carbon::createFromTimestampMs(Js::now(), 'UTC');
    }

    public static function iso(?DateTimeInterface $date): ?string
    {
        return $date ? Carbon::instance($date)->utc()->format('Y-m-d\TH:i:s.v\Z') : null;
    }

    /** Valor para `update` em massa, que não passa pelos casts do model. */
    public static function dbTime(Carbon $date): string
    {
        return $date->copy()->utc()->format('Y-m-d H:i:s.v');
    }

    /**
     * Dentro de `Db::tx`. A trava por envelope serializa a sequência entre processos.
     *
     * @param array<string, mixed> $payload
     * @param array{actor?: ?string, ip?: ?string, userAgent?: ?string} $meta
     */
    public static function appendEvidence(string $envelopeId, string $type, string $text, array $payload = [], array $meta = []): void
    {
        Db::app()->select('SELECT pg_advisory_xact_lock(hashtext(?))', ["signature-evidence:{$envelopeId}"]);
        $last = SignatureEvidence::query()->where('envelopeId', $envelopeId)->orderByDesc('seq')->first(['seq', 'hash']);
        $seq = ($last->seq ?? 0) + 1;
        $actor = $meta['actor'] ?? null;
        $scrub = static fn (?string $v) => $v === null ? null : mb_scrub($v, 'UTF-8');
        $built = app(EngineClient::class)->json('/v1/signatures/evidence/build', [
            'envelopeId' => $envelopeId,
            'seq' => $seq,
            'type' => $type,
            'actor' => $actor,
            'occurredAt' => self::iso(self::nowMs()),
            'prevHash' => $last->hash ?? null,
            'payload' => $payload === [] ? new stdClass : $payload,
            'ip' => $scrub($meta['ip'] ?? null),
            'userAgent' => $scrub($meta['userAgent'] ?? null),
        ]);
        SignatureEvidence::query()->create([
            'tenantId' => Ctx::tenantId(),
            'envelopeId' => $envelopeId,
            'seq' => $seq,
            'type' => $type,
            'actor' => $actor,
            'text' => mb_substr($text, 0, 1000),
            // O JSON decodificado em array perde a distinção entre {} e []; o hash cobre {}.
            'payload' => $built['payload'] === [] ? new stdClass : $built['payload'],
            'ip' => $built['ip'],
            'userAgent' => $built['userAgent'],
            'occurredAt' => Carbon::parse($built['occurredAt'])->utc(),
            'prevHash' => $built['prevHash'],
            'hash' => $built['hash'],
        ]);
    }

    /**
     * Primeiro `seq` quebrado, ou null se a cadeia está íntegra.
     *
     * @param iterable<SignatureEvidence> $events
     */
    public static function verifyChain(string $envelopeId, iterable $events): ?int
    {
        $list = [];
        foreach ($events as $e) {
            $list[] = [
                'seq' => $e->seq, 'type' => $e->type, 'actor' => $e->actor, 'payload' => $e->payload,
                'occurredAt' => self::iso($e->occurredAt), 'prevHash' => $e->prevHash, 'hash' => $e->hash,
            ];
        }
        $result = app(EngineClient::class)->json('/v1/signatures/evidence/verify', ['envelopeId' => $envelopeId, 'events' => $list]);

        return $result['brokenSeq'] ?? null;
    }
}
