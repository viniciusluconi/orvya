<?php

namespace App\Modules\Captain\Office;

use App\Core\Errors\Errors;
use App\Models\CaptainAccount;
use App\Models\CaptainUsage;
use App\Models\PlatformInvoice;
use App\Models\Subscription;
use App\Models\Tenant;
use App\Modules\Subscription\InvoicesAdminService;
use Illuminate\Support\Carbon;
use Ramsey\Uuid\Uuid;

/**
 * Super Admin › Captain › App dos escritórios: quantos escritórios usam cada conta de IA, as ações do mês por
 * escritório e a cobrança das ações do Captain além da franquia do plano. O Super Admin não vê chaves nem tokens.
 *
 * A cobrança é uma fatura avulsa ({@see InvoicesAdminService::create()}) com a operação derivada do escritório e do
 * mês (UUID v5): emitir de novo o mesmo mês devolve a mesma fatura, sem duplicar.
 */
class OfficeAdminService
{
    public function __construct(private OfficePolicy $policy, private InvoicesAdminService $invoices) {}

    public static function operationId(string $tenantId, string $month): string
    {
        return Uuid::uuid5(Uuid::NAMESPACE_URL, "https://orvya.net/captain/$tenantId/$month")->toString();
    }

    /** @return array<string, mixed> */
    public function offices(?string $month): array
    {
        $month ??= Carbon::now(OfficeAccountService::TZ)->format('Y-m');
        $start = OfficeAccountService::monthStart($month);
        $end = $start->copy()->setTimezone(OfficeAccountService::TZ)->addMonth()->startOfMonth()->utc();
        $usage = CaptainUsage::admin()->where('status', 'OK')->where('createdAt', '>=', $start)->where('createdAt', '<', $end)
            ->selectRaw('"tenantId", provider, count(*) as n')->groupBy('tenantId', 'provider')->get();
        $byTenant = [];
        foreach ($usage as $u) {
            $byTenant[$u->tenantId][$u->provider] = (int) $u->getAttribute('n');
        }
        $accounts = CaptainAccount::admin()->get(['id', 'tenantId', 'provider', 'members', 'monthlyActionLimit', 'lastError', 'claudeKeyEnc', 'chatgptAccessEnc', 'updatedAt'])->keyBy('tenantId');
        $ids = array_values(array_unique([...array_keys($byTenant), ...$accounts->keys()->all()]));
        $tenants = $ids !== [] ? Tenant::admin()->whereIn('id', $ids)->get(['id', 'name'])->keyBy('id') : collect();
        $plans = $ids !== [] ? Subscription::admin()->with('plan:id,name')->whereIn('tenantId', $ids)->get(['tenantId', 'planId'])->keyBy('tenantId') : collect();
        $price = $this->policy->extraActionCents();
        $closed = $month < Carbon::now(OfficeAccountService::TZ)->format('Y-m');
        $rows = [];
        $counts = ['CAPTAIN' => 0, 'CHATGPT' => 0, 'CLAUDE' => 0];
        foreach ($ids as $id) {
            $acc = $accounts->get($id);
            if ($acc) {
                $counts[$acc->provider]++;
            }
            $u = $byTenant[$id] ?? [];
            $planId = $plans->get($id)?->planId;
            $included = $this->policy->forPlan($planId)['includedActions'];
            $captain = (int) ($u['CAPTAIN'] ?? 0);
            $extra = max(0, $captain - $included);
            $invoice = $extra > 0 && $price > 0 ? PlatformInvoice::admin()->find('manual_'.self::operationId($id, $month)) : null;
            $rows[] = [
                'tenantId' => $id,
                'name' => $tenants->get($id)?->name ?? 'Escritório removido',
                'plan' => $plans->get($id)?->plan?->name,
                'provider' => $acc?->provider,
                'connected' => $acc ? match ($acc->provider) {
                    'CLAUDE' => $acc->claudeKeyEnc !== null, 'CHATGPT' => $acc->chatgptAccessEnc !== null, default => true,
                } : false,
                'error' => $acc?->lastError !== null,
                'actions' => (int) array_sum($u),
                'byProvider' => ['CAPTAIN' => $captain, 'CHATGPT' => (int) ($u['CHATGPT'] ?? 0), 'CLAUDE' => (int) ($u['CLAUDE'] ?? 0)],
                'includedActions' => $included,
                'extraActions' => $extra,
                'extraCents' => $extra * $price,
                'invoice' => $invoice ? ['id' => $invoice->id, 'status' => $invoice->status, 'value' => (float) $invoice->value, 'dueDate' => $invoice->dueDate?->toDateString()] : null,
                'canInvoice' => $closed && $extra > 0 && $price > 0 && $invoice === null,
            ];
        }
        usort($rows, static fn ($a, $b) => [$b['actions'], $a['name']] <=> [$a['actions'], $b['name']]);

        return ['month' => $month, 'closed' => $closed, 'providers' => $counts, 'extraActionCents' => $price, 'offices' => $rows];
    }

    /**
     * Emite a fatura das ações extras do Captain de um mês fechado.
     *
     * @param  array{month: string, dueDate: string, billingType: string}  $input
     * @return array<string, mixed>
     */
    public function invoice(string $tenantId, array $input): array
    {
        $month = $input['month'];
        if ($month >= Carbon::now(OfficeAccountService::TZ)->format('Y-m')) {
            throw Errors::field('month', 'Emita a cobrança depois que o mês fechar.');
        }
        $price = $this->policy->extraActionCents();
        if ($price <= 0) {
            throw Errors::rule('CAPTAIN_NO_EXTRA_PRICE', 'Defina o preço da ação extra na política do Captain antes de cobrar.');
        }
        $used = OfficeAccountService::monthActions($tenantId, $month);
        $included = $this->policy->forPlan(OfficePolicy::planOf($tenantId))['includedActions'];
        $extra = max(0, $used['captain'] - $included);
        if ($extra === 0) {
            throw Errors::rule('CAPTAIN_NOTHING_TO_BILL', 'O escritório não passou da franquia do Captain neste mês.');
        }
        if ($extra * $price < 500) {
            throw Errors::rule('CAPTAIN_BELOW_MINIMUM', 'O valor das ações extras deste mês fica abaixo do mínimo de R$ 5,00 por fatura.');
        }
        [$y, $m] = explode('-', $month);

        return $this->invoices->create([
            'operationId' => self::operationId($tenantId, $month),
            'tenantId' => $tenantId,
            'value' => number_format($extra * $price / 100, 2, '.', ''),
            'dueDate' => $input['dueDate'],
            'description' => "Captain: {$extra} ".($extra === 1 ? 'ação' : 'ações')." além da franquia do plano em $m/$y",
            'billingType' => $input['billingType'],
        ]);
    }
}
