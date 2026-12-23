<?php

namespace App\Modules\Asaas;

use App\Core\Context\Ctx;
use App\Core\Errors\Errors;
use App\Core\Support\Js;
use App\Models\AuditLog;
use App\Models\Contact;
use App\Models\FinancialAccount;
use App\Models\FinancialEntry;
use App\Modules\Charges\ChargeGatewayUtils;
use App\Modules\Charges\ChargeProviderRegistry;
use App\Modules\Charges\ProviderChargeMirrorService;
use Collator;
use Illuminate\Support\Carbon;
use Illuminate\Support\Facades\Log;
use Throwable;

/**
 * Leitura da tela de Cobranças: situação agrupada, listagem paginada com busca/ordenação, exportação em CSV e as
 * cobranças de um contato em todas as contas credenciadas. Toda a montagem das linhas passa pelo
 * TenantChargeProviderData (pagamentos, clientes e notas) e pelo TenantChargeViews.
 */
class TenantChargeListing
{
    /** Situação da nota fiscal na planilha: os rótulos da tela (CHARGE_INVOICE_STATUS_LABEL em packages/shared). */
    private const INVOICE_STATUS_LABEL = [
        'SCHEDULED' => 'Agendada', 'SYNCHRONIZED' => 'Enviada à prefeitura', 'AUTHORIZED' => 'Emitida', 'PROCESSING_CANCELLATION' => 'Cancelamento em processamento',
        'CANCELED' => 'Cancelada', 'CANCELLATION_DENIED' => 'Cancelamento negado', 'ERROR' => 'Erro na emissão',
    ];

    public function __construct(
        private TenantChargeAccount $accounts,
        private TenantChargeProviderData $data,
        private TenantChargeViews $views,
        private ProviderChargeMirrorService $mirror,
    ) {}

    /**
     * Situação do espelho das cobranças (Efí): desde quando ele cobre, se a leitura saiu sem sincronizar e se o período
     * passa do limite da busca. Null quando a consulta vai direto ao provedor.
     *
     * @return array{syncedAt: ?string, from: ?string, problem: ?string, message: ?string, limited: bool}|null
     */
    private function mirrorState(FinancialAccount $account, object $gw, array $q): ?array
    {
        return $this->mirror->supports($account) && ChargeGatewayUtils::hasMirror($gw) ? $this->mirror->refresh($account, $q) : null;
    }

    /** @return array<string, mixed> */
    public function summary(array $q): array
    {
        [$account, $gw] = $this->accounts->credentialed($q['accountId']);
        $billingType = $q['billingType'] ?? null;
        $mirror = $this->mirrorState($account, $gw, $q);
        $all = array_filter($this->data->payments($account, $gw, ['refreshed' => true] + $q), static fn ($p) => ! Js::truthy($billingType) || ($p['billingType'] ?? null) === $billingType);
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
            'mirror' => $mirror,
        ];
    }

    /**
     * Aba "Meus" das visões: as cobranças que esta pessoa emitiu pelo Orvya. Cada emissão leva a referência do Orvya
     * (`entry:`, `bill:` ou `charge:`) para todas as parcelas, então o filtro é pela referência: o parcelamento entra
     * inteiro, com o carnê completo. Conta quem emitiu (a auditoria da emissão, inclusive a partir do lançamento de
     * outra pessoa) e quem criou o lançamento cobrado.
     *
     * @param  list<array<string, mixed>>  $payments
     * @return list<array<string, mixed>>
     */
    private function onlyMine(array $payments): array
    {
        $userId = Ctx::userId();
        $refs = [];
        $ids = [];
        foreach (AuditLog::query()->where('action', 'financial.charge.create')->where('actorId', $userId)->get(['entity', 'entityId', 'after']) as $log) {
            $after = is_array($log->after) ? $log->after : [];
            $ref = match ($log->entity) {
                'FinancialEntry' => 'entry:'.$log->entityId,
                'Bill' => 'bill:'.$log->entityId,
                default => $after['externalReference'] ?? null,
            };
            if ($ref) {
                $refs[$ref] = true;
            }
            foreach ([$after['chargeExternalId'] ?? null, $log->entity === 'Charge' ? $log->entityId : null] as $id) {
                if ($id) {
                    $ids[(string) $id] = true;
                }
            }
        }
        foreach (FinancialEntry::query()->where('createdById', $userId)->whereNotNull('chargeExternalId')->get(['id', 'chargeExternalId']) as $entry) {
            $refs['entry:'.$entry->id] = true;
            $ids[(string) $entry->chargeExternalId] = true;
        }

        return array_values(array_filter($payments, static fn ($p) => isset($refs[(string) ($p['externalReference'] ?? '')]) || isset($ids[(string) ($p['id'] ?? '')])));
    }

    /**
     * `rows` são as linhas da tela (na Efí, o carnê inteiro numa só) e `charges`, as cobranças e parcelas que atendem ao
     * período e aos filtros: é a mesma conta dos cartões, em que cada parcela vale por si.
     *
     * @return array{rows: list<array<string, mixed>>, charges: list<array<string, mixed>>, existing: int, mirror: ?array<string, mixed>}
     */
    private function rows(array $q): array
    {
        [$account, $gw] = $this->accounts->credentialed($q['accountId']);
        $mirror = $this->mirrorState($account, $gw, $q);
        $all = $this->data->payments($account, $gw, ['wholeCarnets' => true, 'refreshed' => true] + $q);
        $cus = $this->data->customers($account, $gw, array_values(array_unique(array_map(static fn ($p) => $p['customer'] ?? '', $all))));
        $inv = $this->data->invoices($account, $gw, Js::truthy($q['fresh'] ?? null));
        $term = Js::truthy($q['q'] ?? null) ? TenantChargeFormat::norm($q['q']) : null;
        if (($q['mine'] ?? false) === true) {
            $all = $this->onlyMine($all);
        }
        $views = array_map(fn ($p) => $this->views->view($p, $cus, $inv), $all);
        $efi = $gw->provider === 'EFI';
        $rowId = static fn ($r) => $efi ? TenantChargeViews::rowIdOf($r) : (string) $r['id'];
        $from = $q['from'] ?? null;
        $to = $q['to'] ?? null;
        $inPeriod = array_filter($views, static fn ($r) => (! Js::truthy($from) || strcmp((string) $r['dueDate'], $from) >= 0) && (! Js::truthy($to) || strcmp((string) $r['dueDate'], $to) <= 0));
        // Linhas existentes no período (na Efí, o carnê conta como uma).
        $existing = count(array_unique(array_map($rowId, $inPeriod)));
        $billingType = $q['billingType'] ?? null;
        $status = $q['status'] ?? null;
        $matched = [];
        foreach ($inPeriod as $r) {
            if (Js::truthy($billingType) && $r['billingType'] !== $billingType) {
                continue;
            }
            if (Js::truthy($status) && ($status === 'OTHER' ? Js::truthy($r['group']) : $r['group'] !== $status)) {
                continue;
            }
            $matched[$rowId($r)][] = $r;
        }
        $rows = [];
        $charges = [];
        foreach ($efi ? $this->views->groupCarnets($views) : $views as $r) {
            $hits = $matched[$r['id']] ?? null;
            if ($hits === null || ($term !== null && ! self::contains($r, $term))) {
                continue;
            }
            if ($r['carnet'] !== null) {
                $r['carnet'] += ['matchedCount' => count($hits), 'matchedValue' => self::totalOf($hits)];
            }
            $rows[] = $r;
            array_push($charges, ...$hits);
        }

        return ['rows' => self::sorted($rows, $q), 'charges' => $charges, 'existing' => $existing, 'mirror' => $mirror];
    }

    private static function contains(array $r, string $term): bool
    {
        foreach ([$r['customerName'], $r['customerEmail'], $r['description']] as $v) {
            if (Js::truthy($v) && str_contains(TenantChargeFormat::norm((string) $v), $term)) {
                return true;
            }
        }

        return false;
    }

    private static function totalOf(array $rows): string
    {
        return TenantChargeFormat::fix2(array_sum(array_map(static fn ($r) => Js::number($r['value']), $rows)));
    }

    /**
     * @param  list<array<string, mixed>>  $rows
     * @return list<array<string, mixed>>
     */
    private static function sorted(array $rows, array $q): array
    {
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

        return $rows;
    }

    /** @return array<string, mixed> */
    public function list(array $q): array
    {
        ['rows' => $rows, 'charges' => $charges, 'existing' => $existing, 'mirror' => $mirror] = $this->rows($q);
        $start = ($q['page'] - 1) * $q['pageSize'];

        return [
            'items' => array_slice($rows, $start, $q['pageSize']),
            'total' => count($rows),
            'totalValue' => self::totalOf($charges),
            'chargeCount' => count($charges),
            'existing' => $existing,
            'page' => $q['page'],
            'pageSize' => $q['pageSize'],
            'mirror' => $mirror,
        ];
    }

    /**
     * O que pode faltar na planilha, que segue para fora do Orvya sem os avisos da tela.
     *
     * @param  ?array<string, mixed>  $mirror
     * @return list<string>
     */
    private static function sheetNotices(?array $mirror, array $q): array
    {
        $synced = Js::truthy($mirror['syncedAt'] ?? null) ? ' Última sincronização: '.Carbon::parse($mirror['syncedAt'])->setTimezone('America/Sao_Paulo')->format('d/m/Y \à\s H:i').'.' : '';

        return array_values(array_filter([
            match ($mirror['problem'] ?? null) {
                'UNAVAILABLE' => "Cobranças sem as últimas mudanças da Efí. {$mirror['message']}$synced",
                'BUSY' => "As cobranças podem estar incompletas: a sincronização com a Efí estava em andamento.$synced",
                default => null,
            },
            Js::truthy($mirror['limited'] ?? null) && Js::truthy($q['from'] ?? null) ? 'Só há cobranças emitidas desde '.implode('/', array_reverse(explode('-', $mirror['from']))).'. Da Efí, o Orvya traz só as dos últimos 5 anos.' : null,
        ]));
    }

    /** Uma linha por cobrança: a parcela do carnê vem com o vencimento, o pagamento e a situação dela. */
    public function exportCsv(array $q): string
    {
        ['charges' => $charges, 'mirror' => $mirror] = $this->rows($q);
        $rows = self::sorted($charges, $q);
        $esc = static function (mixed $v): string {
            $s = $v === null ? '' : (string) $v;
            // Evita fórmulas ao abrir no Excel (CSV injection).
            $safe = preg_match('/^[=+\-@\t\r]/', $s) ? "'$s" : $s;

            return preg_match('/[";\n\r]/', $safe) ? '"'.str_replace('"', '""', $safe).'"' : $safe;
        };
        $br = static fn (?string $iso) => Js::truthy($iso) ? substr($iso, 8, 2).'/'.substr($iso, 5, 2).'/'.substr($iso, 0, 4) : '';
        $num = static fn (?string $v) => $v === null ? '' : str_replace('.', ',', $v);
        $header = ['Cliente', 'E-mail', 'Valor', 'Valor líquido', 'Descrição', 'Forma de pagamento', 'Vencimento', 'Pagamento', 'Situação', 'Parcela', 'Nota fiscal', 'Link da fatura', 'Identificador no provedor'];
        $lines = [implode(';', $header), ...array_map(static fn (string $notice) => implode(';', array_map($esc, ['', '', '', '', $notice, '', '', '', 'Aviso', '', '', '', ''])), self::sheetNotices($mirror, $q))];
        foreach ($rows as $r) {
            $lines[] = implode(';', array_map($esc, [
                $r['customerName'], $r['customerEmail'], $num($r['value']), $num($r['netValue']), $r['description'], $r['billingTypeLabel'], $br($r['dueDate']), $br($r['paymentDate']), $r['statusLabel'],
                $r['installmentNumber'] ?? '', $r['invoice'] ? ($r['invoice']['number'] ?? self::INVOICE_STATUS_LABEL[$r['invoice']['status']] ?? 'Em processamento') : '', $r['invoiceUrl'], $r['id'],
            ]));
        }

        return "\u{FEFF}".implode("\r\n", $lines);
    }

    /**
     * Cobranças do contato em todas as contas credenciadas (aba Cobranças do cadastro), da emissão mais recente para a
     * mais antiga. Uma conta com falha no provedor não derruba as demais: ela volta com `error`; `mirror` é a situação do
     * espelho da conta, como na lista.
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
                ['rows' => $rows, 'mirror' => $info['mirror']] = $this->rows(['accountId' => $account->id, 'sort' => 'created', 'dir' => 'desc']);
                foreach ($rows as $r) {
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
