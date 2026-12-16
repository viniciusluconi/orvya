<?php

namespace App\Modules\Asaas;

use App\Core\Context\Ctx;
use App\Core\Errors\Errors;
use App\Core\Support\Js;
use App\Models\AuditLog;
use App\Models\Contact;
use App\Models\FinancialAccount;
use App\Models\FinancialEntry;
use App\Modules\Charges\ChargeProviderRegistry;
use Collator;
use Illuminate\Support\Facades\Log;
use Throwable;

/**
 * Leitura da tela de Cobranças: situação agrupada, listagem paginada com busca/ordenação, exportação em CSV e as
 * cobranças de um contato em todas as contas credenciadas. Toda a montagem das linhas passa pelo
 * TenantChargeProviderData (pagamentos, clientes e notas) e pelo TenantChargeViews.
 */
class TenantChargeListing
{
    public function __construct(
        private TenantChargeAccount $accounts,
        private TenantChargeProviderData $data,
        private TenantChargeViews $views,
    ) {}

    /** @return array<string, mixed> */
    public function summary(array $q): array
    {
        [$account, $gw] = $this->accounts->credentialed($q['accountId']);
        $billingType = $q['billingType'] ?? null;
        $all = array_filter($this->data->payments($account, $gw, $q), static fn ($p) => ! Js::truthy($billingType) || ($p['billingType'] ?? null) === $billingType);
        $groups = [];
        $customers = [];
        foreach (Schemas::CHARGE_GROUPS as $g) {
            $groups[$g] = ['value' => 0, 'netValue' => 0, 'count' => 0];
            $customers[$g] = [];
        }
        foreach ($all as $p) {
            $g = TenantChargeFormat::GROUP_OF[$p['status'] ?? ''] ?? null;
            if ($g === null) {
                continue;
            }
            $groups[$g]['value'] += Js::number($p['value'] ?? 0);
            $groups[$g]['netValue'] += Js::number($p['netValue'] ?? $p['value'] ?? 0);
            $groups[$g]['count']++;
            $customers[$g][(string) ($p['customer'] ?? '')] = true;
        }
        $total = array_sum(array_column($groups, 'value'));
        $out = [];
        foreach (Schemas::CHARGE_GROUPS as $g) {
            $out[$g] = ['value' => TenantChargeFormat::fix2($groups[$g]['value']), 'netValue' => TenantChargeFormat::fix2($groups[$g]['netValue']), 'count' => $groups[$g]['count'], 'customers' => count($customers[$g]), 'share' => $total > 0 ? TenantChargeFormat::num($groups[$g]['value'] / $total) : 0];
        }

        return [
            'accountId' => $account->id,
            'provider' => ChargeProviderRegistry::providerOf($account),
            'environment' => $account->chargeEnvironment,
            'capabilities' => TenantChargeFormat::publicCapabilities($gw),
            'total' => TenantChargeFormat::fix2($total),
            'groups' => $out,
        ];
    }

    /** @return array{rows: list<array<string, mixed>>, existing: int} */
    private function rows(array $q): array
    {
        [$account, $gw] = $this->accounts->credentialed($q['accountId']);
        $all = $this->data->payments($account, $gw, $q);
        $cus = $this->data->customers($account, $gw, array_values(array_unique(array_map(static fn ($p) => $p['customer'] ?? '', $all))));
        $inv = $this->data->invoices($account, $gw, Js::truthy($q['fresh'] ?? null));
        $term = Js::truthy($q['q'] ?? null) ? TenantChargeFormat::norm($q['q']) : null;
        $views = array_map(fn ($p) => $this->views->view($p, $cus, $inv), $all);
        if (($q['mine'] ?? false) === true) {
            // Só as cobranças que esta pessoa emitiu pelo Orvya: a partir de um lançamento dela ou avulsas (a emissão avulsa
            // fica só na auditoria, com o id da cobrança no provedor).
            $mine = FinancialEntry::query()->where('createdById', Ctx::userId())->whereNotNull('chargeExternalId')->pluck('chargeExternalId')
                ->merge(AuditLog::query()->where('action', 'financial.charge.create')->where('actorId', Ctx::userId())->whereNotNull('entityId')->pluck('entityId'))
                ->flip();
            $views = array_values(array_filter($views, static fn ($v) => isset($mine[$v['id']])));
        }
        $grouped = $gw->provider === 'EFI' ? $this->views->groupCarnets($views) : $views;
        // Linhas existentes no período (na Efí, o carnê conta como uma).
        $existing = count($grouped);
        $billingType = $q['billingType'] ?? null;
        $status = $q['status'] ?? null;
        $rows = array_values(array_filter($grouped, static function ($r) use ($billingType, $status, $term) {
            if (Js::truthy($billingType) && $r['billingType'] !== $billingType) {
                return false;
            }
            if (Js::truthy($status) && ($status === 'OTHER' ? Js::truthy($r['group']) : $r['group'] !== $status)) {
                return false;
            }
            if ($term === null) {
                return true;
            }
            foreach ([$r['customerName'], $r['customerEmail'], $r['description']] as $v) {
                if (Js::truthy($v) && str_contains(TenantChargeFormat::norm((string) $v), $term)) {
                    return true;
                }
            }

            return false;
        }));
        $dir = ($q['dir'] ?? 'desc') === 'asc' ? 1 : -1;
        $key = match ($q['sort'] ?? 'dueDate') {
            'name' => static fn ($r) => TenantChargeFormat::norm((string) $r['customerName']),
            'value' => static fn ($r) => Js::number($r['value']),
            'description' => static fn ($r) => TenantChargeFormat::norm((string) ($r['description'] ?? '')),
            'billingType' => static fn ($r) => (string) $r['billingTypeLabel'],
            'created' => static fn ($r) => (string) ($r['dateCreated'] ?? ''),
            default => static fn ($r) => (string) $r['dueDate'],
        };
        $collator = new Collator('en');
        usort($rows, static function ($a, $b) use ($key, $dir, $collator) {
            $x = $key($a);
            $y = $key($b);
            $c = is_string($x) ? strcmp($x, (string) $y) : $x <=> $y;

            return ($c !== 0 ? $c : (int) $collator->compare((string) $a['id'], (string) $b['id'])) * $dir;
        });

        return ['rows' => $rows, 'existing' => $existing];
    }

    /** @return array<string, mixed> */
    public function list(array $q): array
    {
        ['rows' => $rows, 'existing' => $existing] = $this->rows($q);
        $start = ($q['page'] - 1) * $q['pageSize'];

        return [
            'items' => array_slice($rows, $start, $q['pageSize']),
            'total' => count($rows),
            'totalValue' => TenantChargeFormat::fix2(array_sum(array_map(static fn ($r) => Js::number($r['value']), $rows))),
            'existing' => $existing,
            'page' => $q['page'],
            'pageSize' => $q['pageSize'],
        ];
    }

    public function exportCsv(array $q): string
    {
        $rows = $this->rows($q)['rows'];
        $esc = static function (mixed $v): string {
            $s = $v === null ? '' : (string) $v;
            // Evita fórmulas ao abrir no Excel (CSV injection).
            $safe = preg_match('/^[=+\-@\t\r]/', $s) ? "'$s" : $s;

            return preg_match('/[";\n\r]/', $safe) ? '"'.str_replace('"', '""', $safe).'"' : $safe;
        };
        $br = static fn (?string $iso) => Js::truthy($iso) ? substr($iso, 8, 2).'/'.substr($iso, 5, 2).'/'.substr($iso, 0, 4) : '';
        $num = static fn (?string $v) => $v === null ? '' : str_replace('.', ',', $v);
        $header = ['Cliente', 'E-mail', 'Valor', 'Valor líquido', 'Descrição', 'Forma de pagamento', 'Vencimento', 'Pagamento', 'Situação', 'Parcela', 'Nota fiscal', 'Link da fatura', 'Identificador no provedor'];
        $lines = [implode(';', $header)];
        foreach ($rows as $r) {
            $lines[] = implode(';', array_map($esc, [
                $r['customerName'], $r['customerEmail'], $num($r['value']), $num($r['netValue']), $r['description'], $r['billingTypeLabel'], $br($r['dueDate']), $br($r['paymentDate']), $r['statusLabel'],
                $r['installmentNumber'] ?? '', $r['invoice'] ? ($r['invoice']['number'] ?? $r['invoice']['status']) : '', $r['invoiceUrl'], $r['id'],
            ]));
        }

        return "\u{FEFF}".implode("\r\n", $lines);
    }

    /**
     * Cobranças do contato em todas as contas credenciadas (aba Cobranças do cadastro), da emissão mais recente para a
     * mais antiga. Uma conta com falha no provedor não derruba as demais: ela volta com `error`.
     *
     * @return array{items: list<array<string, mixed>>, accounts: list<array<string, mixed>>}
     */
    public function byContact(string $contactId): array
    {
        if (! Contact::query()->where('id', $contactId)->whereNull('deletedAt')->exists()) {
            throw Errors::notFound('Contato não encontrado.');
        }
        $items = [];
        $accounts = [];
        foreach (FinancialAccount::query()->where('chargeEnabled', true)->orderBy('name')->get() as $account) {
            $info = ['id' => $account->id, 'name' => $account->name, 'provider' => ChargeProviderRegistry::providerOf($account)];
            try {
                foreach ($this->rows(['accountId' => $account->id, 'sort' => 'created', 'dir' => 'desc'])['rows'] as $r) {
                    if (($r['contactId'] ?? null) === $contactId) {
                        $items[] = $r + ['accountId' => $account->id, 'accountName' => $account->name];
                    }
                }
            } catch (Throwable $e) {
                Log::warning("[TenantCharges] Cobranças do contato $contactId não consultadas na conta {$account->id}: {$e->getMessage()}");
                $info['error'] = 'Não foi possível consultar as cobranças desta conta agora.';
            }
            $accounts[] = $info;
        }
        usort($items, static fn ($a, $b) => strcmp((string) ($b['dateCreated'] ?? ''), (string) ($a['dateCreated'] ?? '')));

        return ['items' => $items, 'accounts' => $accounts];
    }
}
