<?php

namespace Tests\Feature;

use App\Core\Support\Crypto;
use App\Models\AcquisitionVisitor;
use App\Models\ConversionOutbox;
use App\Models\PlatformInvoice;
use App\Models\Tenant;
use App\Modules\Acquisition\AcquisitionService;
use App\Modules\Subscription\BillingUtil;
use Illuminate\Http\Client\Request as HttpRequest;
use Illuminate\Http\Request;
use Illuminate\Support\Carbon;
use Illuminate\Support\Facades\Http;
use Illuminate\Support\Str;
use Tests\TestCase;

require_once __DIR__.'/PlanosFixtures.php';

/** Origem do cadastro e conversões (acquisition.api.test.ts e o tratamento de consentimento). */
class AcquisitionTest extends TestCase
{
    use PlanosFixtures;

    private function postPublico(array $body, ?string $cookie = null, string $path = '/public/acquisition')
    {
        $csrf = 'csrf-'.self::uid();

        return $this->call('POST', "/api/v1$path", [], array_filter(['orvya_csrf' => $csrf, 'orvya_acquisition' => $cookie]), [], ['HTTP_ACCEPT' => 'application/json', 'HTTP_X_CSRF_TOKEN' => $csrf, 'CONTENT_TYPE' => 'application/json'], json_encode($body));
    }

    private function visitante(array $consent = ['analytics' => true, 'marketing' => true]): array
    {
        $r = $this->postPublico(['consent' => $consent, 'touch' => ['landing' => 'http://localhost:8089/planos?private=1', 'utm_source' => 'instagram', 'utm_campaign' => 'novembro', 'fbc' => 'fb.1.1794182400000.synthetic'], 'intent' => ['plan' => 'VIP', 'cycle' => 'YEARLY']]);
        $r->assertStatus(201);
        $cookie = collect($r->headers->getCookies())->firstWhere(fn ($c) => $c->getName() === 'orvya_acquisition');
        $this->assertNotNull($cookie);
        $id = json_decode(Crypto::decrypt($cookie->getValue()), true)['id'];

        return ['cookie' => $cookie->getValue(), 'id' => $id, 'response' => $r];
    }

    public function test_consentimento_grava_visitante_e_higieniza_a_url(): void
    {
        ['id' => $id, 'cookie' => $cookie, 'response' => $r] = $this->visitante();
        $this->assertTrue($r->json('decided'));
        $this->assertSame(hash('sha256', $id), $r->json('externalId'));
        $this->assertSame(['plan' => 'VIP', 'cycle' => 'YEARLY'], $r->json('intent'));
        $v = AcquisitionVisitor::admin()->findOrFail($id);
        $this->assertSame('http://localhost:8089/planos', $v->context['first']['landing']);
        $this->assertSame('instagram', $v->context['first']['utm_source']);
        $this->assertSame('fb.1.1794182400000.synthetic', $v->context['last']['fbc']);
        $get = $this->call('GET', '/api/v1/public/acquisition', [], ['orvya_acquisition' => $cookie], [], ['HTTP_ACCEPT' => 'application/json']);
        $get->assertOk();
        $this->assertStringContainsString('no-store', $get->headers->get('Cache-Control'));
        $this->assertTrue($get->json('consent.marketing'));
    }

    public function test_sem_cookie_nao_ha_visitante_e_validacao_recusa_campos(): void
    {
        $get = $this->call('GET', '/api/v1/public/acquisition', [], [], [], ['HTTP_ACCEPT' => 'application/json']);
        $get->assertOk();
        $this->assertSame('', $get->getContent());
        $this->postPublico(['consent' => ['analytics' => true]])->assertStatus(422);
        $this->postPublico(['consent' => ['analytics' => true, 'marketing' => true], 'touch' => ['landing' => 'x', 'fbc' => 'fb.invalid']])->assertStatus(422);
    }

    public function test_consentimento_recusado_nao_guarda_origem_nem_coorte(): void
    {
        ['id' => $id, 'cookie' => $cookie] = $this->visitante(['analytics' => false, 'marketing' => false]);
        $this->assertNull(AcquisitionVisitor::admin()->findOrFail($id)->context);
        $this->postPublico(['stage' => 'START'], $cookie, '/public/acquisition/stage')->assertStatus(201);
        $v = AcquisitionVisitor::admin()->findOrFail($id);
        $this->assertNull($v->signupStartedAt);
        $this->assertSame([], $v->stages);
    }

    public function test_estagio_registra_uma_unica_vez(): void
    {
        ['id' => $id, 'cookie' => $cookie] = $this->visitante();
        foreach ([1, 2] as $_) {
            $this->postPublico(['stage' => 'START'], $cookie, '/public/acquisition/stage')->assertStatus(201);
        }
        $v = AcquisitionVisitor::admin()->findOrFail($id);
        $this->assertSame(['START'], $v->stages);
        $this->assertNotNull($v->signupStartedAt);
        $this->postPublico(['stage' => 'ARBITRARIO'], $cookie, '/public/acquisition/stage')->assertStatus(422);
    }

    public function test_cookie_adulterado_ou_vencido_nao_identifica(): void
    {
        $req = fn (?string $v) => Request::create('/', 'GET', [], $v === null ? [] : ['orvya_acquisition' => $v]);
        $this->assertNull(AcquisitionService::acquisitionVisitorId($req(null)));
        $this->assertNull(AcquisitionService::acquisitionVisitorId($req('lixo')));
        $this->assertNull(AcquisitionService::acquisitionVisitorId($req(Crypto::encrypt(json_encode(['id' => (string) Str::uuid(), 'expires' => 1])))));
        $id = (string) Str::uuid();
        $this->assertSame($id, AcquisitionService::acquisitionVisitorId($req(Crypto::encrypt(json_encode(['id' => $id, 'expires' => (time() + 60) * 1000])))));
    }

    /** @return array{0: array, 1: AcquisitionVisitor} */
    private function escritorioRegistrado(array $consent = ['analytics' => true, 'marketing' => true]): array
    {
        ['id' => $id] = $this->visitante($consent);
        $t = $this->trial();
        $tenant = $this->tenantRow($t);
        \App\Core\Database\Db::adminTx(static fn () => AcquisitionService::recordRegistration($tenant, $id));

        return [$t, AcquisitionVisitor::admin()->findOrFail($id)];
    }

    public function test_registro_grava_origem_e_conversoes(): void
    {
        [$t, $v] = $this->escritorioRegistrado();
        $tenant = $this->tenantRow($t);
        $this->assertSame('instagram', $tenant->acquisition['first']['utm_source']);
        $this->assertSame(['plan' => 'VIP', 'cycle' => 'YEARLY'], $tenant->acquisitionIntent);
        $this->assertContains('COMPLETE', $v->stages);
        $eventos = ConversionOutbox::admin()->where('tenantId', $tenant->id)->orderBy('eventName')->pluck('status', 'eventName')->all();
        $this->assertSame(['CompleteRegistration' => 'PENDING', 'StartTrial' => 'PENDING'], $eventos);
        $intent = $t['client']->get('/acquisition/intent');
        $intent->assertOk();
        $this->assertTrue($intent->json('registered'));
    }

    public function test_registro_sem_consentimento_suprime_eventos(): void
    {
        [$t] = $this->escritorioRegistrado(['analytics' => false, 'marketing' => false]);
        $tenant = $this->tenantRow($t);
        $this->assertNull($tenant->acquisition);
        $this->assertSame(['SUPPRESSED'], ConversionOutbox::admin()->where('tenantId', $tenant->id)->pluck('status')->unique()->values()->all());
    }

    public function test_primeira_compra_uma_vez_com_valor_pago_extras_e_renovacoes_nao(): void
    {
        [$t] = $this->escritorioRegistrado();
        $tenantId = $t['tenant']->id;
        $sub = $this->sub($t);
        $novo = fn () => PlatformInvoice::admin()->create(['tenantId' => $tenantId, 'subscriptionId' => $sub->id, 'kind' => 'SUBSCRIPTION', 'value' => 100, 'paidAt' => Carbon::now(), 'dueDate' => Carbon::now(), 'status' => 'RECEIVED']);
        $invoice = $novo();
        $extra = $invoice->replicate();
        $extra->id = $invoice->id;
        $extra->kind = 'EXTRA_USERS';
        AcquisitionService::recordFirstPurchase($extra, 80);
        $this->assertSame(0, ConversionOutbox::admin()->where('tenantId', $tenantId)->where('eventName', 'Purchase')->count());
        AcquisitionService::recordFirstPurchase($invoice, 80);
        AcquisitionService::recordFirstPurchase($invoice, 80);
        $purchase = ConversionOutbox::admin()->where('tenantId', $tenantId)->where('eventName', 'Purchase')->firstOrFail();
        $this->assertSame('80.00', BillingUtil::fixed2($purchase->value));
        $this->assertSame('BRL', $purchase->currency);
        $this->assertSame($invoice->id, $purchase->transactionId);
        AcquisitionService::recordFirstPurchase($novo(), 100);
        $this->assertSame(1, ConversionOutbox::admin()->where('tenantId', $tenantId)->where('eventName', 'Purchase')->count());
    }

    public function test_revogacao_limpa_identificadores_e_retry_reusa_evento(): void
    {
        [$t, $v] = $this->escritorioRegistrado();
        $tenantId = $t['tenant']->id;
        ConversionOutbox::admin()->where('tenantId', '!=', $tenantId)->whereIn('status', ['PENDING', 'RETRY'])->update(['status' => 'SUPPRESSED']);
        config(['orvya.meta_pixel_id' => '12345', 'orvya.meta_capi_token' => 'synthetic-only', 'orvya.meta_graph_version' => 'v99.0']);
        $payloads = [];
        Http::fake(function (HttpRequest $r) use (&$payloads) {
            $payloads[] = $r->data();

            return count($payloads) <= 2 ? Http::response(['events_received' => 0], 500) : Http::response(['events_received' => 1]);
        });
        $svc = app(AcquisitionService::class);
        $svc->deliver();
        ConversionOutbox::admin()->where('tenantId', $tenantId)->update(['attemptedAt' => null]);
        $svc->deliver();
        $this->assertCount(4, $payloads);
        $this->assertEquals($payloads[0]['data'][0], $payloads[2]['data'][0]);
        $this->assertEquals($payloads[1]['data'][0], $payloads[3]['data'][0]);
        $this->assertTrue(ConversionOutbox::admin()->where('tenantId', $tenantId)->get()->every(static fn ($e) => $e->acceptedAt !== null && $e->metaConfirmedAt === null));
        $cookie = Crypto::encrypt(json_encode(['id' => $v->id, 'expires' => (time() + 3600) * 1000]));
        $this->postPublico(['consent' => ['analytics' => true, 'marketing' => false]], $cookie)->assertStatus(201);
        $this->assertStringNotContainsString('fbc', json_encode(Tenant::admin()->findOrFail($tenantId)->acquisition));
        ConversionOutbox::admin()->where('tenantId', $tenantId)->update(['status' => 'PENDING', 'attemptedAt' => null]);
        $svc->deliver();
        $this->assertCount(4, $payloads);
        $this->assertSame(['SUPPRESSED'], ConversionOutbox::admin()->where('tenantId', $tenantId)->pluck('status')->unique()->values()->all());
    }

    public function test_primeiro_e_ultimo_toque_em_campanhas_distintas(): void
    {
        ['id' => $id, 'cookie' => $cookie] = $this->visitante();
        $names = ['first-'.self::uid(), 'second-'.self::uid()];
        foreach ($names as $utm) {
            $this->postPublico(['consent' => ['analytics' => true, 'marketing' => true], 'touch' => ['landing' => 'http://localhost:8089/planos', 'utm_source' => $utm]], $cookie)->assertStatus(201);
        }
        $context = AcquisitionVisitor::admin()->findOrFail($id)->context;
        $this->assertSame('instagram', $context['first']['utm_source']);
        $this->assertSame($names[1], $context['last']['utm_source']);
    }

    public function test_expiracao_remove_identificadores_e_desativa_pendentes(): void
    {
        [$t, $v] = $this->escritorioRegistrado();
        AcquisitionVisitor::admin()->findOrFail($v->id)->update(['expiresAt' => Carbon::now()->subSecond()]);
        app(AcquisitionService::class)->expire();
        $tenant = $this->tenantRow($t);
        $this->assertNull($tenant->acquisitionVisitorId);
        $this->assertStringNotContainsString('fbc', (string) json_encode($tenant->acquisition));
        $this->assertSame(['SUPPRESSED'], ConversionOutbox::admin()->where('tenantId', $tenant->id)->pluck('status')->unique()->values()->all());
        $this->assertNull(AcquisitionVisitor::admin()->find($v->id));
    }

    public function test_sem_credenciais_meta_nada_e_enviado(): void
    {
        config(['orvya.meta_capi_token' => null]);
        Http::fake();
        $this->assertSame(['configured' => false], app(AcquisitionService::class)->deliver());
        Http::assertNothingSent();
    }

    public function test_abandono_usa_coortes_maduras_com_consentimento(): void
    {
        $admin = $this->createSuperAdmin()['client'];
        $start = Carbon::now()->subHours(48);
        $day = $start->copy()->utc()->format('Y-m-d');
        $linha = fn ($r) => collect($r->json('cohorts'))->first(static fn ($c) => str_starts_with($c['day'], $day)) ?? ['started' => 0, 'completed' => 0, 'abandoned' => 0];
        $before = $linha($admin->get('/superadmin/acquisition'));
        $ids = [];
        try {
            foreach (range(0, 3) as $i) {
                $ids[] = $id = 'cohort-'.self::uid();
                AcquisitionVisitor::admin()->create([
                    'id' => $id, 'consentDecided' => true, 'analytics' => $i !== 3, 'marketing' => false, 'expiresAt' => Carbon::now()->addDay(),
                    'signupStartedAt' => $i === 2 ? Carbon::now()->subHour() : $start,
                    'signupCompletedAt' => $i === 0 ? $start->copy()->addHours(3) : ($i === 1 ? $start->copy()->addHours(25) : null),
                ]);
            }
            $report = $admin->get('/superadmin/acquisition');
            $report->assertOk();
            $after = $linha($report);
            $this->assertSame(2, $after['started'] - $before['started']);
            $this->assertSame(1, $after['completed'] - $before['completed']);
            $this->assertSame(1, $after['abandoned'] - $before['abandoned']);
        } finally {
            AcquisitionVisitor::admin()->whereIn('id', $ids)->delete();
        }
    }

    public function test_complementos_grava_atribuicao_e_receipts_exigem_titular(): void
    {
        $t = $this->escritorio();
        $t['client']->post('/acquisition/complements', ['gender' => 'FEMALE', 'attribution' => ['sources' => ['OTHER'], 'other' => 'Indicação']])->assertStatus(201);
        $u = $t['user']->fresh();
        $this->assertSame('FEMALE', $u->gender);
        $this->assertSame('Indicação', $u->signupSourceOther);
        $this->assertSame([], $t['client']->get('/acquisition/receipts')->json());
    }
}
