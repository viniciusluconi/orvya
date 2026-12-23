<?php

namespace Tests\Feature;

use App\Models\AuditLog;
use App\Models\FinancialEntry;
use App\Modules\Financial\EntriesService;
use Illuminate\Support\Carbon;
use PHPUnit\Framework\Attributes\DataProvider;
use Tests\TestCase;

/** Série "Repetir mensalmente": o que a edição arrasta, o que a rotina da 1h gera e o que ela não recria. */
class LancamentosSerieTest extends TestCase
{
    use FinancialFixtures;

    /** @return array{0: array<string, mixed>, 1: list<array<string, mixed>>} Escritório e as 12 ocorrências, em ordem. */
    private function serie(string $due, string $value = '1000'): array
    {
        $o = $this->office();
        $group = $o['client']->post('/financial/entries', ['direction' => 'OUT', 'dueDate' => $due, 'counterpartId' => $o['contact']->id, 'description' => 'Aluguel', 'value' => $value, 'categoryId' => self::cat($o, 'Aluguel')['id'], 'accountId' => $o['defaultAccount']['id'], 'recurringMonthly' => true])->assertStatus(201)->json('recurrenceGroupId');

        return [$o, array_map(static fn (string $id) => $o['client']->get("/financial/entries/$id")->json(), FinancialEntry::admin()->where('recurrenceGroupId', $group)->orderBy('dueDate')->pluck('id')->all())];
    }

    /** "vencimento=valor" das ocorrências ativas a partir de uma data. @return list<string> */
    private static function linhas(string $group, string $from): array
    {
        return FinancialEntry::admin()->where('recurrenceGroupId', $group)->whereNull('deletedAt')->where('dueDate', '>=', $from)->orderBy('dueDate')->orderBy('id')->get()
            ->map(static fn (FinancialEntry $e) => $e->dueDate->format('Y-m-d').'='.(float) $e->value)->all();
    }

    /** O corpo inteiro que a tela e os apps antigos mandam ao salvar a edição. */
    private static function corpo(array $e): array
    {
        return ['kind' => $e['kind'], 'settled' => $e['settled'], 'dueDate' => substr($e['dueDate'], 0, 10), 'settledAt' => null, 'counterpartId' => $e['counterpartId'], 'description' => $e['description'], 'value' => $e['value'], 'documentNumber' => $e['documentNumber'], 'categoryId' => $e['categoryId'], 'costCenterId' => $e['costCenterId'], 'accountId' => $e['accountId'], 'matterId' => $e['matterId']];
    }

    public function test_este_e_os_proximos_aplica_so_o_campo_mudado(): void
    {
        [$o, $rows] = $this->serie('2027-01-31');
        $c = $o['client'];
        $group = $rows[0]['recurrenceGroupId'];
        $c->put("/financial/entries/{$rows[10]['id']}", ['value' => '2000'])->assertOk();
        $c->put("/financial/entries/{$rows[5]['id']}", ['dueDate' => '2027-07-02'])->assertOk();
        $before = self::linhas($group, '2027-01-01');

        $c->put("/financial/entries/{$rows[1]['id']}", ['description' => 'Aluguel da sala', 'scope' => 'following'] + self::corpo($rows[1]))->assertOk();
        $this->assertSame($before, self::linhas($group, '2027-01-01'));
        $this->assertSame(11, FinancialEntry::admin()->where('recurrenceGroupId', $group)->where('description', 'Aluguel da sala')->count());
        // Cada lançamento alterado guarda o próprio antes e depois.
        $log = AuditLog::admin()->where('entityId', $rows[7]['id'])->where('action', 'financial.entry.update')->get();
        $this->assertCount(1, $log);
        $this->assertSame(['description' => 'Aluguel'], (array) $log[0]->before);
        $this->assertSame('Aluguel da sala', ((array) $log[0]->after)['description']);
        $this->assertSame('following', ((array) $log[0]->after)['scope']);
    }

    public function test_mudar_o_dia_da_serie_preserva_a_data_adiada(): void
    {
        [$o, $rows] = $this->serie('2027-01-31');
        $group = $rows[0]['recurrenceGroupId'];
        $o['client']->put("/financial/entries/{$rows[5]['id']}", ['dueDate' => '2027-07-02'])->assertOk();
        // Fevereiro é dia 28 só porque o mês é curto: março a dezembro (30 e 31) seguem a mudança.
        $o['client']->put("/financial/entries/{$rows[1]['id']}", ['dueDate' => '2027-02-20', 'scope' => 'following'])->assertOk();
        $this->assertSame(['2027-01-31', '2027-02-20', '2027-03-20', '2027-04-20', '2027-05-20', '2027-07-02', '2027-07-20', '2027-08-20', '2027-09-20', '2027-10-20', '2027-11-20', '2027-12-20'], array_map(static fn ($l) => substr($l, 0, 10), self::linhas($group, '2027-01-01')));
    }

    public function test_mudar_o_dia_alcanca_todos_os_meses_da_serie_que_ja_teve_outros_dias(): void
    {
        [$o, $rows] = $this->serie('2027-01-05');
        $group = $rows[0]['recurrenceGroupId'];
        $move = static fn (int $i, string $due, string $scope) => $o['client']->put("/financial/entries/{$rows[$i]['id']}", ['dueDate' => $due, 'scope' => $scope])->assertOk();
        $dias = static fn () => array_map(static fn ($l) => substr($l, 5, 5), self::linhas($group, '2027-01-01'));
        $move(4, '2027-05-10', 'following');
        $move(8, '2027-09-15', 'following');
        // Adiadas sozinhas: uma dentro de um trecho e outra na virada entre dois.
        $move(2, '2027-03-12', 'this');
        $move(7, '2027-08-25', 'this');
        $this->assertSame(['01-05', '02-05', '03-12', '04-05', '05-10', '06-10', '07-10', '08-25', '09-15', '10-15', '11-15', '12-15'], $dias());

        $move(1, '2027-02-20', 'following');
        $this->assertSame(['01-05', '02-20', '03-12', '04-20', '05-20', '06-20', '07-20', '08-25', '09-20', '10-20', '11-20', '12-20'], $dias());
    }

    public function test_trecho_curto_que_termina_em_fevereiro_tambem_acompanha(): void
    {
        [$o, $rows] = $this->serie('2026-09-30');
        foreach ([4 => '2027-01-31', 6 => '2027-03-29', 1 => '2026-10-17'] as $i => $due) {
            $o['client']->put("/financial/entries/{$rows[$i]['id']}", ['dueDate' => $due, 'scope' => 'following'])->assertOk();
        }
        $this->assertSame(['2026-12-17=1000', '2027-01-17=1000', '2027-02-17=1000', '2027-03-17=1000'], array_slice(self::linhas($rows[0]['recurrenceGroupId'], '2026-12-01'), 0, 4));
    }

    public function test_a_rotina_segue_o_dia_novo_da_serie(): void
    {
        [$o, $rows] = $this->serie('2026-01-31');
        $group = $rows[0]['recurrenceGroupId'];
        $o['client']->put("/financial/entries/{$rows[5]['id']}", ['dueDate' => '2026-06-10', 'scope' => 'following'])->assertOk();
        app(EntriesService::class)->extendRecurring(Carbon::parse('2026-04-15T12:00:00Z'));
        $this->assertSame(['2027-01-10=1000', '2027-02-10=1000', '2027-03-10=1000'], self::linhas($group, '2027-01-01'));
    }

    public function test_a_rotina_mantem_o_dia_31_depois_de_fevereiro(): void
    {
        [, $rows] = $this->serie('2026-03-31');
        $group = $rows[0]['recurrenceGroupId'];
        app(EntriesService::class)->extendRecurring(Carbon::parse('2026-07-31T12:00:00Z'));
        $this->assertSame(['2027-02-28=1000', '2027-03-31=1000', '2027-04-30=1000', '2027-05-31=1000', '2027-06-30=1000'], self::linhas($group, '2027-02-01'));
    }

    /** O último vencimento serve para os dois dias, o antigo e o novo: vale o mais recente. */
    #[DataProvider('trocasDeDia')]
    public function test_a_rotina_segue_o_dia_novo_quando_a_serie_termina_em_mes_curto(string $start, int $index, string $due, array $expected): void
    {
        [$o, $rows] = $this->serie($start);
        $group = $rows[0]['recurrenceGroupId'];
        $o['client']->put("/financial/entries/{$rows[$index]['id']}", ['dueDate' => $due, 'scope' => 'following'])->assertOk();
        app(EntriesService::class)->extendRecurring(Carbon::parse($expected[3])->subMonths(11)->addHours(12));
        $last = array_slice(self::linhas($group, $start), 11);
        $this->assertSame($expected, array_map(static fn ($l) => substr($l, 0, 10), $last));
    }

    /** @return array<string, array{string, int, string, list<string>}> */
    public static function trocasDeDia(): array
    {
        return [
            '31 para 28, última em fevereiro' => ['2026-03-31', 8, '2026-11-28', ['2027-02-28', '2027-03-28', '2027-04-28', '2027-05-28']],
            '31 para 28 só um mês antes da última' => ['2026-03-31', 10, '2027-01-28', ['2027-02-28', '2027-03-28', '2027-04-28', '2027-05-28']],
            '31 para 30, última em mês de 30 dias' => ['2026-07-31', 8, '2027-03-30', ['2027-06-30', '2027-07-30', '2027-08-30', '2027-09-30']],
        ];
    }

    public function test_antecipar_so_um_mes_perto_do_fim_nao_muda_o_dia_da_serie(): void
    {
        [$o, $rows] = $this->serie('2026-03-31');
        $group = $rows[0]['recurrenceGroupId'];
        $o['client']->put("/financial/entries/{$rows[10]['id']}", ['dueDate' => '2027-01-28', 'scope' => 'this'])->assertOk();
        app(EntriesService::class)->extendRecurring(Carbon::parse('2026-07-01T12:00:00Z'));
        $this->assertSame(['2027-01-28=1000', '2027-02-28=1000', '2027-03-31=1000', '2027-04-30=1000', '2027-05-31=1000'], self::linhas($group, '2027-01-01'));
    }

    public function test_ultimos_meses_excluidos_um_a_um_nao_voltam(): void
    {
        [$o, $rows] = $this->serie('2026-01-10');
        $group = $rows[0]['recurrenceGroupId'];
        foreach ([9, 10, 11] as $i) {
            $o['client']->del("/financial/entries/{$rows[$i]['id']}?scope=this")->assertStatus(204);
        }
        app(EntriesService::class)->extendRecurring(Carbon::parse('2026-01-15T12:00:00Z'));
        $this->assertCount(9, self::linhas($group, '2026-01-01'));
        // Os meses seguintes continuam sendo gerados, sem recriar os excluídos.
        app(EntriesService::class)->extendRecurring(Carbon::parse('2026-03-15T12:00:00Z'));
        $this->assertSame(['2026-09-10=1000', '2027-01-10=1000', '2027-02-10=1000'], self::linhas($group, '2026-09-01'));
    }

    public function test_alterar_so_o_ultimo_lancamento_nao_vira_modelo_da_serie(): void
    {
        [$o, $rows] = $this->serie('2026-01-10');
        $c = $o['client'];
        $group = $rows[0]['recurrenceGroupId'];
        $c->put("/financial/entries/{$rows[11]['id']}", ['value' => '2000', 'description' => 'Aluguel e reajuste', 'dueDate' => '2027-02-02', 'scope' => 'this'])->assertOk();
        app(EntriesService::class)->extendRecurring(Carbon::parse('2026-04-15T12:00:00Z'));
        $this->assertSame(['2027-01-10=1000', '2027-02-02=2000', '2027-02-10=1000', '2027-03-10=1000'], self::linhas($group, '2026-12-01'));
        $this->assertSame(1, FinancialEntry::admin()->where('recurrenceGroupId', $group)->where('description', 'Aluguel e reajuste')->count());

        // "Este e os próximos" a partir do último, ao contrário, vale para os meses que ainda vão nascer.
        $last = FinancialEntry::admin()->where('recurrenceGroupId', $group)->orderByDesc('dueDate')->first();
        $c->put("/financial/entries/{$last->id}", ['value' => '1500', 'scope' => 'following'])->assertOk();
        app(EntriesService::class)->extendRecurring(Carbon::parse('2026-05-15T12:00:00Z'));
        $this->assertSame(['2027-03-10=1500', '2027-04-10=1500'], self::linhas($group, '2027-03-01'));
    }
}
