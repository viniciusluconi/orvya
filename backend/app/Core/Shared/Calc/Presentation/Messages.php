<?php

namespace App\Core\Shared\Calc\Presentation;

use App\Core\Shared\Calc\Engine\CalcError;
use App\Core\Shared\Calc\Engine\Interest;
use App\Core\Shared\Calc\Engine\LocalDate;

/** Rótulos e mensagens do cálculo (presentation/messages.ts). */
final class Messages
{
    /** Rótulos dos índices (seletor, cabeçalho da planilha e mensagens). */
    public const INDEX_LABELS = [
        'IPCA' => 'IPCA (IBGE)',
        'IPCA_15' => 'IPCA-15 (IBGE)',
        'IPCA_E' => 'IPCA-E (IBGE)',
        'INPC' => 'INPC (IBGE)',
        'IGP_M' => 'IGP-M (FGV)',
        'IGP_DI' => 'IGP-DI (FGV)',
        'IPA_DI' => 'IPA-DI (FGV)',
        'IPC_DI' => 'IPC-DI / IPC-Brasil (FGV)',
        'IPC_FIPE' => 'IPC-FIPE (FIPE)',
        'IPC_IBGE' => 'IPC-IBGE (extinto)',
        'CDI_MENSAL' => 'CDI mensal (% a.m.)',
        'CDI_DIARIO' => 'CDI diário (% a.d.)',
        'NONE' => 'Sem correção',
    ];

    /** Rótulos das origens de taxa usadas em RATE_NOT_AVAILABLE. */
    public const RATE_LABELS = [
        'TAXA_LEGAL' => 'Taxa Legal',
        'SELIC_DIARIA' => 'SELIC diária',
        'SELIC_META' => 'meta SELIC',
        'POUPANCA' => 'juros da poupança',
        'JUROS_6_12' => 'juros de 6% e 12% a.a.',
    ];

    /** Rótulo de cada modalidade no formulário. */
    public const INTEREST_FORM_LABELS = [
        'COUNTING' => 'Juros de contagem',
        'LEGAL_RATE_TEMA1368' => 'Taxa Legal (Lei 14.905/2024: SELIC − IPCA), aplicada também a períodos anteriores (STJ, Tema 1368)',
        'LEGAL_RATE_12_6' => 'Taxa Legal a partir de 30/08/2024; 12% a.a. de 12/02/2003 a 29/08/2024; 6% a.a. antes',
        'SAVINGS' => 'Juros da poupança (sem TR), capitalização mensal',
        'SELIC_DAILY' => 'SELIC diária, capitalização composta',
    ];

    private const PERIOD = ['MONTH' => ['mês', 'm'], 'YEAR' => ['ano', 'a'], 'DAY' => ['dia', 'd']];

    /** Rótulos dos campos citados em details.field (validação). */
    public const FIELD_LABELS = [
        'description' => 'Descrição do cálculo',
        'index' => 'Índice de correção',
        'deflate' => 'Deflacionar',
        'interest.kind' => 'Tipo de juros',
        'interest.ratePct' => 'Taxa de juros (%)',
        'interest.period' => 'Período da taxa',
        'interest.compound' => 'Capitalização',
        'interest.proRata' => 'Pró-rata',
        'interest.cutover12Date' => 'Início dos juros de 12% a.a.',
        'interest.legalRateStartDate' => 'Início da Taxa Legal',
        'penalty.percent' => 'Multa (%)',
        'penalty.onInterest' => 'Multa sobre os juros',
        'penalty.onFutureInstallments' => 'Multa sobre parcelas a vencer',
        'attorneyFee.type' => 'Tipo de honorários',
        'attorneyFee.value' => 'Honorários',
        'attorneyFee.onPenalty' => 'Honorários sobre a multa',
        'article523' => 'Art. 523, §1º, do CPC',
        'freeField' => 'Campo livre',
        'freeField.description' => 'Campo livre – descrição',
        'freeField.value' => 'Campo livre – valor',
        'items' => 'Parcelas',
        'items.value' => 'Valor',
        'items.description' => 'Descrição',
        'items.kind' => 'Tipo',
    ];

    /** Mensagens de estado da interface. */
    public const UI_TEXT = [
        'errorsTitle' => 'O cálculo não pode ser executado. Corrija os itens abaixo:',
        'warningsTitle' => 'Atenção',
        'stale' => 'Os índices foram revisados depois do último cálculo. Recalcule para atualizar os valores.',
        'recalculate' => 'Recalcular',
        'calculating' => 'Calculando…',
        'networkError' => 'Não foi possível calcular agora. Tente novamente.',
        'leaveTitle' => 'Sair sem salvar?',
        'leaveText' => 'As alterações feitas nesta tela não foram salvas.',
        'keepEditing' => 'Continuar editando',
        'leaveConfirm' => 'Sair sem salvar',
        'cancel' => 'Cancelar',
        'clearTitle' => 'Limpar todos os campos do formulário?',
        'clearConfirm' => 'Limpar',
        'futureNote' => '(*) Parcela com vencimento posterior à data de atualização: sem correção e sem juros.',
        'currencyHelp' => 'Informe o valor na moeda vigente na data da parcela, sem converter nem cortar zeros; a conversão para a moeda da data de atualização é automática.',
        'indexHelp' => 'Sem índice convencionado ou fixado na decisão, o art. 389, parágrafo único, do Código Civil prevê o IPCA (IBGE). A Taxa Legal (CC, art. 406) desconta da SELIC a variação do IPCA-15 (Res. CMN 5.171/2024).',
    ];

    /** Rótulos fixos de formulário, grade, planilha e impressão (`indexOption`, `rowCounter` e `printFooter` são métodos). */
    public const FORM_TEXT = [
        'pageTitle' => 'Cálculo de débitos judiciais',
        'sections' => ['data' => 'Dados do cálculo', 'interest' => 'Juros moratórios', 'adjustments' => 'Multa, honorários e art. 523 do CPC', 'items' => 'Parcelas'],
        'description' => 'Descrição',
        'matter' => 'Processo',
        'person' => 'Pessoa',
        'updateDate' => 'Data da correção',
        'index' => 'Índice',
        'indexGroups' => ['prices' => 'Índices de preços', 'market' => 'Mercado financeiro', 'none' => 'Sem correção'],
        'deflate' => 'Deflacionar',
        'deflateHelp' => 'Aplicar fator menor que 1 quando a inflação acumulada for negativa.',
        'interestFamily' => ['counting' => 'Juros de contagem', 'special' => 'Juros especiais'],
        'rate' => 'Taxa (%)',
        'ratePeriods' => ['MONTH' => 'Mensal', 'YEAR' => 'Anual', 'DAY' => 'Diário'],
        'proRata' => 'Pró-rata',
        'capitalization' => ['simple' => 'Capitalização simples', 'compound' => 'Capitalização composta'],
        'penalty' => 'Multa (%)',
        'penaltyOnInterest' => 'Incidir sobre os juros',
        'penaltyOnFuture' => 'Incidir sobre parcelas a vencer',
        'fees' => 'Honorários',
        'feeTypes' => ['PERCENT' => 'Percentual (%)', 'FIXED' => 'Valor fixo (R$)'],
        'feesOnPenalty' => 'Incidir sobre a multa',
        'art523' => 'Art. 523, §1º, do CPC',
        'art523Options' => ['FINE_AND_FEES' => 'Multa 10% + honorários 10%', 'FINE' => 'Somente multa 10%', 'NONE' => 'Não aplicar'],
        'art523Help' => 'Sobre parcelas + honorários; não incide sobre custas.',
        'generator' => [
            'title' => 'Gerar parcelas',
            'count' => 'Quantidade',
            'start' => 'Data inicial',
            'periods' => ['MONTHLY' => 'Mensal', 'WEEKLY' => 'Semanal', 'DAILY' => 'Diário', 'YEARLY' => 'Anual'],
            'button' => 'Gerar',
        ],
        'gridColumns' => ['Nº', 'Data', 'Valor (1)', 'Juros a partir de (2)', 'Descrição', 'Tipo (3)', 'Ações'],
        'itemKinds' => ['DEBIT' => 'Débito / pagamento', 'COST' => 'Custa / despesa'],
        'addRow' => 'Adicionar parcela',
        'gridNotes' => [
            '(1) Valor negativo = pagamento ou abatimento: recebe correção e juros, mas não multa.',
            '(2) Preencha somente se os juros começarem em data diferente da data da parcela.',
            '(3) Custas e despesas recebem só correção monetária e aparecem no resumo.',
        ],
        'rowActions' => ['up' => 'Mover para cima', 'down' => 'Mover para baixo', 'duplicate' => 'Duplicar parcela', 'remove' => 'Remover parcela'],
        'formActions' => ['clear' => 'Limpar formulário', 'save' => 'Salvar', 'calculate' => 'Calcular'],
        'sheetActions' => [
            'back' => 'Voltar e editar',
            'save' => 'Salvar',
            'duplicate' => 'Duplicar',
            'print' => 'Imprimir',
            'pdf' => 'Exportar PDF',
            'saveToDocuments' => 'Salvar em Documentos',
            'table' => 'Tabela',
            'vertical' => 'Vertical',
        ],
    ];

    /** Lista, vínculos, toasts e documento salvo no Orvya. */
    public const LIST_TEXT = [
        'title' => 'Cálculos',
        'newButton' => 'Cálculo',
        'searchPlaceholder' => 'Buscar pela descrição',
        'statusFilter' => 'Situação',
        'statuses' => ['DRAFT' => 'Rascunho', 'COMPUTED' => 'Calculado', 'STALE' => 'Desatualizado'],
        'statusAll' => 'Todas',
        'chips' => ['matter' => 'Processo', 'person' => 'Pessoa', 'status' => 'Situação'],
        'columns' => ['Descrição', 'Processo ou pessoa', 'Atualizado até', 'Total', 'Situação', 'Criado por', 'Alterado em'],
        'noDescription' => 'Cálculo sem descrição',
        'countLabel' => 'cálculos',
        'emptyTitle' => 'Nenhum cálculo salvo',
        'emptyText' => 'Atualize débitos judiciais com correção monetária, juros, multa e honorários.',
        'rowActions' => ['duplicate' => 'Duplicar', 'delete' => 'Excluir'],
        'deleteTitle' => 'Excluir este cálculo?',
        'deleteText' => 'O cálculo e todos os resultados salvos serão apagados.',
        'deleteConfirm' => 'Excluir',
        'matterLabel' => 'Processo (opcional)',
        'personLabel' => 'Pessoa (opcional)',
        'saveFirst' => 'Salve o cálculo antes.',
        'toasts' => ['saved' => 'Cálculo salvo.', 'duplicated' => 'Cálculo duplicado.', 'deleted' => 'Cálculo excluído.', 'savedToDocuments' => 'PDF salvo em Documentos.'],
        'pdfFileName' => 'Calculo de debitos',
        'documentTitle' => 'Cálculo de débitos judiciais',
        'copySuffix' => ' (cópia)',
    ];

    public static function seriesLabel(string $code): string
    {
        return in_array($code, ['TAXA_LEGAL', 'SELIC_DIARIA', 'SELIC_META'], true) ? self::RATE_LABELS[$code] : self::INDEX_LABELS[$code];
    }

    /** Nota da parcela anterior ao Real; `$symbol` é a moeda dos valores corrigidos. */
    public static function oldCurrencyNote(string $symbol): string
    {
        return 'Valores originais anteriores a 01/07/1994 estão na moeda da época e não são somados; os corrigidos '
            .($symbol === 'R$' ? 'já estão convertidos para real.' : "estão em $symbol, sem conversão para real.");
    }

    /** Séries exibidas por dia (as demais, por mês). */
    public static function isDailySeries(string $code): bool
    {
        return $code === 'CDI_DIARIO' || $code === 'SELIC_DIARIA' || $code === 'SELIC_META';
    }

    /** Linha "Juros de mora" do cabeçalho da planilha. @param array<string, mixed> $rule */
    public static function interestHeader(array $rule): string
    {
        switch ($rule['kind']) {
            case 'COUNTING':
                $regime = $rule['compound'] ? 'compostos' : 'simples';
                $proRata = $rule['proRata'] && $rule['period'] !== 'DAY' ? ', pró-rata' : '';

                return 'Juros de mora: '.$regime.' de '.Format::formatPct($rule['ratePct']).'% ao '.self::PERIOD[$rule['period']][0].$proRata;
            case 'LEGAL_RATE_TEMA1368':
                return 'Juros de mora: Taxa Legal (Lei 14.905/2024) com retroação do Tema 1368/STJ';
            case 'LEGAL_RATE_12_6':
                $c12 = $rule['cutover12Date'] ?? Interest::DEFAULT_CUTOVER_12;
                $tl0 = $rule['legalRateStartDate'] ?? Interest::DEFAULT_LEGAL_RATE_START;
                $twelve = '12% a.a. de '.Format::formatDate($c12).' a '.Format::formatDate(LocalDate::plusDays($tl0, -1));

                return 'Juros de mora: Taxa Legal desde '.Format::formatDate($tl0).'; '.$twelve.'; 6% a.a. antes';
            case 'SAVINGS':
                return 'Juros de mora: juros da poupança (sem TR), uma taxa mensal a cada virada de mês (início nos dias 29 a 31 conta do dia 1º do mês seguinte)';
            case 'SELIC_DAILY':
                return 'Juros de mora: SELIC diária';
            default: // NONE
                return 'Sem juros de mora';
        }
    }

    /** Título da coluna de juros; null = coluna omitida. @param array<string, mixed> $rule */
    public static function interestColumn(array $rule): ?string
    {
        return match ($rule['kind']) {
            'COUNTING' => 'Juros ('.Format::formatPct($rule['ratePct']).'% a.'.self::PERIOD[$rule['period']][1].'.)',
            'LEGAL_RATE_TEMA1368', 'LEGAL_RATE_12_6' => 'Juros (Taxa Legal)',
            'SAVINGS' => 'Juros (poupança)',
            'SELIC_DAILY' => 'Juros (SELIC)',
            default => null,
        };
    }

    /** `String(v)` do original para os valores que aparecem nos detalhes (texto, inteiro ou ausente). */
    private static function str(mixed $v): string
    {
        return $v === null ? 'undefined' : (is_bool($v) ? ($v ? 'true' : 'false') : (string) $v);
    }

    private static function n(mixed $v): string
    {
        return preg_replace('/\./', ',', self::str($v), 1);
    }

    private static function d(mixed $v): string
    {
        return Format::formatDate(self::str($v));
    }

    /** Texto exato de cada erro. */
    public static function errorMessage(CalcError $e): string
    {
        $x = $e->details;
        $hasSeq = array_key_exists('seq', $x);
        $seqText = self::str($x['seq'] ?? null);
        $seq = $hasSeq ? "Parcela $seqText: " : '';
        $fieldKey = self::str($x['field'] ?? null);
        $field = self::FIELD_LABELS[$fieldKey] ?? $fieldKey;
        $where = $hasSeq ? "Parcela $seqText – $field" : $field; // erros de campo
        $index = $x['index'] ?? null;
        $indexLabel = $index ? self::INDEX_LABELS[$index] : '';
        $cover = static fn (mixed $v): string => $index && self::isDailySeries($index) ? self::d($v) : Format::formatMonth(self::str($v));
        switch ($e->errorCode) {
            case 'INVALID_UPDATE_DATE':
                return 'Informe uma data de atualização válida (DD/MM/AAAA).';
            case 'INVALID_ITEM_DATE':
                return "Parcela $seqText: data inválida (".self::str($x['value'] ?? null).').';
            case 'INVALID_INTEREST_FROM':
                return "Parcela $seqText: data de início dos juros inválida (".self::str($x['value'] ?? null).').';
            case 'INVALID_NUMBER':
                return "$where: valor numérico inválido.";
            case 'OUT_OF_RANGE':
                return array_key_exists('max', $x)
                    ? "$where: informe um valor entre ".self::n($x['min'] ?? null).' e '.self::n($x['max']).'.'
                    : "$where: informe um valor maior ou igual a ".self::n($x['min'] ?? null).'.';
            case 'INVALID_FIELD':
                return array_key_exists('max', $x) ? "$where: use no máximo {$x['max']} caracteres." : "$where: valor inválido.";
            case 'TOO_MANY_ITEMS':
                return 'O cálculo aceita no máximo 480 parcelas.';
            case 'NO_ITEMS':
                return 'Informe ao menos uma parcela com data.';
            case 'INDEX_NOT_AVAILABLE':
                return "O índice $indexLabel está publicado até ".$cover($x['coveredThrough'] ?? null).'. Use data de atualização até '.self::d($x['maxUpdateDate'] ?? null).'.';
            case 'ITEM_BEFORE_INDEX_START':
                return $index === 'NONE'
                    ? $seq.'a opção "Sem correção" aceita somente parcelas a partir de '.self::d($x['firstDate'] ?? null).'.'
                    : $seq."o índice $indexLabel só está disponível a partir de ".$cover($x['firstDate'] ?? null).'.';
            case 'INDEX_GAP':
                $month = Format::formatMonth(LocalDate::compToYm((int) ($x['competence'] ?? 0)));

                return "A série $indexLabel está incompleta em $month. Avise o administrador.";
            case 'RATE_NOT_AVAILABLE':
                $rate = self::RATE_LABELS[$x['series'] ?? ''] ?? 'undefined';
                if (array_key_exists('firstDate', $x)) {
                    return $seq."a taxa de juros ($rate) só está disponível a partir de ".self::d($x['firstDate']).'.';
                }
                $text = "taxa de juros ($rate) indisponível em ".self::d($x['date'] ?? null).'.'
                    .(array_key_exists('maxUpdateDate', $x) ? ' Use data de atualização até '.self::d($x['maxUpdateDate']).'.' : '');

                return $seq !== '' ? $seq.$text : 'T'.substr($text, 1);
            default:
                return $e->errorCode;
        }
    }

    /** Texto exato de cada aviso. @param array{code: string, seq?: int} $w */
    public static function warningMessage(array $w): string
    {
        $seq = self::str($w['seq'] ?? null);

        return match ($w['code']) {
            'ROW_WITHOUT_DATE_IGNORED' => "Parcela $seq tem valor, mas não tem data, e foi ignorada.",
            'INTEREST_FROM_AFTER_UPDATE' => "Parcela $seq: os juros começam na data de atualização ou depois dela e ficaram zerados.",
            'FUTURE_ITEMS' => 'Há parcelas com vencimento posterior à data de atualização (marcadas com *).',
            'SELIC_WITH_CORRECTION' => 'A SELIC já inclui atualização monetária; verifique se a correção pelo índice deve ser mantida.',
        };
    }

    /**
     * Avisos para quem confere o resultado, com as parcelas do mesmo aviso juntas. FUTURE_ITEMS fica de fora: a planilha já o
     * explica em `futureNote`.
     *
     * @param  list<array{code: string, seq?: int}>  $warnings
     * @return list<string>
     */
    public static function warningNotes(array $warnings): array
    {
        $byCode = [];
        foreach ($warnings as $w) {
            if ($w['code'] !== 'FUTURE_ITEMS') {
                $byCode[$w['code']][] = $w;
            }
        }
        $notes = [];
        foreach ($byCode as $code => $group) {
            $items = 'Parcelas '.self::seqList(array_map(static fn (array $w): int => $w['seq'] ?? 0, $group));
            $notes[] = count($group) === 1 ? self::warningMessage($group[0]) : match ($code) {
                'ROW_WITHOUT_DATE_IGNORED' => "$items têm valor, mas não têm data, e foram ignoradas.",
                default => "$items: os juros começam na data de atualização ou depois dela e ficaram zerados.",
            };
        }

        return $notes;
    }

    /** Posições das parcelas, com três ou mais seguidas em intervalo: "1 a 4 e 8". @param list<int> $seqs */
    private static function seqList(array $seqs): string
    {
        $parts = [];
        for ($i = 0; $i < count($seqs); $i++) {
            $end = $i;
            while (($seqs[$end + 1] ?? null) === $seqs[$end] + 1) {
                $end++;
            }
            if ($end - $i >= 2) {
                $parts[] = "{$seqs[$i]} a {$seqs[$end]}";
                $i = $end;
            } else {
                $parts[] = (string) $seqs[$i];
            }
        }
        $last = array_pop($parts);

        return $parts === [] ? $last : implode(', ', $parts).' e '.$last;
    }
}
