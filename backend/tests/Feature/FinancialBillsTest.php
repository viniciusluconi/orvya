<?php

namespace Tests\Feature;

use App\Core\Context\Ctx;
use App\Core\Database\Db;
use App\Core\Jobs\JobsService;
use App\Models\Alert;
use App\Models\AuditLog;
use App\Models\Bill;
use App\Models\Contact;
use App\Models\FinancialEntry;
use App\Models\Honorary;
use App\Models\OfficeBillingSettings;
use App\Models\Tenant;
use App\Modules\Billing\BillingUtil;
use App\Modules\Financial\BillsService;
use App\Modules\Financial\EntriesService;
use Illuminate\Http\Client\Request as ClientRequest;
use Illuminate\Support\Carbon;
use Illuminate\Support\Facades\Http;
use Tests\TestCase;

/** F-12 faturas: central de cobrança, numeração, retenções, baixa, cancelamento, PDF e jobs (financial.api.test.ts e cron-isolation.test.ts). */
class FinancialBillsTest extends TestCase
{
    use FinancialFixtures;

    public function test_fluxo_completo_a_faturar_fatura_lancamento_pagamento_e_fluxo_realizado(): void
    {
        $s = $this->billable();
        ['client' => $c, 'contact' => $contact, 'hons' => $hons, 'exp' => $exp] = $s;
        $today = self::today();
        $toBill = $c->get('/financial/to-bill');
        $toBill->assertOk();
        $this->assertSame([['clientId' => $contact->id, 'clientName' => $contact->name, 'clientDeleted' => false, 'expenses' => '200.00', 'honoraries' => '1500.00', 'total' => '1700.00', 'itemsCount' => 3]], $toBill->json('items'));
        $this->assertSame(['expenses' => '200.00', 'honoraries' => '1500.00', 'total' => '1700.00'], $toBill->json('totals'));
        $this->assertSame([], $c->get('/financial/to-bill?q=inexistente')->json('items'));
        $this->assertCount(1, $c->get('/financial/to-bill?q='.rawurlencode(mb_strtoupper($contact->name)))->json('items'));
        $detail = $c->get("/financial/to-bill/{$contact->id}")->json();
        $this->assertCount(2, $detail['honoraries']);
        $this->assertCount(1, $detail['expenses']);
        $this->assertSame(['PCC', 'IRRF'], array_column($detail['taxRules'], 'name'));
        $this->assertSame(['id' => $contact->id, 'name' => $contact->name, 'kind' => 'COMPANY', 'simplesNacional' => false], $detail['client']);
        $this->assertSame(['id' => $s['matter']->id, 'title' => $s['matter']->title], $detail['honoraries'][0]['matter']);
        $payload = ['clientId' => $contact->id, 'honoraryIds' => array_column($hons, 'id'), 'expenseIds' => array_column($exp, 'id'), 'dueDate' => BillingUtil::addMonthsIso($today, 1), 'notes' => 'Pagamento via PIX'];
        $preview = $c->post('/financial/bills/preview', $payload);
        $preview->assertOk()->assertJsonPath('gross', '1700.00')->assertJsonPath('net', '1607.75')->assertJsonPath('retainedCents', 9225)->assertJsonPath('taxableCents', 150000);

        $bill = $c->post('/financial/bills', $payload);
        $bill->assertStatus(201);
        $b = $bill->json();
        $this->assertSame(1, $b['number']);
        $this->assertSame('1700', $b['grossValue']);
        // Retenções sobre honorários (1500): PCC 69,75 + IRRF 22,50; despesas sem retenção.
        $this->assertSame([
            ['name' => 'PCC', 'pct' => 4.65, 'base' => '1500.00', 'value' => '69.75', 'applied' => true],
            ['name' => 'IRRF', 'pct' => 1.5, 'base' => '1500.00', 'value' => '22.50', 'applied' => true],
        ], array_map(static fn ($t) => ['name' => $t['name'], 'pct' => $t['pct'], 'base' => $t['base'], 'value' => $t['value'], 'applied' => $t['applied']], $b['taxes']['items']));
        $this->assertSame(['1500.00', '200.00', '92.25', false], [$b['taxes']['taxableBase'], $b['taxes']['expensesTotal'], $b['taxes']['totalRetained'], $b['taxes']['simplesNacional']]);
        $this->assertSame('1607.75', $b['netValue']);
        $this->assertSame(['OPEN', 'Em aberto', 'Pagamento via PIX', "{$today}T00:00:00.000Z"], [$b['status'], $b['statusLabel'], $b['notes'], $b['issueDate']]);
        $this->assertSame(['BILLED', 'BILLED'], array_column($b['honoraries'], 'status'));
        $this->assertSame($s['matter']->title, $b['honoraries'][0]['matter']['title']);
        $this->assertArrayNotHasKey('visibility', $b['honoraries'][0]['matter']);
        $this->assertFalse($b['entry']['settled']);
        $this->assertSame('Conta padrão', $b['entry']['account']['name']);
        $this->assertSame($contact->name, $b['client']['name']);
        $this->assertSame(2, OfficeBillingSettings::admin()->find($s['tenant']->id)->nextInvoiceNumber);
        $this->assertSame([], $c->get('/financial/to-bill')->json('items'));
        $entry = $c->get("/financial/entries/{$b['entryId']}")->json();
        $this->assertSame(['IN', 'HONORARY', '1607.75', $b['id'], "Fatura nº 1 — {$contact->name}"], [$entry['direction'], $entry['kind'], $entry['value'], $entry['billId'], $entry['description']]);
        $this->assertSame('Honorários', $entry['category']['name']);
        $this->assertSame(['id' => $b['id'], 'number' => 1, 'status' => 'OPEN'], $entry['bill']);
        $audit = AuditLog::admin()->where('entityId', $b['id'])->where('action', 'financial.bill.create')->first();
        $this->assertEquals(['number' => 1, 'clientId' => $contact->id, 'gross' => '1700.00', 'net' => '1607.75', 'items' => 3], (array) $audit->after);
        // Itens faturados não podem ser alterados/excluídos; lançamento da fatura não pode ser excluído.
        $c->put("/honoraries/{$hons[0]['id']}", ['value' => '1'])->assertStatus(409)->assertJsonPath('error.code', 'HONORARY_BILLED');
        $c->del("/expenses/{$exp[0]['id']}")->assertStatus(409)->assertJsonPath('error.code', 'EXPENSE_BILLED');
        $c->del("/financial/entries/{$b['entryId']}")->assertStatus(422)->assertJsonPath('error.code', 'ENTRY_FROM_BILL');
        $c->put("/financial/entries/{$b['entryId']}", ['value' => '1'])->assertStatus(422)->assertJsonPath('error.code', 'ENTRY_FROM_BILL');
        // Dupla emissão dos mesmos itens → 409.
        $c->post('/financial/bills', $payload)->assertStatus(409)->assertJsonPath('error.code', 'BILL_ITEMS_UNAVAILABLE');

        $list = $c->get('/financial/bills?month='.substr($today, 0, 7))->json();
        $this->assertSame(1, $list['count']);
        $this->assertSame(['gross' => '1700.00', 'net' => '1607.75', 'paid' => '0.00'], $list['totals']);
        $this->assertSame(['id' => $b['entryId'], 'settled' => false, 'settledAt' => null, 'accountId' => $s['defaultAccount']['id']], $list['items'][0]['entry']);
        $this->assertSame(1, $c->get('/financial/bills?q=1')->json('count'));
        $this->assertSame(0, $c->get('/financial/bills?q=777777777')->json('count'));
        $this->assertSame(1, $c->get('/financial/bills?q='.rawurlencode(mb_strtolower($contact->name)))->json('count'));
        $this->assertSame(1, $c->get('/financial/bills?status=OPEN,PAID&clientId='.$contact->id)->json('count'));
        $this->assertSame(0, $c->get('/financial/bills?status=CANCELED')->json('count'));
        $this->assertSame(0, $c->get('/financial/bills?month=2020-01')->json('count'));

        // PDF: os blocos enviados ao gerador reproduzem os dois leiautes.
        Http::fake(['*/v1/reports/pdf' => Http::response('%PDF-1.7 teste', 200, ['Content-Type' => 'application/pdf'])]);
        Tenant::admin()->where('id', $s['tenant']->id)->update(['document' => '11222333000181']);
        Contact::admin()->where('id', $contact->id)->update(['documents' => json_encode(['cnpj' => '11444777000161'])]);
        $pdf = $c->get("/financial/bills/{$b['id']}/pdf?layout=separated");
        $pdf->assertOk();
        $this->assertSame('application/pdf', $pdf->headers->get('Content-Type'));
        $this->assertStringContainsString('fatura-1.pdf', $pdf->headers->get('Content-Disposition'));
        $this->assertStringStartsWith('%PDF', $pdf->getContent());
        $c->get("/financial/bills/{$b['id']}/pdf?layout=grouped")->assertOk();
        $c->get("/financial/bills/{$b['id']}/pdf?layout=outro")->assertStatus(422);
        $sent = collect(Http::recorded())->map(static fn ($pair) => $pair[0])->filter(static fn (ClientRequest $r) => str_ends_with($r->url(), '/v1/reports/pdf'))->map(static fn (ClientRequest $r) => $r->data())->values();
        $this->assertCount(2, $sent);
        $money = static fn (string $v) => 'R$'."\u{00A0}".$v;
        $separated = $sent[0];
        $this->assertSame('Fatura nº 1', $separated['title']);
        $this->assertSame($s['tenant']->name.' — 11.222.333/0001-81', $separated['subtitle']);
        $this->assertSame($s['tenant']->name, $separated['office']);
        $d = implode('/', array_reverse(explode('-', $today)));
        $this->assertSame(['kind' => 'fields', 'items' => [['Cliente', $contact->name], ['CPF/CNPJ', '11.444.777/0001-61'], ['Emissão', $d], ['Vencimento', implode('/', array_reverse(explode('-', $payload['dueDate'])))], ['Situação', 'Em aberto']]], $separated['blocks'][0]);
        $this->assertSame(['fields', 'heading', 'table', 'heading', 'table', 'heading', 'table', 'heading', 'text'], array_column($separated['blocks'], 'kind'));
        $this->assertSame(['Honorários', 'Despesas (reembolso)', 'Totais', 'Observações'], array_values(array_filter(array_column($separated['blocks'], 'text'), static fn ($t) => $t !== 'Pagamento via PIX')));
        $this->assertSame([['header' => 'Data', 'width' => 14], ['header' => 'Descrição', 'width' => 46], ['header' => 'Processo/caso', 'width' => 26], ['header' => 'Valor', 'width' => 16, 'align' => 'right']], $separated['blocks'][2]['columns']);
        $this->assertSame([[$d, 'Parcela 1', $s['matter']->title, $money('1.000,00')], [$d, 'Parcela 2', $s['matter']->title, $money('500,00')], ['', 'Subtotal', '', $money('1.500,00')]], $separated['blocks'][2]['rows']);
        $this->assertSame([[$d, 'Custas', $s['matter']->title, $money('200,00')], ['', 'Subtotal', '', $money('200,00')]], $separated['blocks'][4]['rows']);
        $this->assertSame([['Valor bruto', $money('1.700,00')], ['Retenção PCC (4,65%)', '- '.$money('69,75')], ['Retenção IRRF (1,5%)', '- '.$money('22,50')], ['Valor líquido a pagar', $money('1.607,75')]], $separated['blocks'][6]['rows']);
        $this->assertSame([['header' => 'Descrição', 'width' => 70], ['header' => 'Valor', 'width' => 30, 'align' => 'right']], $separated['blocks'][6]['columns']);
        $grouped = $sent[1];
        $this->assertSame(['fields', 'heading', 'table', 'heading', 'table', 'heading', 'text'], array_column($grouped['blocks'], 'kind'));
        $this->assertSame('Itens da fatura', $grouped['blocks'][1]['text']);
        $this->assertSame(['Honorário — Parcela 1', 'Honorário — Parcela 2', 'Despesa — Custas'], array_column($grouped['blocks'][2]['rows'], 1));

        $paid = $c->post("/financial/bills/{$b['id']}/mark-paid", ['date' => $today]);
        $paid->assertOk()->assertJsonPath('status', 'PAID')->assertJsonPath('entry.settled', true)->assertJsonPath('expenses.0.status', 'REIMBURSED')->assertJsonPath('paidAt', "{$today}T00:00:00.000Z");
        $h1 = collect($paid->json('honoraries'))->firstWhere('description', 'Parcela 1');
        $this->assertSame(['RECEIVED', '938.5'], [$h1['status'], $h1['receivedValue']]); // 1000 × (1500 − 92,25)/1500
        $this->assertSame('469.25', collect($paid->json('honoraries'))->firstWhere('description', 'Parcela 2')['receivedValue']);
        $c->post("/financial/bills/{$b['id']}/mark-paid", ['date' => $today])->assertOk()->assertJsonPath('status', 'PAID');
        $c->post("/financial/bills/{$b['id']}/cancel")->assertStatus(409)->assertJsonPath('error.code', 'BILL_PAID');
        $this->assertSame('1607.75', $c->get('/financial/cash-flow?year='.substr($today, 0, 4))->json('inflowTotal.'.((int) substr($today, 5, 2) - 1).'.realized'));
        $this->assertSame('1407.75', $c->get("/billing/summary?clientId={$contact->id}")->json('honoraries.billedReceivedNet'));
        $this->assertSame('1607.75', $c->get('/financial/bills')->json('totals.paid'));

        // Estorno pela baixa do lançamento → fatura reaberta.
        $c->post("/financial/entries/{$b['entryId']}/unsettle")->assertOk()->assertJsonPath('settled', false);
        $reopened = $c->get("/financial/bills/{$b['id']}")->json();
        $this->assertSame(['OPEN', null, 'BILLED', null, 'BILLED'], [$reopened['status'], $reopened['paidAt'], $reopened['honoraries'][0]['status'], $reopened['honoraries'][0]['receivedValue'], $reopened['expenses'][0]['status']]);
        $c->post("/financial/bills/{$b['id']}/reopen")->assertStatus(409)->assertJsonPath('error.code', 'BILL_NOT_PAID');
        // Vencimento do lançamento acompanha a fatura em aberto.
        $c->put("/financial/entries/{$b['entryId']}", ['dueDate' => $today])->assertOk();
        $this->assertSame("{$today}T00:00:00.000Z", $c->get("/financial/bills/{$b['id']}")->json('dueDate'));
        // Baixa pelo lançamento → fatura paga, na conta informada.
        $other = $c->post('/financial/accounts', ['name' => 'Banco', 'kind' => 'OTHER'])->json('id');
        $c->post("/financial/entries/{$b['entryId']}/settle", ['date' => $today, 'accountId' => $other])->assertOk()->assertJsonPath('accountId', $other);
        $this->assertSame('PAID', $c->get("/financial/bills/{$b['id']}")->json('status'));
        $c->post("/financial/bills/{$b['id']}/reopen")->assertOk()->assertJsonPath('status', 'OPEN');
        $c->post("/financial/bills/{$b['id']}/mark-paid", ['date' => $today, 'accountId' => 'inexistente'])->assertStatus(422)->assertJsonPath('error.details.fieldErrors.0.path', 'accountId');
    }

    public function test_cancelar_devolve_itens_remove_o_lancamento_e_simples_nacional_isenta(): void
    {
        ['client' => $c, 'contact' => $contact, 'hons' => $hons, 'tenant' => $tenant] = $this->billable();
        $today = self::today();
        OfficeBillingSettings::admin()->where('tenantId', $tenant->id)->update(['simplesNacional' => true]);
        $bill = $c->post('/financial/bills', ['clientId' => $contact->id, 'honoraryIds' => array_column($hons, 'id'), 'dueDate' => $today])->json();
        $this->assertSame('0.00', $bill['taxes']['totalRetained']);
        $this->assertTrue($bill['taxes']['simplesNacional']);
        $this->assertSame('1500', $bill['netValue']);
        // Cobrança em andamento no provedor impede o cancelamento.
        Bill::admin()->where('id', $bill['id'])->update(['chargeExternalId' => 'pay_1', 'chargeStatus' => 'PENDING']);
        $c->post("/financial/bills/{$bill['id']}/cancel")->assertStatus(409)->assertJsonPath('error.code', 'BILL_HAS_CHARGE');
        Bill::admin()->where('id', $bill['id'])->update(['chargeStatus' => 'CANCELED']);
        $canceled = $c->post("/financial/bills/{$bill['id']}/cancel");
        $canceled->assertOk()->assertJsonPath('status', 'CANCELED')->assertJsonPath('statusLabel', 'Cancelada')->assertJsonPath('honoraries', []);
        $this->assertNotNull($canceled->json('entry.deletedAt'));
        $c->post("/financial/bills/{$bill['id']}/cancel")->assertStatus(409)->assertJsonPath('error.code', 'BILL_CANCELED');
        $c->post("/financial/bills/{$bill['id']}/mark-paid", ['date' => $today])->assertStatus(409)->assertJsonPath('error.code', 'BILL_CANCELED');
        $c->get("/financial/entries/{$bill['entryId']}")->assertStatus(404);
        $this->assertCount(2, $c->get("/financial/to-bill/{$contact->id}")->json('honoraries'));
        $this->assertSame(['gross' => '0.00', 'net' => '0.00', 'paid' => '0.00'], $c->get('/financial/bills')->json('totals'));
        $next = $c->post('/financial/bills', ['clientId' => $contact->id, 'honoraryIds' => [$hons[0]['id']], 'dueDate' => $today])->json();
        $this->assertSame(2, $next['number']);
        // Cliente optante pelo Simples também isenta, mesmo com o escritório fora dele.
        OfficeBillingSettings::admin()->where('tenantId', $tenant->id)->update(['simplesNacional' => false]);
        Contact::admin()->where('id', $contact->id)->update(['simplesNacional' => true]);
        $this->assertSame('500.00', $c->post('/financial/bills/preview', ['clientId' => $contact->id, 'honoraryIds' => [$hons[1]['id']]])->json('net'));
        // Número já usado por outra fatura: conflito com orientação.
        OfficeBillingSettings::admin()->where('tenantId', $tenant->id)->update(['nextInvoiceNumber' => 2]);
        $c->post('/financial/bills', ['clientId' => $contact->id, 'honoraryIds' => [$hons[1]['id']], 'dueDate' => $today])->assertStatus(409)->assertJsonPath('error.code', 'BILL_NUMBER_TAKEN');
        $this->assertSame('TO_BILL', Honorary::admin()->find($hons[1]['id'])->status);
    }

    /** O original dispara 100 emissões simultâneas; aqui as emissões são sequenciais (o PHPUnit roda em um processo só). */
    public function test_numeracao_sequencial_por_escritorio_nao_repete_numero(): void
    {
        $s = $this->office();
        $today = self::today();
        $links = ['matterId' => $s['matter']->id, 'clientId' => $s['contact']->id, 'responsibleId' => $s['user']->id];
        $numbers = [];
        foreach (range(1, 5) as $i) {
            $h = $s['client']->post('/honoraries', ['items' => [['dueDate' => $today, 'value' => '100', 'description' => "Item $i"]]] + $links)->json(0);
            $numbers[] = $s['client']->post('/financial/bills', ['clientId' => $s['contact']->id, 'honoraryIds' => [$h['id'], $h['id']], 'dueDate' => $today])->assertStatus(201)->json('number');
        }
        $this->assertSame([1, 2, 3, 4, 5], $numbers);
        $this->assertSame(6, OfficeBillingSettings::admin()->find($s['tenant']->id)->nextInvoiceNumber);
        // A numeração é por escritório.
        $other = $this->billable();
        $this->assertSame(1, $other['client']->post('/financial/bills', ['clientId' => $other['contact']->id, 'honoraryIds' => [$other['hons'][0]['id']], 'dueDate' => $today])->json('number'));
    }

    public function test_retencao_abaixo_do_minimo_nao_e_aplicada(): void
    {
        $s = $this->office();
        $today = self::today();
        $h = $s['client']->post('/honoraries', ['items' => [['dueDate' => $today, 'value' => '200', 'description' => 'Pequeno']], 'matterId' => $s['matter']->id, 'clientId' => $s['contact']->id, 'responsibleId' => $s['user']->id])->json();
        $bill = $s['client']->post('/financial/bills', ['clientId' => $s['contact']->id, 'honoraryIds' => [$h[0]['id']], 'dueDate' => $today])->json();
        // PCC 4,65% de 200 = 9,30 (< 10) e IRRF 3,00 → nenhuma aplicada.
        $this->assertSame([false, false], array_column($bill['taxes']['items'], 'applied'));
        $this->assertSame(['0.00', '0.00'], array_column($bill['taxes']['items'], 'value'));
        $this->assertSame('200', $bill['netValue']);
        // Sem regras cadastradas (lista vazia) não há retenção; sem configuração valem as regras padrão.
        OfficeBillingSettings::admin()->where('tenantId', $s['tenant']->id)->update(['taxes' => '[]']);
        $this->assertSame([], $s['client']->get("/financial/to-bill/{$s['contact']->id}")->json('taxRules'));
        OfficeBillingSettings::admin()->where('tenantId', $s['tenant']->id)->delete();
        $this->assertSame(['PCC', 'IRRF'], array_column($s['client']->get("/financial/to-bill/{$s['contact']->id}")->json('taxRules'), 'name'));
    }

    public function test_job_bills_overdue_marca_vencidas_e_alerta_usuarios_do_financeiro(): void
    {
        $s = $this->billable();
        ['user' => $fin] = $this->addMember($s['tenant']->id, 'AUTONOMOUS_LAWYER', ['canAccessFinancial' => true]);
        ['user' => $plain] = $this->addMember($s['tenant']->id, 'AUTONOMOUS_LAWYER');
        // Com "Financeiro" desligado em Meu perfil › Notificações, o aviso de fatura vencida não chega.
        ['user' => $quiet, 'client' => $quietClient] = $this->addMember($s['tenant']->id, 'AUTONOMOUS_LAWYER', ['canAccessFinancial' => true]);
        $quietClient->put('/me/preferences', ['notificationPrefs' => ['inApp' => ['financial' => false]]])->assertOk();
        $bill = $s['client']->post('/financial/bills', ['clientId' => $s['contact']->id, 'honoraryIds' => [$s['hons'][0]['id']], 'dueDate' => BillingUtil::addMonthsIso(self::today(), -1)])->json();
        $notDue = $s['client']->post('/financial/bills', ['clientId' => $s['contact']->id, 'honoraryIds' => [$s['hons'][1]['id']], 'dueDate' => self::today()])->json();
        $result = Ctx::runAsTenant($s['tenant']->id, fn () => app(BillsService::class)->markOverdue());
        $this->assertGreaterThanOrEqual(1, $result['overdue']);
        $this->assertSame(0, $result['failed']);
        $s['client']->get("/financial/bills/{$bill['id']}")->assertJsonPath('status', 'OVERDUE')->assertJsonPath('statusLabel', 'Vencida');
        $s['client']->get("/financial/bills/{$notDue['id']}")->assertJsonPath('status', 'OPEN');
        $alert = Alert::admin()->where('userId', $fin->id)->where('category', 'FINANCIAL')->where('title', "Fatura nº {$bill['number']} vencida")->first();
        $this->assertNotNull($alert);
        $this->assertSame($s['tenant']->id, $alert->tenantId);
        $this->assertSame("/app/financial/bills?bill={$bill['id']}", $alert->link);
        $this->assertSame("{$s['contact']->name} — R$\u{00A0}938,50", $alert->body);
        $this->assertSame(1, Alert::admin()->where('userId', $s['user']->id)->where('category', 'FINANCIAL')->count());
        $this->assertSame(0, Alert::admin()->where('userId', $plain->id)->count());
        $this->assertSame(0, Alert::admin()->where('userId', $quiet->id)->where('category', 'FINANCIAL')->count());
        // Reabrir uma fatura paga com vencimento passado volta para Vencida.
        $s['client']->post("/financial/bills/{$bill['id']}/mark-paid", ['date' => self::today()])->assertJsonPath('status', 'PAID');
        $s['client']->post("/financial/bills/{$bill['id']}/reopen")->assertJsonPath('status', 'OVERDUE');
        // Nova rodada não repete o alerta de quem já está vencida.
        app(BillsService::class)->markOverdue();
        $this->assertSame(1, Alert::admin()->where('userId', $fin->id)->where('category', 'FINANCIAL')->count());
    }

    public function test_crons_isolam_a_falha_de_um_escritorio(): void
    {
        $crons = array_column(app(JobsService::class)->listCrons(), 'pattern', 'name');
        $this->assertSame(['0 1 * * *', '0 8 * * *'], [$crons['financial.recurring'], $crons['bills.overdue']]);

        // bills.overdue: falha do escritório A não deixa as faturas do B em aberto.
        $a = $this->billable();
        $b = $this->billable();
        $due = BillingUtil::addMonthsIso(self::today(), -1);
        $billA = $a['client']->post('/financial/bills', ['clientId' => $a['contact']->id, 'honoraryIds' => [$a['hons'][0]['id']], 'dueDate' => $due])->json('id');
        $billB = $b['client']->post('/financial/bills', ['clientId' => $b['contact']->id, 'honoraryIds' => [$b['hons'][0]['id']], 'dueDate' => $due])->json('id');
        // financial.recurring: grupo com erro persistente não bloqueia os seguintes.
        $series = static fn (array $o) => $o['client']->post('/financial/entries', ['direction' => 'OUT', 'dueDate' => '2026-01-10', 'counterpartId' => $o['contact']->id, 'description' => 'Série', 'value' => '1', 'categoryId' => self::cat($o, 'Aluguel')['id'], 'accountId' => $o['defaultAccount']['id'], 'recurringMonthly' => true])->json('recurrenceGroupId');
        $groupA = $series($a);
        $groupB = $series($b);
        $failing = $a['tenant']->id;
        $armed = true;
        Db::app()->beforeExecuting(static function (string $query) use ($failing, &$armed) {
            if ($armed && Ctx::get()->tenantId === $failing && (str_starts_with($query, 'update "Bill"') || str_starts_with($query, 'insert into "FinancialEntry"'))) {
                throw new \RuntimeException('falha injetada');
            }
        });
        try {
            $overdue = app(JobsService::class)->runNow('bills.overdue');
            $recurring = app(EntriesService::class)->extendRecurring(Carbon::parse('2027-06-15T12:00:00Z'));
        } finally {
            $armed = false;
        }
        $this->assertSame(1, $overdue['failed']);
        $this->assertGreaterThanOrEqual(2, $overdue['overdue']);
        $this->assertSame('OPEN', Bill::admin()->find($billA)->status);
        $this->assertSame('OVERDUE', Bill::admin()->find($billB)->status);
        $this->assertSame(1, $recurring['failed']);
        $this->assertGreaterThanOrEqual(17, $recurring['created']);
        $count = static fn (string $group) => FinancialEntry::admin()->where('recurrenceGroupId', $group)->count();
        // 2026-01-10 + 12 ocorrências; horizonte 2028-05-15: 2027-01 .. 2028-05 são mais 17.
        $this->assertSame([12, 29], [$count($groupA), $count($groupB)]);
        // Sem a falha, a rodada seguinte alcança o escritório A.
        $this->assertSame(0, app(JobsService::class)->runNow('bills.overdue')['failed']);
        $this->assertSame('OVERDUE', Bill::admin()->find($billA)->status);
        $again = app(EntriesService::class)->extendRecurring(Carbon::parse('2027-06-15T12:00:00Z'));
        $this->assertSame(0, $again['failed']);
        $this->assertGreaterThanOrEqual(17, $again['created']);
        $this->assertSame(29, $count($groupA));
    }

    public function test_permissao_sem_financial_access_e_isolamento_entre_escritorios(): void
    {
        $s = $this->billable();
        $today = self::today();
        $bill = $s['client']->post('/financial/bills', ['clientId' => $s['contact']->id, 'honoraryIds' => [$s['hons'][0]['id']], 'dueDate' => $today])->json();
        ['client' => $plain] = $this->addMember($s['tenant']->id, 'COORDINATOR', ['canAccessHonoraries' => true]);
        foreach (['/financial/entries', '/financial/accounts', '/financial/categories', '/financial/cost-centers', '/financial/to-bill', '/financial/cash-flow', '/financial/cash-flow/export', '/financial/bills', "/financial/bills/{$bill['id']}", "/financial/bills/{$bill['id']}/pdf"] as $path) {
            $this->assertSame(403, $plain->get($path)->getStatusCode(), $path);
        }
        $plain->post('/financial/transfers', [])->assertStatus(403);
        $plain->post('/financial/bills', [])->assertStatus(403);
        ['client' => $other] = $this->office();
        $other->get("/financial/bills/{$bill['id']}")->assertStatus(404);
        $other->get("/financial/bills/{$bill['id']}/pdf")->assertStatus(404);
        $other->post("/financial/bills/{$bill['id']}/mark-paid", ['date' => $today])->assertStatus(404);
        $other->post("/financial/bills/{$bill['id']}/cancel")->assertStatus(404);
        $other->post("/financial/bills/{$bill['id']}/reopen")->assertStatus(404);
        $other->get("/financial/entries/{$bill['entryId']}")->assertStatus(404);
        $other->put("/financial/entries/{$bill['entryId']}", ['description' => 'x'])->assertStatus(404);
        $other->get("/financial/accounts/{$s['defaultAccount']['id']}")->assertStatus(404);
        $other->get("/financial/to-bill/{$s['contact']->id}")->assertStatus(404);
        $other->post('/financial/bills', ['clientId' => $s['contact']->id, 'honoraryIds' => [$s['hons'][1]['id']], 'dueDate' => $today])->assertStatus(422);
        $this->assertSame(0, $other->get('/financial/bills')->json('count'));
        $this->assertSame(0, $other->get('/financial/entries')->json('total'));
        // Itens de outro cliente do mesmo escritório não entram na fatura.
        $second = Contact::admin()->create(['tenantId' => $s['tenant']->id, 'kind' => 'PERSON', 'isClient' => true, 'name' => 'Outro '.self::uid(), 'createdById' => $s['user']->id]);
        $s['client']->post('/financial/bills', ['clientId' => $second->id, 'honoraryIds' => [$s['hons'][1]['id']], 'dueDate' => $today])->assertStatus(409)->assertJsonPath('error.code', 'BILL_ITEMS_UNAVAILABLE');
        $this->assertSame('0.00', $s['client']->post('/financial/bills/preview', ['clientId' => $second->id, 'honoraryIds' => [$s['hons'][1]['id']]])->json('gross'));
    }
}
