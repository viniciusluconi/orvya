<?php

namespace Database\Seeders\Demo;

use App\Core\Shared\Money;
use App\Models\Bill;
use App\Models\Contact;
use App\Models\CostCenter;
use App\Models\Expense;
use App\Models\FinancialAccount;
use App\Models\FinancialCategory;
use App\Models\FinancialEntry;
use App\Models\Honorary;
use App\Models\OfficeBillingSettings;
use App\Models\Transfer;
use App\Modules\Billing\BillingUtil as U;
use Illuminate\Support\Str;

/**
 * seed/demo/financial.ts: conta extra, lançamentos dos últimos 6 meses + próximos 2 (fluxo de caixa), uma série mensal,
 * uma transferência e 3 faturas emitidas a partir dos itens de faturamento (uma paga).
 */
final class DemoFinancial
{
    public static function seed(DemoContext $c): void
    {
        $today = U::todayIsoSP();
        $monthDay = static fn (int $offset, int $day) => U::addMonthsIso(substr($today, 0, 8).str_pad((string) $day, 2, '0', STR_PAD_LEFT), $offset);
        $tenantId = $c->tenantId;
        $createdById = $c->ownerId;

        $defaultAccount = FinancialAccount::query()->where('isDefault', true)->first();
        if (! $defaultAccount) {
            return;
        }
        $bank = FinancialAccount::query()->create(['tenantId' => $tenantId, 'name' => 'Banco do Brasil — Conta corrente', 'kind' => 'CHECKING', 'startDate' => U::dateOf($monthDay(-7, 1)), 'openingBalance' => '15000.00', 'bankCode' => '001 - Banco do Brasil', 'agency' => '1234-5', 'accountNumber' => '98765-4']);
        $defaultAccount->update(['openingBalance' => '2500.00']);
        $cats = FinancialCategory::query()->get();
        $cat = static fn (string $name) => $cats->first(fn ($x) => $x->name === $name)?->id ?? $cats->first(fn ($x) => $x->allowsEntries)->id;
        $centers = CostCenter::query()->get()->all();
        $suppliers = array_values(array_filter($c->contactIds, fn ($id) => ! in_array($id, $c->clientIds, true)));
        $supplier = fn () => $suppliers ? $c->pick($suppliers) : ($c->contactIds[0] ?? null);
        $client = fn () => $c->clientIds ? $c->pick($c->clientIds) : null;

        $entries = [];
        $add = function (array $e) use (&$entries, $today, $tenantId, $cat, $bank, $createdById) {
            $settled = $e['settled'] ?? $e['date'] < $today;
            $entries[] = [
                'tenantId' => $tenantId, 'direction' => $e['direction'], 'kind' => $e['kind'] ?? 'STANDALONE', 'settled' => $settled,
                'dueDate' => U::dateOf($e['date']), 'settledAt' => $settled ? U::dateOf($e['date']) : null, 'counterpartId' => $e['counterpartId'],
                'description' => $e['description'], 'value' => $e['value'], 'categoryId' => $cat($e['category']), 'costCenterId' => $e['costCenterId'] ?? null,
                'accountId' => $e['accountId'] ?? $bank->id, 'recurringMonthly' => isset($e['group']), 'recurrenceGroupId' => $e['group'] ?? null, 'createdById' => $createdById,
            ];
        };
        $fx = static fn (float $v) => DemoContext::fixed($v);
        $rnd = static fn (float $v) => DemoContext::round($v);

        // Série mensal de aluguel (12 ocorrências: 6 passadas + atual + 5 futuras)
        $rentGroup = (string) Str::uuid();
        $landlord = $supplier();
        for ($m = -6; $m <= 5; $m++) {
            $add(['direction' => 'OUT', 'date' => $monthDay($m, 5), 'description' => 'Aluguel do escritório', 'value' => '4500.00', 'category' => 'Aluguel', 'counterpartId' => $landlord, 'group' => $rentGroup]);
        }
        $accountant = $supplier();
        for ($m = -6; $m <= 2; $m++) {
            $value = $fx(8800 + $rnd($c->rand() * 8) * 100);
            $add(['direction' => 'OUT', 'date' => $monthDay($m, 5), 'description' => 'Folha de pagamento', 'value' => $value, 'category' => 'Salários', 'counterpartId' => $supplier()]);
            $add(['direction' => 'OUT', 'date' => $monthDay($m, 10), 'description' => 'Honorários contábeis', 'value' => '850.00', 'category' => 'Contador', 'counterpartId' => $accountant]);
            $add(['direction' => 'OUT', 'date' => $monthDay($m, 1), 'description' => 'Tarifa de manutenção de conta', 'value' => '59.90', 'category' => 'Tarifas Bancárias', 'counterpartId' => $supplier()]);
            if ($c->rand() < 0.6) {
                $value = $fx(150 + $rnd($c->rand() * 350));
                $add(['direction' => 'OUT', 'date' => $monthDay($m, 15), 'description' => 'Material de escritório', 'value' => $value, 'category' => 'Suprimentos escritório', 'counterpartId' => $supplier(), 'accountId' => $defaultAccount->id]);
            }
            if ($c->rand() < 0.5) {
                $value = $fx(400 + $rnd($c->rand() * 6) * 100);
                $add(['direction' => 'OUT', 'date' => $monthDay($m, 20), 'description' => 'Anúncios em redes sociais', 'value' => $value, 'category' => 'Marketing', 'counterpartId' => $supplier()]);
            }
            $nHon = (2 + (int) floor($c->rand() * 3)) * $c->scale;
            for ($k = 0; $k < $nHon; $k++) {
                $date = $monthDay($m, 3 + (int) floor($c->rand() * 24));
                $value = $fx(2000 + $rnd($c->rand() * 60) * 100);
                $counterpart = $client();
                $add(['direction' => 'IN', 'kind' => 'HONORARY', 'date' => $date, 'description' => 'Honorários advocatícios', 'value' => $value, 'category' => 'Honorários', 'counterpartId' => $counterpart, 'costCenterId' => $centers ? $c->pick($centers)->id : null]);
            }
            $value = $fx(90 + $rnd($c->rand() * 80));
            $add(['direction' => 'IN', 'date' => $monthDay($m, 28), 'description' => 'Rendimento de aplicação', 'value' => $value, 'category' => 'Rendimentos financeiros', 'counterpartId' => $supplier()]);
        }
        $add(['direction' => 'OUT', 'date' => $monthDay(-4, 31), 'description' => 'Anuidade OAB', 'value' => '1150.00', 'category' => 'Anuidade OAB', 'counterpartId' => $supplier()]);
        // Um recebimento atrasado (vencido e não baixado)
        $add(['direction' => 'IN', 'kind' => 'HONORARY', 'date' => $monthDay(-1, 12), 'description' => 'Honorários — parcela em atraso', 'value' => '3200.00', 'category' => 'Honorários', 'counterpartId' => $client(), 'settled' => false]);
        FinancialEntry::insertRows($entries);

        // Transferência entre contas
        $tDate = $monthDay(-2, 15);
        $transferCat = FinancialCategory::query()->where('defaultFor', 'TRANSFER')->first()
            ?? FinancialCategory::query()->create(['tenantId' => $tenantId, 'name' => 'Transferências', 'color' => '#626E85', 'defaultFor' => 'TRANSFER', 'isSystem' => true, 'allowsEntries' => false]); // lint-allow-hex
        $transfer = Transfer::query()->create(['tenantId' => $tenantId, 'fromAccountId' => $bank->id, 'toAccountId' => $defaultAccount->id, 'date' => U::dateOf($tDate), 'value' => '3000.00', 'description' => 'Reforço do caixa', 'responsibleId' => $createdById]);
        $tBase = ['tenantId' => $tenantId, 'kind' => 'TRANSFER', 'settled' => true, 'dueDate' => U::dateOf($tDate), 'settledAt' => U::dateOf($tDate), 'value' => '3000.00', 'categoryId' => $transferCat->id, 'transferId' => $transfer->id, 'createdById' => $createdById];
        FinancialEntry::insertRows([
            $tBase + ['direction' => 'OUT', 'accountId' => $bank->id, 'description' => "Reforço do caixa (para {$defaultAccount->name})"],
            $tBase + ['direction' => 'IN', 'accountId' => $defaultAccount->id, 'description' => "Reforço do caixa (de {$bank->name})"],
        ]);

        // 3 faturas a partir dos itens "a faturar" (a primeira paga)
        $settings = OfficeBillingSettings::query()->first();
        $rules = is_array($settings?->taxes) && array_is_list($settings->taxes) ? $settings->taxes : Money::DEFAULT_TAX_RULES;
        $honCat = $cat('Honorários');
        $toBill = static fn (?string $clientId = null) => Honorary::query()->where('status', 'TO_BILL')->whereNotNull('value')->where('dueDate', '<=', U::dateOf($today))
            ->when($clientId !== null, fn ($q) => $q->where('clientId', $clientId));
        $groups = $toBill()->select('clientId')->groupBy('clientId')->pluck('clientId')->all();
        $number = $settings?->nextInvoiceNumber ?? 1;
        foreach (array_slice($groups, 0, 3) as $i => $clientId) {
            $hons = $toBill($clientId)->get();
            $exps = Expense::query()->where('clientId', $clientId)->where('kind', 'CLIENT_EXPENSE')->where('status', 'TO_REIMBURSE')->get();
            $contact = Contact::query()->where('id', $clientId)->first(['name', 'simplesNacional']);
            $hc = $hons->sum(fn ($h) => U::cents($h->value));
            $ec = $exps->sum(fn ($e) => U::cents($e->value));
            $ret = Money::computeRetentions($hc, $rules, (bool) $settings?->simplesNacional || (bool) $contact?->simplesNacional);
            $gross = $hc + $ec;
            $net = $gross - $ret['totalRetainedCents'];
            $paid = $i === 0;
            $issue = $monthDay($i === 0 ? -1 : 0, 1) > $today ? $today : $monthDay($i === 0 ? -1 : 0, 1);
            $due = $paid ? $monthDay(-1, 15) : U::addMonthsIso($today, $i === 1 ? 0 : 1);
            $billId = (string) Str::uuid();
            Bill::query()->create([
                'id' => $billId, 'tenantId' => $tenantId, 'number' => $number, 'clientId' => $clientId, 'issueDate' => U::dateOf($issue), 'dueDate' => U::dateOf($due),
                'grossValue' => U::fromCents($gross),
                'taxes' => ['taxableBase' => U::fromCents($hc), 'expensesTotal' => U::fromCents($ec), 'totalRetained' => U::fromCents($ret['totalRetainedCents']), 'simplesNacional' => false, 'items' => $ret['taxes']],
                'netValue' => U::fromCents($net), 'status' => $paid ? 'PAID' : 'OPEN', 'paidAt' => $paid ? U::dateOf($due) : null,
            ]);
            $ratio = $hc > 0 ? ($hc - $ret['totalRetainedCents']) / $hc : 1;
            foreach ($hons as $h) {
                $h->update(['status' => $paid ? 'RECEIVED' : 'BILLED', 'billId' => $billId, 'receivedValue' => $paid ? U::fromCents((int) DemoContext::round(U::cents($h->value) * $ratio)) : null]);
            }
            if ($exps->isNotEmpty()) {
                Expense::query()->whereIn('id', $exps->pluck('id')->all())->update(['status' => $paid ? 'REIMBURSED' : 'BILLED', 'billId' => $billId]);
            }
            $entry = FinancialEntry::query()->create([
                'tenantId' => $tenantId, 'direction' => 'IN', 'kind' => 'HONORARY', 'settled' => $paid, 'dueDate' => U::dateOf($due), 'settledAt' => $paid ? U::dateOf($due) : null,
                'counterpartId' => $clientId, 'description' => "Fatura nº $number — ".($contact?->name ?? ''), 'value' => U::fromCents($net),
                'categoryId' => $honCat, 'accountId' => $bank->id, 'billId' => $billId, 'createdById' => $createdById,
            ]);
            Bill::query()->where('id', $billId)->firstOrFail()->update(['entryId' => $entry->id]);
            $number++;
        }
        if ($settings) {
            OfficeBillingSettings::query()->update(['nextInvoiceNumber' => $number]);
        }
    }
}
