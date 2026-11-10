<?php

namespace Tests\Feature\Revisao;

use App\Core\Validation\JsonShape;
use App\Core\Validation\Z;
use App\Modules\Asaas\Schemas as AsaasSchemas;
use App\Modules\SearchApi\Schemas as SearchApiSchemas;
use Tests\TestCase;

/**
 * `{}` num campo numérico com `preprocess`: o zod passa o objeto adiante (`Number({})` = NaN, "expected number,
 * received NaN"). O PHP entregava `[]` à função portada e o `[]` seguia para o número (`Number([])` = 0), aceito.
 */
class PreprocessObjetoVazioTest extends TestCase
{
    /** @return list<array{0: string, 1: string}> */
    private static function issues(array $result): array
    {
        return $result['success'] ? [] : array_map(static fn ($i) => [$i['path'], $i['message']], $result['error']->fieldErrors());
    }

    public function test_objeto_vazio_em_numero_com_preprocess_e_nan(): void
    {
        $body = JsonShape::decode('{"enabled":true,"dailyBudgetUsd":{},"monthlyBudgetUsd":"20"}');
        $result = SearchApiSchemas::captchaSettingsSchema()->safeParse($body);
        $this->assertFalse($result['success'], 'O objeto vazio virou 0 e foi aceito.');
        $this->assertSame([['dailyBudgetUsd', 'Tipo inválido: esperado número, recebido NaN']], self::issues($result));
    }

    public function test_objeto_vazio_aninhado_passa_pelo_preprocess_do_objeto(): void
    {
        $body = JsonShape::decode('{"enabled":true,"dailyLimit":{},"intervalSeconds":"5"}');
        $result = SearchApiSchemas::publicCourtSettingsSchema()->safeParse($body);
        $this->assertSame([['dailyLimit', 'Tipo inválido: esperado número, recebido NaN']], self::issues($result));
    }

    public function test_lista_vazia_continua_zero_e_a_funcao_continua_recebendo_array(): void
    {
        // `Number([])` = 0 no JS também.
        $result = SearchApiSchemas::captchaSettingsSchema()->safeParse(JsonShape::decode('{"dailyBudgetUsd":[]}'));
        $this->assertTrue($result['success']);
        $this->assertSame(0, $result['data']['dailyBudgetUsd']);

        $seen = [];
        $schema = Z::preprocess(static function ($v) use (&$seen) {
            $seen[] = $v;

            return $v;
        }, Z::object(['a' => Z::any()]));
        $schema->safeParse(JsonShape::decode('{"a":{}}'));
        $this->assertSame([['a' => []]], $seen, 'As funções portadas recebem {} e [] como array.');

        // A função que monta um valor novo continua valendo (provider padrão do credenciamento).
        $connect = AsaasSchemas::chargeConnect()->safeParse(new \stdClass);
        $this->assertNotContains('provider', array_column($connect['success'] ? [] : $connect['error']->fieldErrors(), 'path'));
    }
}
