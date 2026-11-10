<?php

namespace Tests\Unit;

use App\Core\Shared\Schemas\Activities;
use App\Core\Support\Js;
use PHPUnit\Framework\TestCase;

/**
 * `Js::date` reproduz o `new Date(string)` do V8 (Node 22, fuso UTC como o servidor do original), inclusive o parser
 * legado que aceita formatos fora do ISO. Antes, só o ISO era reconhecido e `"0"` (ano 2000 no V8) era inválido.
 * Referência gerada por `scripts/tools/v8-date/generate.mjs`.
 */
class V8DateParserTest extends TestCase
{
    public function test_reproduz_o_new_date_do_v8(): void
    {
        $fixture = json_decode((string) file_get_contents(__DIR__.'/../Fixtures/v8-date/cases.json'), true);
        $this->assertGreaterThan(1000, count($fixture['cases']));
        $wrong = [];
        foreach ($fixture['cases'] as [$input, $expected]) {
            $date = Js::date($input);
            // Leitura inteira: `getTimestampMs` passa por ponto flutuante e erra 1 ms perto de ±8,64e15.
            $actual = $date === null ? null : $date->getTimestamp() * 1000 + intdiv($date->micro, 1000);
            if ($actual !== $expected) {
                $wrong[] = json_encode($input, JSON_UNESCAPED_UNICODE).' → V8 '.json_encode($expected).' | PHP '.json_encode($actual);
            }
        }
        $this->assertSame([], array_slice($wrong, 0, 40), count($wrong).' divergências do V8 ('.$fixture['node'].')');
    }

    public function test_formatos_legados_que_divergiam_da_paridade(): void
    {
        $iso = static fn (string $s) => Js::date($s)?->format('Y-m-d\TH:i:s.v\Z');
        $this->assertSame('2000-01-01T00:00:00.000Z', $iso('0'));
        $this->assertSame('2000-01-01T00:00:00.000Z', $iso('00000000000'));
        $this->assertSame('2001-01-01T00:00:00.000Z', $iso('1'));
        $this->assertSame('2001-02-01T00:00:00.000Z', $iso('2'));
        $this->assertSame('2026-10-03T00:00:00.000Z', $iso('10/03/2026')); // mês/dia/ano, no fuso do servidor (UTC)
        $this->assertSame('2001-03-01T00:00:00.000Z', $iso('Etc/GMT+3')); // "Etc" e "GMT" ignorados antes do número
        $this->assertSame('2026-03-10T13:00:00.000Z', $iso('2026-03-10T10:00:00-03:00'));
        // Continuam inválidos.
        $this->assertNull(Js::date('abc'));
        $this->assertNull(Js::date('1 abc'));
        $this->assertNull(Js::date('2026-03-10T25:00'));
        $this->assertNull(Js::date(''));
        $this->assertNull(Js::date(['2026-03-10']));
    }

    public function test_termino_em_formato_legado_anterior_ao_inicio_gera_o_erro_de_ordem_como_no_original(): void
    {
        $body = ['type' => 'EVENT', 'title' => 'Reunião', 'startAt' => '2026-03-10T10:00:00-03:00', 'endAt' => '0', 'responsibleId' => 'u'];
        $result = Activities::activityCreate()->safeParse($body);
        $this->assertFalse($result['success']);
        $messages = array_map(static fn ($i) => [$i['path'], $i['message']], $result['error']->fieldErrors());
        $this->assertContains(['endAt', 'Data/hora inválida'], $messages);
        $this->assertContains(['endAt', 'O término deve ser após o início'], $messages);
    }
}
