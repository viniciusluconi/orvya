<?php

namespace App\Modules\AiAnalysis\Credits;

use App\Core\Validation\Schema;
use App\Core\Validation\Z;
use App\Modules\AiAnalysis\AiAnalysisSettings;

/** Validação dos créditos da análise com IA (escritório e Super Admin). */
final class Schemas
{
    public static function purchase(): Schema
    {
        return Z::object([
            'packId' => Z::string('Escolha um pacote.')->trim()->min(1, 'Escolha um pacote.')->max(40),
        ]);
    }

    public static function grant(): Schema
    {
        return Z::object([
            'credits' => Z::number('Informe os créditos.')->int('Use um número inteiro.')->min(1, 'Conceda ao menos 1 crédito.')->max(AiCreditsSettings::MAX_MONTHLY, 'Conceda até 100.000 créditos de uma vez.'),
            'months' => Z::number('Informe a validade.')->int('Use um número inteiro.')->min(1, 'A validade é de ao menos 1 mês.')->max(60, 'A validade é de até 60 meses.'),
            'note' => Z::string('Informe o motivo.')->trim()->min(3, 'Informe o motivo da concessão.')->max(300, 'Use até 300 caracteres no motivo.'),
        ]);
    }

    /** Super Admin › Integrações › IA dos escritórios › Créditos. */
    public static function settings(): Schema
    {
        $credits = static fn () => Z::number('Informe os créditos.')->int('Use um número inteiro.')->min(0, 'Os créditos não podem ser negativos.')->max(AiCreditsSettings::MAX_MONTHLY, 'Use até 100.000 créditos.');
        $costs = [];
        foreach (array_keys(AiAnalysisSettings::TASKS) as $kind) {
            $costs[$kind] = Z::object([
                'base' => Z::number('Informe os créditos da tarefa.')->int('Use um número inteiro.')->min(1, 'A tarefa usa ao menos 1 crédito.')->max(AiCreditsSettings::MAX_TASK_CREDITS, 'Use até 500 créditos por tarefa.')->optional(),
                'perStep' => Z::number('Informe os créditos por faixa.')->int('Use um número inteiro.')->min(0, 'Os créditos não podem ser negativos.')->max(100, 'Use até 100 créditos por faixa.')->optional(),
                'pageStep' => Z::number('Informe as páginas da faixa.')->int('Use um número inteiro.')->min(1, 'A faixa tem ao menos 1 página.')->max(100, 'A faixa tem até 100 páginas.')->optional(),
                'includedPages' => Z::number('Informe as páginas incluídas.')->int('Use um número inteiro.')->min(0, 'As páginas não podem ser negativas.')->max(AiAnalysisSettings::MAX_PAGES, 'Inclua até 600 páginas.')->optional(),
            ])->optional();
        }

        return Z::object([
            'costs' => Z::object($costs)->optional(),
            'plans' => Z::record(Z::string()->min(1)->max(60), $credits())->optional(),
            'offices' => Z::record(Z::string()->min(1)->max(60), $credits()->nullable())->optional(),
            'trialCredits' => $credits()->optional(),
            'packs' => Z::array(Z::object([
                'id' => Z::string('Informe o código do pacote.')->trim()->min(1, 'Informe o código do pacote.')->max(40, 'Use até 40 caracteres no código.')->regex('/^[A-Za-z0-9_-]+$/', 'Use só letras, números, hífen e sublinhado no código.'),
                'credits' => Z::number('Informe os créditos do pacote.')->int('Use um número inteiro.')->min(1, 'O pacote tem ao menos 1 crédito.')->max(AiCreditsSettings::MAX_MONTHLY, 'O pacote tem até 100.000 créditos.'),
                'price' => Z::number('Informe o preço do pacote.')->min(5, 'O preço mínimo de uma cobrança é R$ 5,00.')->max(100000, 'Use um preço de até R$ 100.000,00.'),
                'active' => Z::boolean()->optional(),
            ]))->max(AiCreditsSettings::MAX_PACKS, 'Cadastre até 6 pacotes.')->optional(),
            'packValidityMonths' => Z::number('Informe a validade.')->int('Use um número inteiro.')->min(1, 'A validade é de ao menos 1 mês.')->max(60, 'A validade é de até 60 meses.')->optional(),
            'packDueDays' => Z::number('Informe o prazo.')->int('Use um número inteiro.')->min(1, 'O prazo é de ao menos 1 dia.')->max(30, 'O prazo é de até 30 dias.')->optional(),
        ]);
    }
}
