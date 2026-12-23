<?php

namespace App\Modules\Captain\Office;

use App\Models\Activity;
use App\Models\Consultation;
use App\Models\Document;
use App\Models\Publication;
use Closure;

/**
 * O que o Assistente não lê por ser de processo em segredo de justiça. Toda saída de dado do escritório para o modelo
 * passa por um destes filtros. O processo na lixeira continua valendo: por isso nenhum deles olha `deletedAt`.
 */
final class OfficeSecrecy
{
    /** Ids dos processos em segredo de justiça, para `whereIn` e `whereNotIn`. */
    public static function matterIds(): Closure
    {
        return static fn ($q) => $q->select('id')->from('Matter')->where('judicialSecrecy', true);
    }

    /** Só as linhas de fora do segredo, pela coluna que aponta para o processo. */
    public static function open(string $column = 'matterId'): Closure
    {
        return static fn ($q) => $q->whereNull($column)->orWhereNotIn($column, self::matterIds());
    }

    /** Atendimentos: o processo deles ou aquele de que a exclusão os soltou (`restrictedMatterId`). */
    public static function openConsultations(): Closure
    {
        return static fn ($q) => $q->where(self::open())->where(self::open('restrictedMatterId'));
    }

    /** Atividades e documentos: como o atendimento e, ligados a um atendimento, pela regra dele também. */
    public static function openItems(): Closure
    {
        return static fn ($q) => $q->where(self::openConsultations())
            ->where(static fn ($w) => $w->whereNull('consultationId')->orWhereNotIn('consultationId', static fn ($c) => $c->select('id')->from('Consultation')
                ->where(static fn ($x) => $x->whereIn('matterId', self::matterIds())->orWhereIn('restrictedMatterId', self::matterIds()))));
    }

    /** Publicações: a do processo e a que chegou sem vínculo com o número de um processo em segredo (na lixeira ou repetido). */
    public static function openPublications(): Closure
    {
        return static fn ($q) => $q->where(self::open())
            ->where(static fn ($w) => $w->whereNotNull('matterId')->orWhereNull('cnjNumber')
                ->orWhereNotIn('cnjNumber', static fn ($m) => $m->select('cnjNumber')->from('Matter')->where('judicialSecrecy', true)->whereNotNull('cnjNumber')));
    }

    /** O registro é de processo em segredo de justiça? As mesmas regras das listas. */
    public static function covers(Activity|Consultation|Document|Publication $row): bool
    {
        $open = match (true) {
            $row instanceof Publication => self::openPublications(),
            $row instanceof Consultation => self::openConsultations(),
            default => self::openItems(),
        };

        return ! $row::query()->whereKey($row->getKey())->where($open)->exists();
    }
}
