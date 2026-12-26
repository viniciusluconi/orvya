<?php

namespace App\Modules\SupportMcp;

use App\Models\Matter;
use App\Modules\Captain\Office\OfficeSecrecy;
use Closure;
use Illuminate\Database\Eloquent\Model;

/**
 * Processo em segredo de justiça não vai para o assistente do atendimento, como não vai para o Assistente do app: as mesmas
 * regras (OfficeSecrecy), aplicadas depois da visibilidade da pessoa, que é a das rotas do app.
 */
final class AtendeSecrecy
{
    public const DENIED = 'Este registro é de um processo em segredo de justiça, que o atendimento não consulta nem altera. Oriente a pessoa a tratar dele direto no app.';

    /** @return Closure a parte da consulta que deixa de fora os processos em segredo */
    public static function openMatters(): Closure
    {
        return static fn ($q) => $q->where('judicialSecrecy', false);
    }

    /** Chame depois de o app confirmar que a pessoa vê o registro: a recusa não pode revelar o que ela não vê. */
    public static function assertOpen(SupportPerson $person, string $model, Closure $open, string $id): void
    {
        if (self::allowed($person, $model, $open, [$id]) === []) {
            throw new SupportToolDenied(self::DENIED);
        }
    }

    public static function assertMatter(SupportPerson $person, string $id): void
    {
        self::assertOpen($person, Matter::class, self::openMatters(), $id);
    }

    /**
     * Tira de uma lista do app o que é de processo em segredo.
     *
     * @param  class-string<Model>  $model
     * @param  list<array<string, mixed>>  $items
     * @return array{0: list<array<string, mixed>>, 1: int} os itens que ficam e quantos saíram
     */
    public static function filter(SupportPerson $person, string $model, Closure $open, array $items): array
    {
        $allowed = array_flip(self::allowed($person, $model, $open, array_column($items, 'id')));
        $kept = array_values(array_filter($items, static fn (array $item) => isset($allowed[$item['id']])));

        return [$kept, count($items) - count($kept)];
    }

    /**
     * O que vai na resposta quando uma lista perdeu itens.
     *
     * @return array<string, string>
     */
    public static function note(int $hidden): array
    {
        return $hidden === 0 ? [] : ['nao_mostrados' => "$hidden em segredo de justiça, que a pessoa consulta só no app"];
    }

    /**
     * @param  list<string>  $ids
     * @return list<string>
     */
    private static function allowed(SupportPerson $person, string $model, Closure $open, array $ids): array
    {
        return $ids === [] ? [] : $person->run(static fn () => $model::query()->whereIn('id', $ids)->where($open)->pluck('id')->all());
    }

    /** As regras por tipo de registro. */
    public static function activities(): Closure
    {
        return OfficeSecrecy::openItems();
    }

    public static function publications(): Closure
    {
        return OfficeSecrecy::openPublications();
    }

    public static function entries(): Closure
    {
        return OfficeSecrecy::openEntries();
    }

    public static function envelopes(): Closure
    {
        return OfficeSecrecy::open();
    }
}
