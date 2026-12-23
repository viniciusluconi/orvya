<?php

namespace Tests\Feature;

use App\Models\AuditLog;
use App\Models\FinancialEntry;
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
}
