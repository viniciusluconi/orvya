<?php

namespace Tests\Feature\Revisao;

use App\Core\Shared\Dates;
use App\Core\Shared\Schemas\Activities;
use App\Core\Shared\Schemas\Common;
use App\Core\Validation\Schema;
use App\Core\Validation\Z;
use Tests\TestCase;

/**
 * Correções do núcleo de validação apontadas na revisão funcional (docs/historico/portabilidade/REVISAO_FUNCIONAL.md).
 * A referência é o zod 4.6.7 travado no original e no frontend.
 */
class NucleoValidacaoTest extends TestCase
{
    /** @return list<array{path: string, message: string}> */
    private static function issues(Schema $schema, mixed $input): array
    {
        $r = $schema->safeParse($input);

        return $r['success'] ? [] : $r['error']->fieldErrors();
    }

    /** REV-005: o zod 4.6.7 mede strings em code points, não em unidades UTF-16. */
    public function test_rev005_limites_de_texto_contam_code_points(): void
    {
        $emoji = '😀';
        $this->assertTrue(Z::string()->max(16)->safeParse(str_repeat($emoji, 16))['success']);
        $this->assertFalse(Z::string()->max(16)->safeParse(str_repeat($emoji, 17))['success']);
        $this->assertFalse(Z::string()->min(32)->safeParse(str_repeat($emoji, 16))['success']);
        $this->assertTrue(Z::string()->length(3)->safeParse('a'.$emoji.'b')['success']);
    }

    /** REV-009: `$` do PCRE casava antes de um `\n` final; o JS não aceita. */
    public function test_rev009_datas_email_e_datahora_com_quebra_final_sao_recusados(): void
    {
        $this->assertFalse(Dates::isValidISODate("2026-03-10\n"));
        $this->assertTrue(Dates::isValidISODate('2026-03-10'));
        $this->assertFalse(Z::string()->datetime()->safeParse("2026-03-10T10:00:00Z\n")['success']);
        $this->assertTrue(Z::string()->datetime()->safeParse('2026-03-10T10:00:00Z')['success']);
        $this->assertFalse(Z::string()->email()->safeParse("a@exemplo.com\n")['success']);
        $this->assertFalse(Common::isoDate()->safeParse("2026-03-10\n")['success']);
    }

    /** REV-010: campo opcional ausente continua ausente, mesmo com transform que trataria `undefined`. */
    public function test_rev010_opcional_ausente_nao_executa_o_transform(): void
    {
        $text = Z::string()->optional()->transform(static fn ($v) => $v === null ? null : trim($v));
        $schema = Z::object(['city' => $text, 'state' => $text])->partial();
        $r = $schema->safeParse(['city' => 'SP']);
        $this->assertTrue($r['success']);
        $this->assertSame(['city' => 'SP'], $r['data']);

        // `.default()` dentro de `.optional()` continua substituindo a ausência.
        $withDefault = Z::object(['n' => Z::number()->default(5)->optional()]);
        $this->assertSame(['n' => 5], $withDefault->safeParse([])['data']);
    }

    /** REV-011: o erro do construtor vale para os checks sem mensagem própria. */
    public function test_rev011_erro_do_construtor_vale_para_os_checks(): void
    {
        $issues = self::issues(Z::object(['name' => Z::string('Obrigatório')->max(3)]), ['name' => 'abcd']);
        $this->assertSame('Obrigatório', $issues[0]['message']);
    }

    /** REV-011: discriminador inválido lista as opções, como o zod. */
    public function test_rev011_discriminador_invalido_lista_as_opcoes(): void
    {
        $schema = Z::discriminatedUnion('provider', [
            Z::object(['provider' => Z::literal('ASAAS')]),
            Z::object(['provider' => Z::literal('EFI')]),
        ]);
        $issues = self::issues($schema, ['provider' => 'X']);
        $this->assertSame('provider', $issues[0]['path']);
        $this->assertStringContainsString("'ASAAS' | 'EFI'", $issues[0]['message']);
    }

    /** REV-011: a mensagem de regex não expõe o modificador `D`, que só existe no PCRE. */
    public function test_rev011_mensagem_de_regex_sem_modificador_pcre(): void
    {
        $issues = self::issues(Z::object(['t' => Z::string()->regex('/^[a-z]{3}$/D')]), ['t' => 'A']);
        $this->assertStringContainsString('/^[a-z]{3}$/', $issues[0]['message']);
        $this->assertStringNotContainsString('$/D', $issues[0]['message']);
    }

    /** REV-011: "0" é verdadeiro em JS; o reagendamento por data não acusa "Obrigatório" a mais. */
    public function test_rev011_reagendamento_com_data_zero_tem_um_erro_so(): void
    {
        $issues = self::issues(Activities::reschedule(), ['preset' => 'DATE', 'date' => '0']);
        $this->assertCount(1, $issues);
        $this->assertSame('date', $issues[0]['path']);
    }

    /** REV-011 e REV-024: mensagens padrão em português, com "exatamente" em `length`. */
    public function test_rev024_mensagens_padrao_em_portugues(): void
    {
        $schema = Z::object([
            'uf' => Z::string()->length(2),
            'nome' => Z::string()->max(3),
            'limite' => Z::coerceNumber()->int()->min(1)->max(100),
            'tipo' => Z::enum(['A', 'B']),
            'obrigatorio' => Z::string(),
        ]);
        $issues = collect(self::issues($schema, ['uf' => 'ABC', 'nome' => 'abcd', 'limite' => '0', 'tipo' => 'C']))->pluck('message', 'path')->all();
        $this->assertSame('Deve ter exatamente 2 caracteres', $issues['uf']);
        $this->assertSame('Máximo de 3 caracteres', $issues['nome']);
        $this->assertSame('Deve ser maior ou igual a 1', $issues['limite']);
        $this->assertSame('Opção inválida: use um destes valores: "A" | "B"', $issues['tipo']);
        $this->assertSame('Obrigatório', $issues['obrigatorio']);
    }
}
