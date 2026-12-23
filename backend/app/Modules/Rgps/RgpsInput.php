<?php

namespace App\Modules\Rgps;

use App\Core\Errors\Errors;

/**
 * Conferência mínima da entrada antes de enviar à Fábrica de Cálculos: campos obrigatórios e formatos que a Fábrica
 * recusaria de qualquer jeito, com a mensagem no campo do formulário e sem gastar a cota de cálculos. A validação
 * completa (regras de cada espécie, coerência dos períodos) continua sendo da Fábrica.
 */
final class RgpsInput
{
    private const DATE = '/^\d{4}-(0[1-9]|1[0-2])-(0[1-9]|[12]\d|3[01])$/D';

    private const DATE_BR = '/^(0[1-9]|[12]\d|3[01])\/(0[1-9]|1[0-2])\/\d{4}$/D';

    private const COMPETENCE = '/^\d{4}-(0[1-9]|1[0-2])$/D';

    private const CNJ = '/^\d{7}-\d{2}\.\d{4}\.\d\.\d{2}\.\d{4}$/D';

    /** @var list<array{path: string, message: string}> */
    private array $errors = [];

    /** @param array<string, mixed> $input */
    private function __construct(private array $input) {}

    /**
     * Confere a entrada do tipo e lança 422 com os campos a corrigir.
     *
     * @param  array<string, mixed>  $input
     */
    public static function assert(string $kind, array $input): void
    {
        if (self::tooLarge($input)) {
            throw Errors::field('input', 'Os dados do cálculo passam do tamanho aceito (2 MB). Divida o cálculo ou remova salários repetidos.');
        }
        $check = new self($input);
        if ($kind === 'BENEFICIOS') {
            $check->benefits();
        } elseif ($kind === 'ATRASADOS' || $kind === 'VALOR_CAUSA') {
            $check->arrears($kind === 'ATRASADOS');
        }
        if ($check->errors !== []) {
            throw Errors::validation(array_slice($check->errors, 0, 40), 'Confira os dados do cálculo.');
        }
    }

    /** Mede como o texto chega da tela: com o escape padrão do PHP, cada letra acentuada contaria seis bytes. @param array<string, mixed> $input */
    public static function tooLarge(array $input): bool
    {
        $encoded = json_encode($input, JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES);

        return $encoded === false || strlen($encoded) > RgpsCatalog::INPUT_MAX_BYTES;
    }

    private function get(string $path): mixed
    {
        $value = $this->input;
        foreach (explode('.', $path) as $part) {
            if (! is_array($value) || ! array_key_exists($part, $value)) {
                return null;
            }
            $value = $value[$part];
        }

        return $value;
    }

    private function fail(string $path, string $message): void
    {
        $this->errors[] = ['path' => 'input.'.$path, 'message' => $message];
    }

    private function date(string $path, string $label, bool $required, bool $brazilian = false): ?string
    {
        $v = $this->get($path);
        if ($v === null || $v === '') {
            if ($required) {
                $this->fail($path, "Informe {$label}.");
            }

            return null;
        }
        if (! is_string($v) || (! preg_match(self::DATE, $v) && ! ($brazilian && preg_match(self::DATE_BR, $v)))) {
            $this->fail($path, ucfirst($label).' inválida.');

            return null;
        }

        return $v;
    }

    /** @param list<string|int> $allowed */
    private function enum(string $path, array $allowed, string $message): void
    {
        $v = $this->get($path);
        if (! in_array($v, $allowed, true)) {
            $this->fail($path, $message);
        }
    }

    private function benefits(): void
    {
        $this->date('dataApuracao', 'a data de apuração', true);
        $this->date('der', 'a DER', false);
        $this->date('fatoGerador', 'a data do fato gerador', false, true);
        $this->date('dataAcidente', 'a data do acidente', false, true);
        $this->date('dadosSegurado.nascimento', 'a data de nascimento', true);
        $this->enum('dadosSegurado.sexo', ['M', 'F'], 'Escolha o sexo do segurado.');
        $this->enum('dadosSegurado.tipo', ['COMUM', 'PCD', 'RURICOLA'], 'Escolha o tipo de segurado.');
        $this->enum('opcoesContagem.especie', RgpsCatalog::ESPECIES, 'Escolha a espécie do benefício.');
        $periods = $this->get('periodosContribuicao');
        if (! is_array($periods) || ! array_is_list($periods) || $periods === []) {
            $this->fail('periodosContribuicao', 'Informe ao menos um período de contribuição.');

            return;
        }
        if (count($periods) > 3000) {
            $this->fail('periodosContribuicao', 'São aceitos até 3.000 períodos.');

            return;
        }
        foreach ($periods as $i => $p) {
            $n = $i + 1;
            $start = is_array($p) ? ($p['dataInicial'] ?? null) : null;
            $end = is_array($p) ? ($p['dataFinal'] ?? null) : null;
            if (! is_string($start) || ! preg_match(self::DATE, $start)) {
                $this->fail("periodosContribuicao.$i.dataInicial", "Período {$n}: informe a data inicial.");
            }
            if (! is_string($end) || ! preg_match(self::DATE, $end)) {
                $this->fail("periodosContribuicao.$i.dataFinal", "Período {$n}: informe a data final.");
            } elseif (is_string($start) && preg_match(self::DATE, $start) && $end < $start) {
                $this->fail("periodosContribuicao.$i.dataFinal", "Período {$n}: a data final é anterior à inicial.");
            }
            if (! is_array($p) || ! is_string($p['descricao'] ?? null) || trim($p['descricao']) === '') {
                $this->fail("periodosContribuicao.$i.descricao", "Período {$n}: informe a descrição (empresa ou atividade).");
            }
            $salaries = is_array($p) ? ($p['salarios'] ?? []) : [];
            if (! is_array($salaries)) {
                $this->fail("periodosContribuicao.$i.salarios", "Período {$n}: lista de salários inválida.");

                continue;
            }
            foreach ($salaries as $j => $s) {
                if (! is_array($s) || ! is_string($s['competencia'] ?? null) || ! preg_match(self::COMPETENCE, $s['competencia']) || ! is_numeric($s['valor'] ?? null)) {
                    $this->fail("periodosContribuicao.$i.salarios.$j", "Período {$n}: salário com competência (AAAA-MM) ou valor inválido.");
                    break;
                }
            }
        }
    }

    private function arrears(bool $liquidation): void
    {
        $number = $this->get('dadosProcesso.numero');
        if (! is_string($number) || ! preg_match(self::CNJ, $number)) {
            $this->fail('dadosProcesso.numero', 'Informe o número do processo no padrão CNJ (0000000-00.0000.0.00.0000).');
        }
        $this->date('dadosProcesso.protocolo', 'a data do ajuizamento', true);
        if ($liquidation) {
            $this->date('dadosProcesso.citacao', 'a data da citação', true);
        }
        $this->date('dadosProcesso.transito', 'a data do trânsito em julgado', false);
        $update = $this->get('opcoesCalculo.dataAtualizacao');
        if (! is_string($update) || ! preg_match(self::COMPETENCE, $update)) {
            $this->fail('opcoesCalculo.dataAtualizacao', 'Informe o mês de atualização do cálculo (AAAA-MM).');
        }
        foreach (['consectariosPrincipal' => 'do principal', 'consectariosAcessorios' => 'dos acessórios'] as $key => $label) {
            $this->enum("opcoesCalculo.$key.encadeamentoCorrecao", ['MANUAL_EM_VIGOR_PREVIDENCIARIO', 'RES_134_PREVIDENCIARIO', 'MANUAL_EM_VIGOR_CONDENATORIAS_FAZENDA', 'CONFIGURADO_MANUALMENTE'], "Escolha a correção monetária {$label}.");
            $this->enum("opcoesCalculo.$key.encadeamentoJuros", ['SEM_JUROS', 'MANUAL_EM_VIGOR_PREVIDENCIARIO', 'MANUAL_EM_VIGOR_CONDENATORIAS_FAZENDA', 'FIXO_UM', 'FIXO_MEIO', 'MEIO_E_MANUAL_EM_VIGOR_PREVIDENCIARIO', 'CONFIGURADO_MANUALMENTE'], "Escolha os juros de mora {$label}.");
            $this->enum("opcoesCalculo.$key.opcaoInicioSelicEc113", ['DEZEMBRO_2021', 'CITACAO', 'NAO_APLICAR'], "Escolha o início da SELIC (EC 113) {$label}.");
            $this->enum("opcoesCalculo.$key.opcaoTerminoSelicEc113", ['SETEMBRO_2025', 'OUTUBRO_2025', 'DATA_ATUALIZACAO', 'NAO_APLICAR'], "Escolha o término da SELIC (EC 113) {$label}.");
        }
        $this->enum('opcoesCalculo.criterioDeducaoAlcada', ['VENCIDAS_MAIS_12_VINCENDAS', 'APENAS_VENCIDAS', 'VENCIDAS_MAIS_VINCENDAS_APURADAS_ATE_12'], 'Escolha o critério da alçada.');
        $due = $this->get('beneficiosDevidos');
        if (! is_array($due) || ! array_is_list($due) || $due === []) {
            $this->fail('beneficiosDevidos', 'Informe ao menos um benefício devido.');
        } else {
            $this->benefitList('beneficiosDevidos', $due, 'Benefício devido');
        }
        $paid = $this->get('beneficiosPagos');
        if (is_array($paid) && array_is_list($paid)) {
            $this->benefitList('beneficiosPagos', $paid, 'Benefício pago');
        }
        $this->enum('honorarios.baseIncidencia', ['NAO_APURAR', 'VALOR_DA_CONDENACAO', 'VALOR_DA_CAUSA', 'VALOR_ARBITRADO'], 'Escolha a base dos honorários.');
        $this->enum('multa.baseIncidencia', ['NAO_APURAR', 'VALOR_DA_CONDENACAO', 'VALOR_DA_CAUSA', 'VALOR_ARBITRADO'], 'Escolha a base da multa.');
    }

    /** @param list<mixed> $list */
    private function benefitList(string $key, array $list, string $label): void
    {
        foreach ($list as $i => $b) {
            $n = $i + 1;
            if (! is_array($b) || ! in_array($b['especie'] ?? null, RgpsCatalog::ESPECIES, true)) {
                $this->fail("$key.$i.especie", "{$label} {$n}: escolha a espécie.");
            }
            $dib = is_array($b) ? ($b['dib'] ?? null) : null;
            if (! is_string($dib) || ! preg_match(self::DATE, $dib)) {
                $this->fail("$key.$i.dib", "{$label} {$n}: informe a DIB.");
            }
            $dcb = is_array($b) ? ($b['dcb'] ?? null) : null;
            if ($dcb !== null && $dcb !== '' && (! is_string($dcb) || ! preg_match(self::DATE, $dcb) || (is_string($dib) && $dcb < $dib))) {
                $this->fail("$key.$i.dcb", "{$label} {$n}: a DCB é inválida ou anterior à DIB.");
            }
            $rmi = is_array($b) ? ($b['dadosRmi'] ?? null) : null;
            if (! is_array($rmi) || ! is_numeric($rmi['valor'] ?? null) || (float) $rmi['valor'] <= 0) {
                $this->fail("$key.$i.dadosRmi.valor", "{$label} {$n}: informe a RMI.");
            }
        }
    }
}
