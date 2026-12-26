<?php

namespace App\Modules\SupportMcp;

use App\Core\Shared\Money;
use App\Models\FinancialEntry;
use Illuminate\Support\Carbon;

/** Lançamentos do financeiro do escritório, só para quem tem acesso ao financeiro (as rotas do app conferem). */
class AtendeFinance
{
    private const PAGE = 15;

    public const DIRECTIONS = ['entrada' => 'IN', 'saida' => 'OUT'];

    public const SITUATIONS = ['pagos' => 'settled', 'a_vencer' => 'pending', 'vencidos' => 'overdue'];

    private const STATUS_LABEL = ['settled' => 'pago', 'pending' => 'a vencer', 'overdue' => 'vencido'];

    /** @return array<string, mixed> */
    public function entries(AtendeCall $call): array
    {
        $from = $call->date('de');
        $to = $call->date('ate');
        // Sem período nem busca, o mês corrente, como a tela.
        if ($from === null && $to === null && ! $call->has('busca')) {
            $month = Carbon::now('America/Sao_Paulo');
            [$from, $to] = [$month->copy()->startOfMonth()->format('Y-m-d'), $month->copy()->endOfMonth()->format('Y-m-d')];
        }
        $page = $call->get('financial/entries', [
            'q' => $call->text('busca'), 'from' => $from, 'to' => $to, 'limit' => self::PAGE,
            'direction' => $call->has('tipo') ? self::DIRECTIONS[$call->choice('tipo', array_keys(self::DIRECTIONS))] : null,
            'status' => $call->has('situacao') ? self::SITUATIONS[$call->choice('situacao', array_keys(self::SITUATIONS))] : null,
        ]);
        [$items, $hidden] = AtendeSecrecy::filter($call->person, FinancialEntry::class, AtendeSecrecy::entries(), $page['items']);
        $t = $page['totals'];

        return [
            'de' => $from, 'ate' => $to, 'lancamentos' => array_map(self::record(...), $items), 'total' => $page['total'],
            // Com itens escondidos ou de fora desta página, o total entregaria o valor deles.
            'totais_do_filtro' => $hidden === 0 && $page['total'] <= count($items) ? [
                'entradas' => Money::formatBRL($t['in']), 'saidas' => Money::formatBRL($t['out']), 'saldo' => Money::formatBRL($t['balance']),
                'entradas_a_receber' => Money::formatBRL($t['inPending']), 'saidas_a_pagar' => Money::formatBRL($t['outPending']),
            ] : null,
        ] + AtendeSecrecy::note($hidden);
    }

    /**
     * @param  array<string, mixed>  $e
     * @return array<string, mixed>
     */
    private static function record(array $e): array
    {
        return [
            'id' => $e['id'], 'tipo' => array_search($e['direction'], self::DIRECTIONS, true), 'descricao' => $e['description'], 'valor' => Money::formatBRL($e['value']), 'vencimento' => substr($e['dueDate'], 0, 10),
            'situacao' => self::STATUS_LABEL[$e['status']] ?? $e['status'], 'pago_em' => $e['settledAt'] ? substr($e['settledAt'], 0, 10) : null,
            'contato' => $e['counterpart']['name'] ?? null, 'categoria' => $e['category']['name'] ?? null, 'conta' => $e['account']['name'] ?? null,
        ];
    }

    public function manage(AtendeCall $call): AtendeStep
    {
        $action = $call->choice('acao', ['criar', 'corrigir', 'dar_baixa', 'excluir']);
        if ($action === 'criar') {
            return $this->createStep($call);
        }
        $e = $call->get('financial/entries/'.$call->id('lancamento_id', 'orvya_financeiro'));
        AtendeSecrecy::assertOpen($call->person, FinancialEntry::class, AtendeSecrecy::entries(), $e['id']);
        if ($e['isTransfer']) {
            throw new SupportToolDenied('Este lançamento é de uma transferência entre contas, que a pessoa altera no app, em Financeiro.');
        }

        return match ($action) {
            'corrigir' => $this->correctStep($call, $e),
            'dar_baixa' => $this->settle($call, $e),
            default => new AtendeStep(['acao' => 'excluir o lançamento', 'lancamento' => self::record($e), 'efeito' => 'Ele sai do financeiro e dos totais. Se faz parte de uma repetição, só este é excluído.'], static function () use ($call, $e): array {
                $call->send('DELETE', "financial/entries/{$e['id']}");

                return ['feito' => true];
            }, $e['updatedAt'] ?? null),
        };
    }

    private function createStep(AtendeCall $call): AtendeStep
    {
        $contact = AtendeLookup::contact($call, 'contato_id');
        $category = $this->category($call, $call->required('categoria', 'Pergunte a categoria do lançamento.'));
        $account = $this->account($call);
        $matter = $call->has('processo_id') ? AtendeMatters::visible($call) : null;
        $settled = $call->choice('pago', ['sim', 'nao'], 'nao') === 'sim';
        $due = $call->date('vencimento') ?? throw new SupportToolDenied('Informe o vencimento.');
        $body = [
            'direction' => self::DIRECTIONS[$call->choice('tipo', array_keys(self::DIRECTIONS))], 'kind' => 'STANDALONE', 'description' => $call->required('descricao', 'Informe a descrição.'), 'value' => $this->value($call), 'dueDate' => $due,
            'settled' => $settled, 'settledAt' => $settled ? ($call->date('data_do_pagamento') ?? $due) : null, 'counterpartId' => $contact['id'], 'categoryId' => $category['id'], 'accountId' => $account['id'], 'matterId' => $matter['id'] ?? null,
        ];

        return new AtendeStep(
            ['acao' => 'criar o lançamento', 'tipo' => $call->text('tipo'), 'descricao' => $body['description'], 'valor' => Money::formatBRL($body['value']), 'vencimento' => $due, 'pago_em' => $body['settledAt'], 'contato' => $contact['name'], 'categoria' => $category['name'], 'conta' => $account['name'], 'processo' => $matter ? AtendeMatters::label($matter) : null],
            static fn (): array => ['feito' => true, 'lancamento_id' => $call->send('POST', 'financial/entries', $body)['id'] ?? null],
        );
    }

    /** @param array<string, mixed> $e */
    private function correctStep(AtendeCall $call, array $e): AtendeStep
    {
        $before = self::record($e);
        $body = [];
        $changes = [];
        $change = static function (string $field, string $column, mixed $value, string $shown) use (&$body, &$changes, $before) {
            if ($shown !== $before[$field]) {
                $body[$column] = $value;
                $changes[$field] = ['de' => $before[$field] ?? 'em branco', 'para' => $shown];
            }
        };
        if ($call->has('descricao')) {
            $change('descricao', 'description', $call->text('descricao'), $call->text('descricao'));
        }
        if ($call->has('valor')) {
            $value = $this->value($call);
            $change('valor', 'value', $value, Money::formatBRL($value));
        }
        if ($due = $call->date('vencimento')) {
            $change('vencimento', 'dueDate', $due, $due);
        }
        if ($call->has('contato_id')) {
            $contact = AtendeLookup::contact($call, 'contato_id');
            $change('contato', 'counterpartId', $contact['id'], $contact['name']);
        }
        if ($call->has('categoria')) {
            $category = $this->category($call, $call->text('categoria'));
            $change('categoria', 'categoryId', $category['id'], $category['name']);
        }
        if ($call->has('conta')) {
            $account = $this->account($call);
            $change('conta', 'accountId', $account['id'], $account['name']);
        }
        if ($changes === []) {
            throw new SupportToolDenied('Informe ao menos um dado diferente do atual: descricao, valor, vencimento, contato_id, categoria ou conta.');
        }

        return new AtendeStep(['acao' => 'corrigir o lançamento', 'lancamento' => $before, 'mudancas' => $changes], static function () use ($call, $e, $body): array {
            $call->send('PUT', "financial/entries/{$e['id']}", $body);

            return ['feito' => true];
        }, $e['updatedAt'] ?? null);
    }

    /** @param array<string, mixed> $e */
    private function settle(AtendeCall $call, array $e): AtendeStep
    {
        if ($e['settled']) {
            throw new SupportToolDenied('Este lançamento já está pago.');
        }
        $date = $call->date('data_do_pagamento') ?? Carbon::now('America/Sao_Paulo')->format('Y-m-d');
        $account = $call->has('conta') ? $this->account($call) : ['id' => null, 'name' => $e['account']['name'] ?? null];

        return new AtendeStep(['acao' => 'dar baixa no lançamento', 'lancamento' => self::record($e), 'pago_em' => $date, 'conta' => $account['name'], 'efeito' => 'Só registra o pagamento no Orvya. Não movimenta dinheiro.'], static function () use ($call, $e, $date, $account): array {
            $call->send('POST', "financial/entries/{$e['id']}/settle", ['date' => $date, 'accountId' => $account['id']]);

            return ['feito' => true];
        }, $e['updatedAt'] ?? null);
    }

    private function value(AtendeCall $call): string
    {
        $value = Money::parseBRL($call->required('valor', 'Informe o valor.'));
        if (Money::toCents($value) <= 0) {
            throw new SupportToolDenied('Informe um valor maior que zero, como 1500,00.');
        }

        return $value;
    }

    /** @return array<string, mixed> */
    private function category(AtendeCall $call, string $name): array
    {
        $all = [];
        foreach ($call->get('financial/categories')['items'] as $root) {
            array_push($all, $root, ...$root['children']);
        }
        $usable = array_values(array_filter($all, static fn (array $c) => $c['status'] === 'ACTIVE' && ($c['allowsEntries'] ?? true)));

        return AtendeLookup::one($usable, $name, 'categoria');
    }

    /** @return array<string, mixed> */
    private function account(AtendeCall $call): array
    {
        $accounts = array_values(array_filter($call->get('financial/accounts'), static fn (array $a) => $a['isActive']));
        if ($call->has('conta')) {
            return AtendeLookup::one($accounts, $call->text('conta'), 'conta');
        }

        return $accounts[0] ?? throw new SupportToolDenied('O escritório não tem conta financeira ativa. A pessoa cadastra uma no app, em Financeiro.');
    }
}
