<?php

namespace App\Modules\Captain\Office;

use App\Models\Activity;
use App\Models\Consultation;
use App\Models\Document;
use App\Models\FinancialEntry;
use App\Models\Publication;
use Closure;

/**
 * O que o Assistente não lê por ser de processo em segredo de justiça. Toda saída de dado do escritório para o modelo
 * passa por um destes filtros. O processo na lixeira continua valendo: por isso nenhum deles olha `deletedAt`.
 */
final class OfficeSecrecy
{
    /** O que vai no lugar da descrição do lançamento e da cobrança: o texto costuma citar as partes e o assunto. */
    public const ENTRY = 'Lançamento de processo em segredo de justiça';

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

    /**
     * Atendimentos: o processo deles ou, soltos, aquele de que a exclusão os soltou (`restrictedMatterId`). Como na
     * visibilidade, o vínculo atual vale sobre a origem: religado a um processo comum, o item é dele.
     */
    public static function openConsultations(): Closure
    {
        return static fn ($q) => $q->where(self::open())->where(static fn ($w) => $w->whereNotNull('matterId')->orWhere(self::open('restrictedMatterId')));
    }

    /** Atividades e documentos: como o atendimento e, ligados a um atendimento, pela regra dele também. */
    public static function openItems(): Closure
    {
        return static fn ($q) => $q->where(self::openConsultations())
            ->where(static fn ($w) => $w->whereNull('consultationId')->orWhereNotIn('consultationId', static fn ($c) => $c->select('id')->from('Consultation')
                ->where(static fn ($x) => $x->whereIn('matterId', self::matterIds())
                    ->orWhere(static fn ($y) => $y->whereNull('matterId')->whereIn('restrictedMatterId', self::matterIds())))));
    }

    /**
     * Publicações: a do processo e a que chegou sem vínculo com o número de um processo em segredo (na lixeira ou
     * repetido) ou de um recurso ou desdobramento dele, que a captura não vincula.
     */
    public static function openPublications(): Closure
    {
        return static fn ($q) => $q->where(self::open())
            ->where(static fn ($w) => $w->whereNotNull('matterId')->orWhereNull('cnjNumber')
                ->orWhere(static fn ($n) => $n
                    ->whereNotIn('cnjNumber', static fn ($m) => $m->select('cnjNumber')->from('Matter')->where('judicialSecrecy', true)->whereNotNull('cnjNumber'))
                    ->whereNotIn('cnjNumber', static fn ($i) => $i->selectRaw("regexp_replace(\"cnjNumber\", '[^0-9]', '', 'g')")->from('MatterInstance')
                        ->whereIn('matterId', self::matterIds())->whereNotNull('cnjNumber'))));
    }

    /** Lançamentos: o do processo e a tarifa do provedor, que copia a descrição do lançamento cobrado e não tem processo. */
    public static function openEntries(): Closure
    {
        return static fn ($q) => $q->where(self::open())
            ->where(static fn ($w) => $w->whereNull('documentNumber')->orWhereNotIn('documentNumber', static fn ($e) => $e->selectRaw("'asaas-fee:' || \"chargeExternalId\"")
                ->from('FinancialEntry')->whereNotNull('chargeExternalId')->whereIn('matterId', self::matterIds())));
    }

    /** O registro é de processo em segredo de justiça? As mesmas regras das listas. */
    public static function covers(Activity|Consultation|Document|FinancialEntry|Publication $row): bool
    {
        $open = match (true) {
            $row instanceof Publication => self::openPublications(),
            $row instanceof FinancialEntry => self::openEntries(),
            $row instanceof Consultation => self::openConsultations(),
            default => self::openItems(),
        };

        return ! $row::query()->whereKey($row->getKey())->where($open)->exists();
    }
}
