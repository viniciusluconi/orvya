<?php

namespace Tests\Unit;

use App\Core\Shared\Validators;
use PHPUnit\Framework\Attributes\DataProvider;
use PHPUnit\Framework\TestCase;

/** CPF e CNPJ, inclusive o CNPJ alfanumérico (IN RFB 2.229/2024): 12 posições de letras ou números e 2 dígitos. */
class ValidatorsTest extends TestCase
{
    /** O primeiro é o exemplo publicado pela Receita Federal. @return list<array{0: string, 1: string}> */
    public static function alphanumeric(): array
    {
        return [['12.ABC.345/01DE-35', '12ABC34501DE35'], ['ab.1cd.2ef/0001-70', 'AB1CD2EF000170'], ['zzzzzzzzzzzz62', 'ZZZZZZZZZZZZ62'], ['CNPJ: 12.ABC.345/01DE-35', '12ABC34501DE35']];
    }

    #[DataProvider('alphanumeric')]
    public function test_cnpj_alfanumerico(string $typed, string $stored): void
    {
        $this->assertTrue(Validators::isValidCnpj($typed));
        $this->assertTrue(Validators::isValidCpfCnpj($typed));
        $this->assertSame($stored, Validators::cleanCpfCnpj($typed));
        $this->assertSame(vsprintf('%s%s.%s%s%s.%s%s%s/%s%s%s%s-%s%s', str_split($stored)), Validators::formatCpfCnpj($typed));
    }

    public function test_cnpj_alfanumerico_com_digito_errado_ou_letra_no_fim_e_recusado(): void
    {
        foreach (['12.ABC.345/01DE-36', '12.ABC.345/01DE-3A', '12.ABC.345/01D-35', 'ABCDEFGHIJKLMN'] as $wrong) {
            $this->assertFalse(Validators::isValidCnpj($wrong), $wrong);
            $this->assertFalse(Validators::isValidCpfCnpj($wrong), $wrong);
        }
    }

    public function test_cpf_e_cnpj_numericos_seguem_como_antes(): void
    {
        $this->assertTrue(Validators::isValidCnpj('11.222.333/0001-81'));
        $this->assertFalse(Validators::isValidCnpj('11.222.333/0001-80'));
        $this->assertFalse(Validators::isValidCnpj('00.000.000/0000-00'));
        $this->assertSame('11222333000181', Validators::cnpjFromBase('112223330001'));
        $this->assertSame('11222333000181', Validators::cleanCpfCnpj('11.222.333/0001-81'));
        $this->assertSame('52998224725', Validators::cleanCpfCnpj('CPF 529.982.247-25'));
        $this->assertTrue(Validators::isValidCpfCnpj('CPF 529.982.247-25'));
        $this->assertSame('529.982.247-25', Validators::formatCpfCnpj('52998224725'));
        $this->assertSame('', Validators::cleanCpfCnpj('não informado'));
        $this->assertSame('não informado', Validators::formatCpfCnpj('não informado'));
    }

    /** "CPF52998224725" tem 14 caracteres e 2 dígitos no fim, como o CNPJ novo; quem decide é o dígito verificador. */
    public function test_rotulo_grudado_no_cpf_nao_vira_cnpj(): void
    {
        foreach (['CPF52998224725', 'cpf529.982.247-25', 'Doc529.982.247-25', 'CP.F52.998/2247-25'] as $typed) {
            $this->assertSame('52998224725', Validators::cleanCpfCnpj($typed), $typed);
            $this->assertTrue(Validators::isValidCpfCnpj($typed), $typed);
            $this->assertFalse(Validators::isValidCnpj($typed), $typed);
        }
        // CNPJ válido que começa com três letras e CPF errado com o rótulo: nada muda.
        $this->assertSame('CPF12345000131', Validators::cleanCpfCnpj('CP.F12.345/0001-31'));
        $this->assertTrue(Validators::isValidCnpj('CPF12345000131'));
        $this->assertFalse(Validators::isValidCpfCnpj('CPF52998224724'));
    }

    /** Pedaço de documento digitado na busca: com letra e número juntos, só pode ser do CNPJ novo. */
    public function test_pedaco_de_documento_na_busca(): void
    {
        $this->assertSame('12ABC345', Validators::documentTerm('12.abc.345'));
        $this->assertSame('112223', Validators::documentTerm('11.222.3'));
        $this->assertSame('', Validators::documentTerm('Maria'));
        $this->assertSame('2026', Validators::documentTerm('Processo 2026 da Maria'));
    }
}
