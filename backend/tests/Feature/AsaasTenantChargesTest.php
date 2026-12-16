<?php

namespace Tests\Feature;

use App\Models\Contact;
use App\Models\FinancialAccount;
use App\Models\FinancialCategory;
use App\Models\FinancialEntry;
use App\Models\ProviderCharge;
use App\Models\ProviderCustomerLink;
use App\Modules\Asaas\AsaasService;
use App\Modules\Asaas\Schemas;
use App\Modules\Charges\ChargeProviderRegistry;
use App\Modules\Charges\ProviderChargeMirrorService;
use Illuminate\Http\Client\Request as HttpRequest;
use Illuminate\Support\Carbon;
use Illuminate\Support\Facades\Http;
use Tests\TestCase;

/** Porte de apps/api/test/tenant-charges.api.test.ts: Financeiro › Cobranças em modo simulado. */
class AsaasTenantChargesTest extends TestCase
{
    use AsaasFixtures;

    private function setupOffice(bool $credential = true): array
    {
        $t = $this->office();
        $t['doc'] = self::cpf();
        $t['contact'] = Contact::admin()->create(['tenantId' => $t['tenant']->id, 'kind' => 'PERSON', 'isClient' => true, 'name' => 'Maria '.self::uid(), 'documents' => ['cpf' => $t['doc']], 'emails' => [['type' => 'PERSONAL', 'address' => 'maria-'.self::uid().'@teste.local']], 'createdById' => $t['user']->id]);
        if ($credential) {
            $this->connectSimulated($t);
        }

        return $t;
    }

    private static function base(string $accountId, string $contactId, array $extra = []): array
    {
        return array_merge(['accountId' => $accountId, 'contactId' => $contactId, 'billingType' => 'BOLETO', 'value' => '150.00', 'dueDate' => self::addDays(self::todaySP(), 5), 'interestPct' => 2, 'fine' => ['type' => 'PERCENTAGE', 'value' => 2], 'discount' => ['type' => 'PERCENTAGE', 'value' => 0, 'dueDateLimitDays' => 0], 'description' => 'Honorários de consulta'], $extra);
    }

    private static function q(array $t, array $params = []): string
    {
        return http_build_query(['accountId' => $t['account']->id] + $params);
    }

    public function test_sem_conta_credenciada_422(): void
    {
        $t = $this->setupOffice(false);
        $r = $t['client']->get('/financial/charges/summary?'.self::q($t));
        $r->assertStatus(422);
        $this->assertSame('ACCOUNT_NOT_CREDENTIALED', $r->json('error.code'));
    }

    public function test_cria_cobranca_e_parcelamento_lista_filtra_ordena_e_resume(): void
    {
        $t = $this->setupOffice();
        $c = $t['client'];
        $one = $c->post('/financial/charges', self::base($t['account']->id, $t['contact']->id));
        $one->assertStatus(201);
        $this->assertSame($t['contact']->name, $one->json('customerName'));
        foreach (['value' => '150.00', 'status' => 'PENDING', 'group' => 'PENDING', 'editable' => true, 'removable' => true, 'printable' => true, 'origin' => null, 'source' => 'ORVYA', 'kind' => 'CHARGE'] as $k => $v) {
            $this->assertSame($v, $one->json($k), $k);
        }
        $this->assertSame($one->json('customerId'), ProviderCustomerLink::admin()->where('accountId', $t['account']->id)->where('contactId', $t['contact']->id)->first()?->externalCustomerId);

        $parc = $c->post('/financial/charges', self::base($t['account']->id, $t['contact']->id, ['billingType' => 'PIX', 'value' => '100.00', 'installmentCount' => 3, 'description' => 'Acordo']));
        $parc->assertStatus(201);
        $this->assertSame(1, $parc->json('installmentNumber'));

        $list = $c->get('/financial/charges?'.self::q($t, ['sort' => 'value', 'dir' => 'asc']));
        $list->assertStatus(200);
        $this->assertSame(4, $list->json('total'));
        $this->assertSame(4, $list->json('existing'));
        $this->assertSame('250.00', $list->json('totalValue'));
        $this->assertSame(['33.33', '33.33', '33.34', '150.00'], array_column($list->json('items'), 'value'));
        $this->assertMatchesRegularExpression('/@teste\.local$/', $list->json('items.0.customerEmail'));

        $this->assertSame(3, $c->get('/financial/charges?'.self::q($t, ['billingType' => 'PIX']))->json('total'));
        $this->assertSame(4, $c->get('/financial/charges?'.self::q($t, ['q' => mb_strtoupper(mb_substr($t['contact']->name, 0, 8))]))->json('total'));
        $none = $c->get('/financial/charges?'.self::q($t, ['q' => 'inexistente-xyz']));
        $this->assertSame(0, $none->json('total'));
        $this->assertSame(4, $none->json('existing'));
        $this->assertCount(1, $c->get('/financial/charges?'.self::q($t, ['page' => 2, 'pageSize' => 3]))->json('items'));

        $summary = $c->get('/financial/charges/summary?'.self::q($t));
        $summary->assertStatus(200);
        $pending = $summary->json('groups.PENDING');
        $this->assertSame(['250.00', 4, 1, 1], [$pending['value'], $pending['count'], $pending['customers'], $pending['share']]);
        $this->assertSame(['0.00', 0], [$summary->json('groups.RECEIVED.value'), $summary->json('groups.RECEIVED.count')]);
        $this->assertArrayNotHasKey('slipHosts', $summary->json('capabilities'));
        $today = self::todaySP();
        $this->assertSame(2, $c->get('/financial/charges/summary?'.self::q($t, ['from' => self::addDays($today, 4), 'to' => self::addDays($today, 6)]))->json('groups.PENDING.count'));
    }

    /** Data de emissão de uma cobrança do gateway simulado (o simulador sempre emite com a data de hoje). */
    private function backdate(array $t, string $paymentId, string $day): void
    {
        $gw = app(ChargeProviderRegistry::class)->forAccount($t['account']->fresh());
        $payment = (new \ReflectionMethod($gw, 'read'))->invoke($gw, 'payment', $paymentId);
        (new \ReflectionMethod($gw, 'write'))->invoke($gw, 'payment', $paymentId, array_merge($payment, ['dateCreated' => $day]));
    }

    public function test_lista_ordena_por_emissao_e_informa_as_ordenacoes_aceitas(): void
    {
        $t = $this->setupOffice();
        $c = $t['client'];
        $this->assertContains('created', $c->get("/financial/accounts/{$t['account']->id}/charge-provider")->json('listSorts'));
        $old = $c->post('/financial/charges', self::base($t['account']->id, $t['contact']->id, ['description' => 'Emitida antes']))->assertStatus(201)->json('id');
        $agreement = $c->post('/financial/charges', self::base($t['account']->id, $t['contact']->id, ['billingType' => 'PIX', 'value' => '100.00', 'installmentCount' => 2, 'description' => 'Acordo']))->assertStatus(201);
        $recent = $c->post('/financial/charges', self::base($t['account']->id, $t['contact']->id, ['description' => 'Emitida agora']))->assertStatus(201)->json('id');
        $today = self::todaySP();
        $this->backdate($t, $old, self::addDays($today, -10));
        // Antes da primeira listagem, que guarda as cobranças em cache.
        $gw = app(ChargeProviderRegistry::class)->forAccount($t['account']->fresh());
        $parcels = array_values(array_filter($gw->listPayments([]), static fn ($p) => ($p['installment'] ?? null) === $agreement->json('installment')));
        $this->assertCount(2, $parcels);
        foreach ($parcels as $p) {
            $this->backdate($t, $p['id'], self::addDays($today, -5));
        }

        $desc = $c->get('/financial/charges?'.self::q($t, ['sort' => 'created', 'dir' => 'desc']));
        $desc->assertStatus(200);
        $ids = array_column($desc->json('items'), 'id');
        $this->assertSame($recent, $ids[0]);
        $this->assertSame($old, $ids[3]);
        $this->assertEqualsCanonicalizing(array_column($parcels, 'id'), array_slice($ids, 1, 2));
        $asc = array_column($c->get('/financial/charges?'.self::q($t, ['sort' => 'created', 'dir' => 'asc']))->json('items'), 'id');
        $this->assertSame([$old, $recent], [$asc[0], $asc[3]]);
        $c->get('/financial/charges?'.self::q($t, ['sort' => 'emissao']))->assertStatus(422);
    }

    private function twin(array $t, string $name = 'Maria duplicada'): Contact
    {
        return Contact::admin()->create(['tenantId' => $t['tenant']->id, 'kind' => 'PERSON', 'name' => $name.' '.self::uid(), 'documents' => ['cpf' => $t['doc']], 'createdById' => $t['user']->id]);
    }

    public function test_asaas_vincula_o_cliente_criado_no_provedor_com_duplicidade_e_um_cliente_por_contato(): void
    {
        $t = $this->setupOffice();
        $client = $t['client'];
        $a = $t['account']->id;
        // Emitida pelo Orvya: o contato já tem cliente nesta conta.
        $client->post('/financial/charges', self::base($a, $t['contact']->id))->assertStatus(201);
        // Cliente e cobrança criados direto no Asaas, com o CPF de dois contatos.
        $gw = app(ChargeProviderRegistry::class)->forAccount($t['account']->fresh());
        $customer = $gw->createCustomer(['name' => 'Maria no Asaas', 'cpfCnpj' => $t['doc'], 'email' => 'maria.asaas@teste.local']);
        $outside = $gw->createPayment(['customer' => $customer['id'], 'billingType' => 'PIX', 'value' => 80, 'dueDate' => self::addDays(self::todaySP(), 3), 'description' => 'Emitida no Asaas']);
        $twin = $this->twin($t);

        $cand = $client->get("/financial/charges/{$outside['id']}/contact?accountId=$a")->assertStatus(200);
        $this->assertTrue($cand->json('duplicate'));
        $this->assertSame([$t['contact']->id, $twin->id], array_column($cand->json('candidates'), 'id'));
        $this->assertSame(['Maria no Asaas', $t['doc'], 'maria.asaas@teste.local'], [$cand->json('payer.name'), $cand->json('payer.document'), $cand->json('payer.email')]);
        $this->assertNull($cand->json('linked'));

        // O contato que já tem cliente nesta conta não ganha um segundo.
        $client->post("/financial/charges/{$outside['id']}/contact", ['accountId' => $a, 'contactId' => $t['contact']->id])->assertStatus(409)->assertJsonPath('error.code', 'CHARGE_CONTACT_HAS_CUSTOMER');
        $client->post("/financial/charges/{$outside['id']}/contact", ['accountId' => $a, 'contactId' => 'inexistente'])->assertStatus(422);
        $client->post("/financial/charges/{$outside['id']}/contact", ['accountId' => $a, 'contactId' => $twin->id])->assertStatus(200)
            ->assertJsonPath('contact.id', $twin->id)->assertJsonPath('linked', 1);
        $this->assertSame($customer['id'], ProviderCustomerLink::admin()->where('accountId', $a)->where('contactId', $twin->id)->value('externalCustomerId'));
        $row = collect($client->get('/financial/charges?'.self::q($t))->json('items'))->firstWhere('id', $outside['id']);
        $this->assertSame([$twin->id, $twin->name], [$row['contactId'], $row['customerName']]);
        $client->get("/financial/charges/{$outside['id']}/contact?accountId=$a")->assertJsonPath('linked.id', $twin->id);

        // Aba Cobranças do contato: só as dele, com a conta.
        $tab = $client->get("/financial/charges/contacts/{$twin->id}")->assertStatus(200);
        $this->assertSame([$outside['id']], array_column($tab->json('items'), 'id'));
        $this->assertSame([$a, $t['account']->name], [$tab->json('items.0.accountId'), $tab->json('items.0.accountName')]);
        $this->assertCount(1, $client->get("/financial/charges/contacts/{$t['contact']->id}")->json('items'));
        $client->get('/financial/charges/contacts/inexistente')->assertStatus(404);
    }

    public function test_efi_vincula_pagador_duplicado_lembra_o_documento_e_cadastra_o_pagador_sem_duplicar(): void
    {
        $t = $this->setupOffice(false);
        $client = $t['client'];
        $a = $t['account']->id;
        $client->post("/financial/accounts/$a/charge-provider/connect", ['provider' => 'EFI', 'environment' => 'SIMULATED'])->assertStatus(200);
        $account = FinancialAccount::admin()->findOrFail($a);
        $twin = $this->twin($t);
        $mirror = app(ProviderChargeMirrorService::class);
        $pay = fn (string $id, array $extra = []) => $extra + [
            'id' => $id, 'customer' => $t['doc'], 'payer' => ['name' => 'Maria Pagadora', 'document' => $t['doc'], 'email' => 'maria.pagadora@teste.local'],
            'value' => 120, 'billingType' => 'BOLETO', 'status' => 'PENDING', 'dueDate' => self::addDays(self::todaySP(), 10), 'dateCreated' => self::todaySP(), 'externalReference' => null,
        ];
        // Emitidas fora do Orvya, com o CPF de dois contatos: o espelho não vincula sozinho.
        $mirror->upsert($account, [$pay('ext-1'), $pay('ext-2')]);
        $this->assertSame([null, null], ProviderCharge::admin()->where('accountId', $a)->orderBy('externalId')->pluck('contactId')->all());

        $cand = $client->get("/financial/charges/ext-1/contact?accountId=$a")->assertStatus(200);
        $this->assertTrue($cand->json('duplicate'));
        $this->assertSame([$t['contact']->id, $twin->id], array_column($cand->json('candidates'), 'id'));
        $this->assertSame(['Maria Pagadora', $t['doc'], 'maria.pagadora@teste.local'], [$cand->json('payer.name'), $cand->json('payer.document'), $cand->json('payer.email')]);

        // A cobrança e as demais do mesmo pagador vão para o contato escolhido; a escolha vale para as próximas.
        $client->post('/financial/charges/ext-1/contact', ['accountId' => $a, 'contactId' => $twin->id])->assertStatus(200)->assertJsonPath('linked', 2);
        $rows = collect($client->get('/financial/charges?'.self::q($t))->json('items'))->keyBy('id');
        $this->assertSame([$twin->id, $twin->id], [$rows['ext-1']['contactId'], $rows['ext-2']['contactId']]);
        $mirror->upsert($account, [$pay('ext-3')]);
        $this->assertSame($twin->id, ProviderCharge::admin()->where('accountId', $a)->where('externalId', 'ext-3')->value('contactId'));
        $this->assertEqualsCanonicalizing(['ext-1', 'ext-2', 'ext-3'], array_column($client->get("/financial/charges/contacts/{$twin->id}")->assertStatus(200)->json('items'), 'id'));

        // Pagador sem cadastro: o contato nasce com os dados da cobrança e já vinculado; com o CPF cadastrado, recusa.
        $doc = self::cpf();
        $mirror->upsert($account, [$pay('ext-4', ['customer' => $doc, 'payer' => ['name' => 'João Novo', 'document' => $doc, 'email' => 'joao.novo@teste.local']])]);
        $client->get("/financial/charges/ext-4/contact?accountId=$a")->assertStatus(200)->assertJsonPath('candidates', [])->assertJsonPath('duplicate', false);
        $created = $client->post('/financial/charges/ext-4/contact/new', ['accountId' => $a])->assertStatus(201)->assertJsonPath('linked', 1)->assertJsonPath('created', true);
        $contact = Contact::admin()->findOrFail($created->json('contact.id'));
        $this->assertSame(['João Novo', 'PERSON', true, $doc, 'joao.novo@teste.local'], [$contact->name, $contact->kind, $contact->isClient, $contact->documents['cpf'], $contact->emails[0]['address']]);
        $this->assertSame($contact->id, ProviderCharge::admin()->where('accountId', $a)->where('externalId', 'ext-4')->value('contactId'));
        $client->post('/financial/charges/ext-1/contact/new', ['accountId' => $a])->assertStatus(409)->assertJsonPath('error.code', 'CONTACT_DOCUMENT_EXISTS');
        $client->get("/financial/charges/inexistente/contact?accountId=$a")->assertStatus(404);
    }

    public function test_validacoes_de_emissao(): void
    {
        $t = $this->setupOffice();
        $today = self::todaySP();
        $a = $t['account']->id;
        $b = $t['contact']->id;
        $t['client']->post('/financial/charges', self::base($a, $b, ['dueDate' => self::addDays($today, -1)]))->assertStatus(422);
        $t['client']->post('/financial/charges', self::base($a, $b, ['value' => '4.99']))->assertStatus(422);
        $t['client']->post('/financial/charges', self::base($a, $b, ['value' => '12.00', 'installmentCount' => 3]))->assertStatus(422);
        $t['client']->post('/financial/charges', self::base($a, $b, ['fine' => ['type' => 'FIXED', 'value' => 200]]))->assertStatus(422);
        $t['client']->post('/financial/charges', self::base($a, $b, ['billingType' => 'CARNET']))->assertStatus(422);
        $noDoc = Contact::admin()->create(['tenantId' => $t['tenant']->id, 'kind' => 'PERSON', 'name' => 'Sem CPF '.self::uid(), 'documents' => [], 'createdById' => $t['user']->id]);
        $r = $t['client']->post('/financial/charges', self::base($a, $noDoc->id));
        $r->assertStatus(422);
        $this->assertSame('CONTACT_MISSING_DOCUMENT', $r->json('error.code'));
    }

    public function test_edita_e_remove_avulsa_paga_nao_altera_nem_remove_e_lote(): void
    {
        $t = $this->setupOffice();
        $client = $t['client'];
        $today = self::todaySP();
        $a = $t['account']->id;
        $b = $t['contact']->id;
        $c = $client->post('/financial/charges', self::base($a, $b))->assertStatus(201)->json();
        $upd = $client->put("/financial/charges/{$c['id']}", array_merge(self::base($a, $b), ['value' => '180.00', 'dueDate' => self::addDays($today, 10), 'description' => 'Atualizada', 'fine' => ['type' => 'FIXED', 'value' => 5]]));
        $upd->assertStatus(200);
        $this->assertSame(['180.00', self::addDays($today, 10), 'Atualizada', ['value' => 5, 'type' => 'FIXED']], [$upd->json('value'), $upd->json('dueDate'), $upd->json('description'), $upd->json('fine')]);

        Http::fake(['*/v1/pdf/boletos' => Http::response(['pdfBase64' => base64_encode('%PDF-1.7 simulado'), 'failed' => []])]);
        $pdf = $client->get('/financial/charges/boletos?'.self::q($t, ['ids' => $c['id']]));
        $pdf->assertStatus(200);
        $this->assertStringContainsString('application/pdf', $pdf->headers->get('content-type'));
        $this->assertStringContainsString("inline; filename*=UTF-8''boleto-{$c['id']}.pdf", $pdf->headers->get('content-disposition'));
        $this->assertStringStartsWith('%PDF', $pdf->getContent());
        Http::assertSent(static fn (HttpRequest $q) => str_ends_with($q->url(), '/v1/pdf/boletos') && $q['items'][0]['id'] === $c['id'] && $q['items'][0]['simulated']['customer'] === $upd->json('customerName') && strlen($q['items'][0]['simulated']['line']) === 47);

        $csv = $client->get('/financial/charges/export?'.self::q($t));
        $csv->assertStatus(200);
        $this->assertStringContainsString('Atualizada', $csv->getContent());
        $this->assertStringStartsWith("\u{FEFF}Cliente;E-mail;Valor", $csv->getContent());
        $this->assertStringContainsString('cobrancas-'.gmdate('Y-m-d').'.csv', (string) $csv->headers->get('content-disposition'));

        app(AsaasService::class)->simulatedForAccount($a)->simulate($c['id'], 'PAYMENT_RECEIVED');
        $fresh = $client->get('/financial/charges?'.self::q($t, ['fresh' => 'true']))->json('items.0');
        $this->assertSame(['RECEIVED', false, false, false], [$fresh['group'], $fresh['editable'], $fresh['removable'], $fresh['printable']]);
        $client->put("/financial/charges/{$c['id']}", self::base($a, $b))->assertStatus(409);
        $client->del("/financial/charges/{$c['id']}?accountId=$a")->assertStatus(409);

        $x = $client->post('/financial/charges', self::base($a, $b))->json();
        $y = $client->post('/financial/charges', self::base($a, $b))->json();
        $client->del("/financial/charges/{$x['id']}?accountId=$a")->assertStatus(204);
        $bulk = $client->post('/financial/charges/bulk-delete', ['accountId' => $a, 'ids' => [$y['id'], $c['id']]]);
        $bulk->assertStatus(200);
        $this->assertSame(1, $bulk->json('removed'));
        $this->assertSame([$c['id']], array_column($bulk->json('failed'), 'id'));
        $this->assertSame([$c['id']], array_column($client->get('/financial/charges?'.self::q($t))->json('items'), 'id'));
    }

    public function test_aba_meus_traz_o_parcelamento_inteiro_e_o_que_a_pessoa_emitiu_do_lancamento_de_outra(): void
    {
        $t = $this->setupOffice();
        $ana = $this->addMember($t['tenant']->id, 'AUTONOMOUS_LAWYER', ['canAccessFinancial' => true]);
        // Parcelamento em 3 emitido pelo titular: as três parcelas são dele, não só a primeira.
        $t['client']->post('/financial/charges', self::base($t['account']->id, $t['contact']->id, ['billingType' => 'PIX', 'value' => '90.00', 'installmentCount' => 3, 'description' => 'Acordo']))->assertStatus(201);
        // Lançamento criado pelo titular e cobrado pela Ana: a cobrança é de quem emitiu.
        $category = FinancialCategory::admin()->where('tenantId', $t['tenant']->id)->where('allowsEntries', true)->where('name', 'Honorários')->firstOrFail();
        $entry = FinancialEntry::admin()->create(['tenantId' => $t['tenant']->id, 'direction' => 'IN', 'kind' => 'STANDALONE', 'dueDate' => Carbon::parse(self::addDays(self::todaySP(), 3).'T00:00:00Z'), 'description' => 'Honorários', 'value' => '300.00', 'categoryId' => $category->id, 'accountId' => $t['account']->id, 'counterpartId' => $t['contact']->id, 'createdById' => $t['user']->id]);
        $issued = $ana['client']->post("/financial/entries/{$entry->id}/charge", ['billingType' => 'BOLETO'])->assertStatus(201)->json('chargeExternalId');

        $owner = $t['client']->get('/financial/charges?'.self::q($t, ['mine' => 'true', 'sort' => 'value', 'dir' => 'asc']))->assertOk();
        $this->assertSame(['30.00', '30.00', '30.00', '300.00'], array_column($owner->json('items'), 'value'), 'O titular criou o lançamento cobrado');
        $mine = $ana['client']->get('/financial/charges?'.self::q($t, ['mine' => 'true']))->assertOk();
        $this->assertSame([$issued], array_column($mine->json('items'), 'id'));
        $this->assertSame(4, $t['client']->get('/financial/charges?'.self::q($t))->json('total'));
    }

    public function test_cobranca_de_lancamento_nao_e_editavel_aqui_e_remocao_cancela_no_lancamento(): void
    {
        $t = $this->setupOffice();
        $today = self::todaySP();
        $category = FinancialCategory::admin()->where('tenantId', $t['tenant']->id)->where('allowsEntries', true)->where('name', 'Honorários')->firstOrFail();
        $entry = FinancialEntry::admin()->create(['tenantId' => $t['tenant']->id, 'direction' => 'IN', 'kind' => 'STANDALONE', 'dueDate' => Carbon::parse(self::addDays($today, 3).'T00:00:00Z'), 'description' => 'Honorários', 'value' => '300.00', 'categoryId' => $category->id, 'accountId' => $t['account']->id, 'counterpartId' => $t['contact']->id, 'createdById' => $t['user']->id]);
        $t['client']->post("/financial/entries/{$entry->id}/charge", ['billingType' => 'BOLETO'])->assertStatus(201);
        $row = $t['client']->get('/financial/charges?'.self::q($t))->json('items.0');
        $this->assertSame(['entry', false, true], [$row['origin'], $row['editable'], $row['removable']]);
        $edit = $t['client']->put("/financial/charges/{$row['id']}", self::base($t['account']->id, $t['contact']->id));
        $edit->assertStatus(422);
        $this->assertSame('CHARGE_LINKED', $edit->json('error.code'));
        $t['client']->del("/financial/charges/{$row['id']}?accountId={$t['account']->id}")->assertStatus(204);
        $this->assertSame('CANCELED', FinancialEntry::admin()->findOrFail($entry->id)->chargeStatus);
    }

    public function test_nota_fiscal_servicos_emissao_duplicidade_e_status_na_listagem(): void
    {
        $t = $this->setupOffice();
        $client = $t['client'];
        $c = $client->post('/financial/charges', self::base($t['account']->id, $t['contact']->id))->json();
        $services = $client->get('/financial/charges/municipal-services?'.self::q($t, ['q' => 'advocacia']));
        $services->assertStatus(200);
        $this->assertStringContainsString('Advocacia', $services->json('0.description'));
        $view = $client->get("/financial/charges/{$c['id']}/invoice?".self::q($t));
        $this->assertNull($view->json('invoice'));
        $this->assertTrue($view->json('canIssue'));
        $this->assertSame(['150.00', 'Honorários de consulta'], [$view->json('defaults.value'), $view->json('defaults.serviceDescription')]);
        $body = ['accountId' => $t['account']->id, 'serviceDescription' => 'Honorários advocatícios', 'observations' => '', 'value' => '150.00', 'deductions' => '0', 'effectiveDate' => self::todaySP(), 'municipalServiceId' => $services->json('0.id'), 'municipalServiceName' => $services->json('0.description'), 'taxes' => ['retainIss' => false, 'iss' => 5, 'pis' => 0, 'cofins' => 0, 'csll' => 0, 'inss' => 0, 'ir' => 0]];
        $nf = $client->post("/financial/charges/{$c['id']}/invoice", $body);
        $nf->assertStatus(201);
        $this->assertSame('AUTHORIZED', $nf->json('status'));
        $client->post("/financial/charges/{$c['id']}/invoice", $body)->assertStatus(409);
        $this->assertSame('AUTHORIZED', $client->get('/financial/charges?'.self::q($t))->json('items.0.invoice.status'));
    }

    public function test_isolamento_conta_de_outro_escritorio_404(): void
    {
        $a = $this->setupOffice();
        $b = $this->setupOffice();
        $c = $a['client']->post('/financial/charges', self::base($a['account']->id, $a['contact']->id))->json();
        $b['client']->get('/financial/charges?'.self::q($a))->assertStatus(404);
        $b['client']->del("/financial/charges/{$c['id']}?accountId={$a['account']->id}")->assertStatus(404);
        $b['client']->post('/financial/charges', self::base($a['account']->id, $b['contact']->id))->assertStatus(404);
    }

    public function test_recursos_do_painel_do_provedor_nao_existem_no_asaas(): void
    {
        $t = $this->setupOffice();
        $c = $t['client']->post('/financial/charges', self::base($t['account']->id, $t['contact']->id))->json();
        $a = $t['account']->id;
        foreach ([
            $t['client']->get("/financial/charges/{$c['id']}/detail?accountId=$a"),
            $t['client']->get("/financial/charges/carnets/x?accountId=$a"),
            $t['client']->post("/financial/charges/{$c['id']}/settle", ['accountId' => $a]),
            $t['client']->post("/financial/charges/{$c['id']}/notes", ['accountId' => $a, 'description' => 'x']),
            $t['client']->post("/financial/charges/{$c['id']}/resend", ['accountId' => $a, 'email' => 'x@teste.local']),
            $t['client']->post('/financial/charges/sync', ['accountId' => $a]),
        ] as $r) {
            $r->assertStatus(422);
            $this->assertSame('CHARGE_UNSUPPORTED', $r->json('error.code'));
        }
        $status = $t['client']->get("/financial/charges/sync?accountId=$a");
        $status->assertStatus(200);
        $this->assertFalse($status->json('supported'));
    }

    public function test_due_date_exige_data_futura_e_nao_vai_para_paga(): void
    {
        $t = $this->setupOffice();
        $c = $t['client']->post('/financial/charges', self::base($t['account']->id, $t['contact']->id))->json();
        $r = $t['client']->post("/financial/charges/{$c['id']}/due-date", ['accountId' => $t['account']->id, 'dueDate' => self::todaySP()]);
        $r->assertStatus(422);
        $this->assertSame('dueDate', $r->json('error.details.fieldErrors.0.path'));
    }

    public function test_boletos_sem_nenhum_disponivel_e_lista_com_falhas(): void
    {
        $t = $this->setupOffice();
        $r = $t['client']->get('/financial/charges/boletos?'.self::q($t, ['ids' => 'sim_pay_inexistente']));
        $r->assertStatus(422);
        $this->assertSame('BOLETO_UNAVAILABLE', $r->json('error.code'));
        Http::assertNothingSent();
        $c = $t['client']->post('/financial/charges', self::base($t['account']->id, $t['contact']->id))->json();
        Http::fake(['*/v1/pdf/boletos' => Http::response(['pdfBase64' => base64_encode('%PDF'), 'failed' => []])]);
        $ok = $t['client']->get('/financial/charges/boletos?'.self::q($t, ['ids' => "sim_pay_x,{$c['id']}"]));
        $ok->assertStatus(200);
        $this->assertSame('sim_pay_x', $ok->headers->get('X-Boletos-Indisponiveis'));
        $this->assertStringContainsString('filename*=UTF-8\'\'boletos.pdf', $ok->headers->get('content-disposition'));
        $t['client']->get('/financial/charges/boletos?'.self::q($t))->assertStatus(422);
    }

    public function test_boletos_reais_so_baixam_do_host_do_provedor(): void
    {
        $t = $this->setupOffice(false);
        $svc = app(AsaasService::class);
        FinancialAccount::admin()->where('id', $t['account']->id)->update(['chargeEnabled' => true, 'chargeProvider' => 'ASAAS', 'chargeEnvironment' => 'SANDBOX', 'chargeCredentialsEnc' => $svc->encryptAccountKey($t['account']->id, $t['tenant']->id, '$aact_hmlg_k')]);
        Http::fake(static function (HttpRequest $q) {
            $url = $q->url();

            return match (true) {
                str_contains($url, '/payments/pay_ok') => Http::response(['id' => 'pay_ok', 'status' => 'PENDING', 'value' => 10, 'dueDate' => '2026-12-01', 'bankSlipUrl' => 'https://www.asaas.com/b/pdf/ok']),
                str_contains($url, '/payments/pay_evil') => Http::response(['id' => 'pay_evil', 'status' => 'PENDING', 'value' => 10, 'dueDate' => '2026-12-01', 'bankSlipUrl' => 'https://evil.example/b.pdf']),
                str_contains($url, '/b/pdf/ok') => Http::response('%PDF-1.7 real', 200),
                str_ends_with($url, '/v1/pdf/boletos') => Http::response(['pdfBase64' => base64_encode('%PDF juntado'), 'failed' => []]),
                default => Http::response('nao esperado', 500),
            };
        });
        $r = $t['client']->get('/financial/charges/boletos?'.self::q($t, ['ids' => 'pay_ok,pay_evil']));
        $r->assertStatus(200);
        $this->assertSame('pay_evil', $r->headers->get('X-Boletos-Indisponiveis'));
        Http::assertNotSent(static fn (HttpRequest $q) => str_contains($q->url(), 'evil.example'));
        Http::assertSent(static fn (HttpRequest $q) => str_ends_with($q->url(), '/v1/pdf/boletos') && $q['items'][0]['pdfBase64'] === base64_encode('%PDF-1.7 real'));
    }

    public function test_efi_simulada_credencia_troca_bloqueada_e_carne_em_uma_linha(): void
    {
        $t = $this->setupOffice(false);
        $client = $t['client'];
        $a = $t['account']->id;
        $conn = $client->post("/financial/accounts/$a/charge-provider/connect", ['provider' => 'EFI', 'environment' => 'SIMULATED']);
        $conn->assertStatus(200);
        $this->assertSame(['EFI', 'ACTIVE'], [$conn->json('provider'), $conn->json('webhook.status')]);
        $this->assertStringEndsWith('…', $conn->json('webhookUrl'));
        $this->assertSame('CHARGE_PROVIDER_IN_USE', $client->post("/financial/accounts/$a/asaas/connect", ['environment' => 'SIMULATED'])->assertStatus(409)->json('error.code'));
        $this->assertSame('ACTIVE', $client->post("/financial/accounts/$a/charge-provider/webhook/verify")->assertStatus(200)->json('status'));
        $this->assertTrue($client->post("/financial/accounts/$a/charge-provider/webhook/verify")->json('notApplicable'));

        $client->post('/financial/charges', self::base($a, $t['contact']->id, ['billingType' => 'CARNET', 'value' => '90.00', 'installmentCount' => 3, 'description' => 'Plano']))->assertStatus(201);
        $list = $client->get('/financial/charges?'.self::q($t));
        $list->assertStatus(200);
        $this->assertSame(1, $list->json('total'));
        $row = $list->json('items.0');
        $this->assertSame('CARNET', $row['kind']);
        $this->assertSame('90.00', $row['value']);
        $this->assertSame(3, $row['carnet']['parcels']);
        $this->assertSame($t['contact']->name, $row['customerName']);
        $carnetId = $row['carnet']['id'];

        $carnet = $client->get("/financial/charges/carnets/$carnetId?accountId=$a");
        $carnet->assertStatus(200);
        $this->assertSame([3, 'UP_TO_DATE', 'EFI'], [$carnet->json('parcelsCount'), $carnet->json('status'), $carnet->json('provider')]);
        $client->post("/financial/charges/carnets/$carnetId/notes", ['accountId' => $a, 'description' => 'Anotação'])->assertStatus(200);
        $this->assertTrue($client->post("/financial/charges/carnets/$carnetId/resend", ['accountId' => $a, 'email' => 'cli@teste.local'])->assertStatus(200)->json('sent'));

        $parcelId = $carnet->json('parcels.0.id');
        $client->get("/financial/charges/$parcelId/detail?accountId=$a")->assertStatus(200)->assertJsonPath('charge.id', $parcelId);
        $due = self::addDays(self::todaySP(), 40);
        $this->assertSame($due, $client->post("/financial/charges/$parcelId/due-date", ['accountId' => $a, 'dueDate' => $due])->assertStatus(200)->json('charge.dueDate'));
        $this->assertSame('RECEIVED', $client->post("/financial/charges/$parcelId/settle", ['accountId' => $a])->assertStatus(200)->json('charge.group'));

        $status = $client->get("/financial/charges/sync?accountId=$a")->assertStatus(200);
        $this->assertTrue($status->json('supported'));
        $this->assertSame(['supported' => true], array_intersect_key($client->post('/financial/charges/sync', ['accountId' => $a])->assertStatus(200)->json(), ['supported' => true]));

        // Uma parcela já foi paga: entre as não canceladas todas estão pagas, então o carnê fecha como PAID (regra do original).
        $canceled = $client->post("/financial/charges/carnets/$carnetId/cancel", ['accountId' => $a])->assertStatus(200);
        $this->assertSame('PAID', $canceled->json('status'));
        $this->assertSame(2, count(array_filter(array_column($canceled->json('parcels'), 'canceled'))));
    }

    public function test_schemas_expostos_a_relatorios(): void
    {
        $q = Schemas::chargeListQuery()->parse(['accountId' => 'x', 'page' => 1, 'pageSize' => 1]);
        $this->assertSame(['x', 1, 1, false, 'dueDate', 'desc'], [$q['accountId'], $q['page'], $q['pageSize'], $q['fresh'], $q['sort'], $q['dir']]);
        $this->assertArrayNotHasKey('billingType', Schemas::chargeListQuery()->parse(['accountId' => 'x', 'billingType' => '']));
    }
}
