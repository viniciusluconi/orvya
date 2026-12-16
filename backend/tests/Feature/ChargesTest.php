<?php

namespace Tests\Feature;

use App\Core\Database\Db;
use App\Core\Errors\AppError;
use App\Core\Jobs\JobsService;
use App\Core\Support\Js;
use App\Models\Contact;
use App\Models\FinancialAccount;
use App\Models\ProviderCharge;
use App\Models\ProviderStatementLine;
use App\Models\Tenant;
use App\Modules\Charges\ChargeGatewayUtils;
use App\Modules\Charges\ChargeProviderRegistry;
use App\Modules\Charges\ProviderChargeMirrorService;
use App\Modules\Efi\EfiClient;
use Illuminate\Support\Carbon;
use Illuminate\Support\Facades\Http;
use Illuminate\Support\Facades\Redis;
use RuntimeException;
use Tests\TestCase;

/**
 * Espelho local das cobranças (provider-charge-mirror.service.ts), registro de provedores e utilitários do contrato neutro.
 * O provedor é um gateway de teste: as integrações Asaas e Efí têm suítes próprias.
 */
class ChargesTest extends TestCase
{
    use FinancialFixtures;

    /** A espera pela trava leva até 60 s: o teste de conta ocupada a percorre sem dormir. */
    public static function setUpBeforeClass(): void
    {
        parent::setUpBeforeClass();
        if (! function_exists('App\Modules\Charges\usleep')) {
            eval('namespace App\Modules\Charges; function usleep(int $us): void { if (empty($GLOBALS["orvyaChargesNoSleep"])) { \usleep($us); } }');
        }
    }

    /** Sem truncar tabelas: as contas de teste só deixam de entrar nos crons das demais suítes. */
    protected function tearDown(): void
    {
        FinancialAccount::admin()->whereRaw('"name" ~ ?', ['^Efí [0-9a-f]{8}$'])->where('chargeEnabled', true)->update(['chargeEnabled' => false]);
        if ($this->connectedAccount !== null) {
            FinancialAccount::admin()->where('id', $this->connectedAccount)->update(['chargeEnabled' => false]);
        }
        parent::tearDown();
    }

    private ?string $connectedAccount = null;

    private static function todaySP(): string
    {
        return gmdate('Y-m-d', time() - 3 * 3600);
    }

    private static function addDays(string $iso, int $days): string
    {
        return Carbon::parse("{$iso}T12:00:00Z")->utc()->addDays($days)->format('Y-m-d');
    }

    /** @param list<string> $failing contas cujo gateway falha */
    private function gateway(array $failing = []): FakeMirrorGateway
    {
        $gw = new FakeMirrorGateway;
        $this->app->instance(ChargeProviderRegistry::class, new class($gw, $failing) extends ChargeProviderRegistry
        {
            public function __construct(private object $gw, private array $failing) {}

            public function forAccount(mixed $a): object
            {
                if (in_array(data_get($a, 'id'), $this->failing, true)) {
                    throw new RuntimeException('falha injetada');
                }

                return $this->gw;
            }
        });

        return $gw;
    }

    private function mirror(): ProviderChargeMirrorService
    {
        return app(ProviderChargeMirrorService::class);
    }

    private function account(string $tenantId, array $extra = []): FinancialAccount
    {
        return FinancialAccount::admin()->create($extra + ['tenantId' => $tenantId, 'name' => 'Efí '.self::uid(), 'kind' => 'CHECKING', 'chargeProvider' => 'EFI', 'chargeEnabled' => true]);
    }

    private static function pay(string $id, array $extra = []): array
    {
        return $extra + ['id' => $id, 'customer' => '52998224725', 'value' => 1500, 'billingType' => 'BOLETO', 'status' => 'PENDING', 'dueDate' => self::addDays(self::todaySP(), 10), 'externalReference' => null];
    }

    private function row(FinancialAccount $a, string $externalId): ?ProviderCharge
    {
        return ProviderCharge::admin()->where('accountId', $a->id)->where('externalId', $externalId)->first();
    }

    private static function setVersion(string $accountId, string $value): void
    {
        Redis::connection()->set("asaas:charges:v:$accountId", $value);
    }

    public function test_upsert_identifica_o_contato_pelo_documento_e_so_escreve_o_que_mudou(): void
    {
        ['tenant' => $tenant, 'user' => $user] = $this->createTenantWithOwner();
        $contact = Contact::admin()->create(['tenantId' => $tenant->id, 'kind' => 'PERSON', 'isClient' => true, 'name' => 'Cliente '.self::uid(), 'documents' => ['cpf' => '529.982.247-25'], 'createdById' => $user->id]);
        $a = $this->account($tenant->id);
        $this->gateway();

        $this->assertSame(['written' => 0], $this->mirror()->upsert($a, []));
        $first = self::pay('c1', ['payer' => ['name' => 'Pagador', 'document' => '52998224725'], 'installment' => 'carne-1', 'paymentDate' => '2026-10-01', 'clientPaymentDate' => '2026-10-02', 'dateCreated' => '2026-09-01', 'externalReference' => 'entry:x']);
        $this->assertSame(['written' => 1], $this->mirror()->upsert($a, [$first]));
        $row = $this->row($a, 'c1');
        $this->assertSame(
            [$tenant->id, 'EFI', 'entry:x', $contact->id, 'PENDING', 'BOLETO', 'carne-1', '1500', $first['dueDate'], '2026-10-02', '2026-09-01', 'Pagador', '52998224725'],
            [$row->tenantId, $row->provider, $row->ref, $row->contactId, $row->status, $row->billingType, $row->carnetId, $row->value, $row->dueDate, $row->paidAt, $row->providerCreatedAt, $row->payerName, $row->payerDocument],
        );
        $this->assertSame(1500, $row->payment['value']);

        // Sem mudança: a ordem das chaves e o decimal do JSONB não contam como diferença.
        $same = array_reverse($first, true);
        $same['value'] = 1500.0;
        $this->assertSame(['written' => 0], $this->mirror()->upsert($a, [$same]));

        // Mudou: grava e preserva o vínculo já feito, mesmo sem o contato encontrável.
        Contact::admin()->where('id', $contact->id)->update(['documents' => json_encode(['cpf' => '11144477735'])]);
        $this->assertSame(['written' => 1], $this->mirror()->upsert($a, [array_merge($first, ['status' => 'RECEIVED'])]));
        $this->assertSame(['RECEIVED', $contact->id], [$this->row($a, 'c1')->status, $this->row($a, 'c1')->contactId]);

        // Documento em dois contatos: sem vínculo automático. Sem documento: sem pagador.
        foreach (['Primeiro', 'Segundo'] as $name) {
            Contact::admin()->create(['tenantId' => $tenant->id, 'kind' => 'COMPANY', 'isClient' => true, 'name' => $name, 'documents' => ['cnpj' => '11.444.777/0001-61'], 'createdById' => $user->id]);
        }
        $this->mirror()->upsert($a, [self::pay('c2', ['customer' => '11444777000161']), self::pay('c3', ['customer' => '', 'value' => '12.5'])]);
        $this->assertNull($this->row($a, 'c2')->contactId);
        $this->assertSame('11444777000161', $this->row($a, 'c2')->payerDocument);
        $this->assertNull($this->row($a, 'c3')->payerDocument);
        $this->assertSame('12.5', $this->row($a, 'c3')->value);

        // O contato de outro escritório nunca é vinculado, e o identificador é único por conta.
        ['tenant' => $other] = $this->createTenantWithOwner();
        $b = $this->account($other->id);
        $this->mirror()->upsert($b, [self::pay('c1', ['customer' => '11144477735'])]);
        $this->assertNull($this->row($b, 'c1')->contactId);
        $this->assertSame([$contact->id, null], [$this->row($a, 'c1')->contactId, $this->row($b, 'c1')->contactId]);
    }

    public function test_sync_cobre_o_periodo_grava_a_versao_lida_e_estende_a_cobertura(): void
    {
        ['tenant' => $tenant] = $this->createTenantWithOwner();
        $a = $this->account($tenant->id);
        $gw = $this->gateway();
        $gw->payments = [self::pay('s1'), self::pay('s2')];
        self::setVersion($a->id, '7');
        $today = self::todaySP();
        $begin = self::addDays($today, -60);

        $r = $this->mirror()->sync($a, 60);
        $this->assertSame([[$begin, $today]], $gw->listCalls);
        $this->assertSame([2, 2, $begin], [$r['listed'], $r['written'], $r['from']]);
        $this->assertMatchesRegularExpression('/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{3}Z$/D', $r['syncedAt']);
        $this->assertArrayNotHasKey('busy', $r);
        $a = $a->fresh();
        $this->assertSame($begin, $a->chargeSyncFrom);
        $this->assertNotNull($a->chargeSyncedAt);
        $this->assertSame('7', Redis::connection()->get("efi:mirror:v:{$a->id}"));

        // `coverFrom` anterior ao coberto busca só o intervalo que falta.
        $gw->listCalls = [];
        $cover = self::addDays($begin, -100);
        $r = $this->mirror()->sync($a, 60, $cover);
        $this->assertSame([[$begin, $today], [$cover, self::addDays($begin, -1)]], $gw->listCalls);
        $this->assertSame([4, 0, $cover], [$r['listed'], $r['written'], $r['from']]);

        // Período menor não encurta a cobertura já alcançada.
        $r = $this->mirror()->sync($a->fresh(), 10);
        $this->assertSame($cover, $r['from']);
        $this->assertSame($cover, $a->fresh()->chargeSyncFrom);

        // Gateway sem espelho: nada a listar, mas a sincronização registra o período.
        $this->app->instance(ChargeProviderRegistry::class, new class extends ChargeProviderRegistry
        {
            public function forAccount(mixed $a): object
            {
                return new \stdClass;
            }
        });
        $r = $this->mirror()->sync($a->fresh(), 60);
        $this->assertSame([0, 0], [$r['listed'], $r['written']]);

        // Sem versão no Redis, sincroniza como versão 0.
        $c = $this->account($tenant->id);
        $this->mirror()->sync($c, 60);
        $this->assertSame('0', Redis::connection()->get("efi:mirror:v:{$c->id}"));
    }

    public function test_aguarda_a_sincronizacao_em_andamento_e_libera_a_trava_mesmo_com_erro(): void
    {
        ['tenant' => $tenant] = $this->createTenantWithOwner();
        $a = $this->account($tenant->id);
        $gw = $this->gateway();
        $lock = "efi:mirror:lock:{$a->id}";
        Redis::connection()->set($lock, '1', 'EX', 1, 'NX');
        $r = $this->mirror()->sync($a, 60);
        $this->assertArrayNotHasKey('busy', $r);
        $this->assertCount(1, $gw->listCalls);
        $this->assertEmpty(Redis::connection()->get($lock));

        $gw->listFails = new RuntimeException('provedor fora');
        try {
            $this->mirror()->sync($a, 60);
            $this->fail('A falha do provedor deveria propagar.');
        } catch (RuntimeException $e) {
            $this->assertSame('provedor fora', $e->getMessage());
        }
        $this->assertEmpty(Redis::connection()->get($lock));
    }

    public function test_conta_ocupada_por_outra_sincronizacao_responde_busy_sem_ir_ao_provedor(): void
    {
        ['tenant' => $tenant] = $this->createTenantWithOwner();
        $at = Carbon::parse('2026-10-01T10:20:30.123Z');
        $a = $this->account($tenant->id, ['chargeSyncedAt' => $at, 'chargeSyncFrom' => '2026-01-01']);
        $never = $this->account($tenant->id);
        $gw = $this->gateway();
        foreach ([$a, $never] as $account) {
            Redis::connection()->set("efi:mirror:lock:{$account->id}", '1', 'EX', 30, 'NX');
        }
        $GLOBALS['orvyaChargesNoSleep'] = true;
        try {
            $busy = $this->mirror()->sync($a->fresh(), 60);
            $first = $this->mirror()->sync($never, 60);
        } finally {
            $GLOBALS['orvyaChargesNoSleep'] = false;
            Redis::connection()->del("efi:mirror:lock:{$a->id}", "efi:mirror:lock:{$never->id}");
        }
        $this->assertSame(['listed' => 0, 'written' => 0, 'syncedAt' => '2026-10-01T10:20:30.123Z', 'from' => '2026-01-01', 'busy' => true], $busy);
        $this->assertSame(['listed' => 0, 'written' => 0, 'syncedAt' => null, 'from' => null, 'busy' => true], $first);
        $this->assertSame([], $gw->listCalls);
    }

    public function test_cobranca_paga_sem_data_usa_o_espelho_ou_consulta_o_detalhe(): void
    {
        ['tenant' => $tenant] = $this->createTenantWithOwner();
        $a = $this->account($tenant->id);
        $gw = $this->gateway();
        $this->mirror()->upsert($a, [self::pay('known', ['status' => 'RECEIVED', 'paymentDate' => '2026-10-05'])]);
        $gw->payments = [
            self::pay('known', ['status' => 'RECEIVED']),
            self::pay('fetched', ['status' => 'CONFIRMED']),
            self::pay('broken', ['status' => 'RECEIVED_IN_CASH']),
            self::pay('withdate', ['status' => 'RECEIVED', 'paymentDate' => '2026-09-09']),
            self::pay('open'),
        ];
        $gw->details = ['fetched' => ['paymentDate' => '2026-10-07'], 'broken' => new RuntimeException('detalhe indisponível')];
        $this->mirror()->sync($a, 60);
        $this->assertSame(['fetched', 'broken'], $gw->detailCalls);
        $this->assertSame(['2026-10-05', '2026-10-05'], [$this->row($a, 'known')->payment['paymentDate'], $this->row($a, 'known')->payment['clientPaymentDate']]);
        $this->assertSame('2026-10-05', $this->row($a, 'known')->paidAt);
        $this->assertSame(['2026-10-07', '2026-10-07'], [$this->row($a, 'fetched')->payment['paymentDate'], $this->row($a, 'fetched')->payment['clientPaymentDate']]);
        $this->assertArrayNotHasKey('paymentDate', $this->row($a, 'broken')->payment);
        $this->assertNull($this->row($a, 'broken')->paidAt);

        // No máximo 50 detalhes por sincronização.
        $b = $this->account($tenant->id);
        $gw->detailCalls = [];
        $gw->details = [];
        $gw->payments = array_map(static fn (int $i) => self::pay("m$i", ['status' => 'RECEIVED']), range(1, 52));
        $this->mirror()->sync($b, 60);
        $this->assertCount(50, $gw->detailCalls);
        $this->assertSame(52, ProviderCharge::admin()->where('accountId', $b->id)->count());
    }

    public function test_list_sincroniza_so_quando_necessario_e_filtra_por_vencimento(): void
    {
        ['tenant' => $tenant] = $this->createTenantWithOwner();
        $a = $this->account($tenant->id);
        $gw = $this->gateway();
        $today = self::todaySP();
        $soon = self::addDays($today, 5);
        $late = self::addDays($today, 40);
        $gw->payments = [self::pay('l1', ['dueDate' => $soon]), self::pay('l2', ['dueDate' => $late])];

        // Nunca sincronizou: sincronização completa (500 dias).
        $rows = $this->mirror()->list($a, []);
        $this->assertSame([[self::addDays($today, -500), $today]], $gw->listCalls);
        $this->assertCount(2, $rows);
        $this->assertSame(['payment', 'contactId'], array_keys($rows[0]));
        $byId = array_column(array_map(static fn ($r) => $r['payment'], $rows), 'dueDate', 'id');
        $this->assertSame(['l1' => $soon, 'l2' => $late], $byId);

        // Em dia: só lê o espelho, com os filtros de vencimento nas duas pontas.
        $gw->listCalls = [];
        $a = $a->fresh();
        $this->assertSame(['l1'], array_map(static fn ($r) => $r['payment']['id'], $this->mirror()->list($a, ['to' => $soon])));
        $this->assertSame(['l2'], array_map(static fn ($r) => $r['payment']['id'], $this->mirror()->list($a, ['from' => self::addDays($soon, 1)])));
        $this->assertSame([], $this->mirror()->list($a, ['from' => self::addDays($late, 1), 'to' => self::addDays($late, 2)]));
        $this->assertSame([], $gw->listCalls);

        // "Sincronizar" repetido em menos de 2 minutos não vai ao provedor; depois disso, vai.
        $this->mirror()->list($a, ['fresh' => true]);
        $this->assertSame([], $gw->listCalls);
        FinancialAccount::admin()->where('id', $a->id)->update(['chargeSyncedAt' => Carbon::now()->subMinutes(3)]);
        $this->mirror()->list($a->fresh(), ['fresh' => true]);
        $this->assertCount(1, $gw->listCalls);

        // Emissão ou ação depois da sincronização muda a versão e deixa o espelho desatualizado.
        $gw->listCalls = [];
        self::setVersion($a->id, '9');
        $this->mirror()->list($a->fresh(), []);
        $this->assertCount(1, $gw->listCalls);
        $gw->listCalls = [];
        $this->mirror()->list($a->fresh(), []);
        $this->assertSame([], $gw->listCalls);

        // Período anterior ao coberto: busca também o intervalo que falta (vencimento − 365 dias).
        $old = self::addDays($today, -400);
        $need = self::addDays($old, -365);
        $from = $a->fresh()->chargeSyncFrom;
        $this->mirror()->list($a->fresh(), ['from' => $old]);
        $this->assertSame([[self::addDays($today, -500), $today], [$need, self::addDays($from, -1)]], $gw->listCalls);
        $this->assertSame($need, $a->fresh()->chargeSyncFrom);
    }

    /** efi-sync.api.test.ts, com a integração Efí real sobre a API Efí em memória (EfiFake): nenhuma chamada sai do processo. */
    public function test_integracao_efi_espelha_cobrancas_de_fora_do_orvya_sem_vazar_entre_escritorios(): void
    {
        EfiClient::resetTokens();
        $efi = new EfiFake;
        $efi->install(['https://cobrancas-h.api.efipay.com.br']);
        Http::preventStrayRequests();
        $t = $this->office();
        $c = $t['client'];
        $account = $this->connectedAccount = $t['defaultAccount']['id'];
        $cpf = '52998224725';
        Contact::admin()->where('id', $t['contact']->id)->update(['documents' => json_encode(['cpf' => $cpf]), 'emails' => json_encode([['type' => 'PERSONAL', 'address' => 'cli-'.self::uid().'@teste.local']])]);
        $c->post("/financial/accounts/$account/charge-provider/connect", ['provider' => 'EFI', 'environment' => 'SANDBOX', 'clientId' => EfiFake::CLIENT_ID, 'clientSecret' => EfiFake::CLIENT_SECRET])->assertSuccessful();
        $due = self::addDays(self::todaySP(), 10);
        $ext = $efi->addExternal(['total' => 150000, 'customer' => ['name' => 'Pagador do painel', 'cpf' => $cpf], 'expire_at' => $due]);
        $q = "accountId=$account";
        $c->get("/financial/charges/sync?$q")->assertOk()->assertJsonPath('supported', true);

        $list = $c->get("/financial/charges?$q");
        $list->assertOk();
        $row = collect($list->json('items'))->firstWhere('id', (string) $ext['charge_id']);
        $this->assertNotNull($row, $list->getContent());
        $this->assertSame(['PROVIDER', 'Pagador do painel', $t['contact']->id, '1500.00', 'PENDING'], [$row['source'], $row['customerName'], $row['contactId'], $row['value'], $row['status']]);
        $mirror = ProviderCharge::admin()->where('accountId', $account)->where('externalId', (string) $ext['charge_id'])->first();
        $this->assertSame([$t['tenant']->id, 'EFI', null, $t['contact']->id, $due], [$mirror->tenantId, $mirror->provider, $mirror->ref, $mirror->contactId, $mirror->dueDate]);

        // Sem mudanças, a próxima leitura não lista a Efí de novo.
        $listings = static fn () => count(array_filter($efi->requests, static fn ($r) => $r['path'] === '/v1/charges'));
        $before = $listings();
        $c->get("/financial/charges?$q")->assertOk();
        $this->assertSame($before, $listings());

        // Emitida no Orvya: entra pela versão do cache e aparece com origem Orvya.
        $own = $c->post('/financial/charges', ['accountId' => $account, 'contactId' => $t['contact']->id, 'billingType' => 'BOLETO', 'value' => '80.00', 'dueDate' => self::addDays(self::todaySP(), 3)]);
        $own->assertStatus(201);
        $this->assertSame([$own->json('id')], array_column($c->get("/financial/charges?$q&source=ORVYA")->json('items'), 'id'));
        $this->assertSame([(string) $ext['charge_id']], array_column($c->get("/financial/charges?$q&source=PROVIDER")->json('items'), 'id'));
        // Aba "Meus" das visões salvas: só a cobrança emitida pelo Orvya a partir de um lançamento desta pessoa.
        $this->assertSame([$own->json('id')], array_column($c->get("/financial/charges?$q&mine=true")->json('items'), 'id'));

        // "Sincronizar" lê a Efí agora; a situação nova aparece.
        FinancialAccount::admin()->where('id', $account)->update(['chargeSyncedAt' => Carbon::now()->subMinutes(3)]);
        $efi->transition($ext['charge_id'], 'paid', ['received_by_bank_at' => self::todaySP(), 'value' => 150000]);
        $sync = $c->post('/financial/charges/sync', ['accountId' => $account]);
        $sync->assertOk()->assertJsonPath('supported', true)->assertJsonPath('written', 1)->assertJsonPath('external', 1);
        $this->assertIsString($sync->json('syncedAt'));
        $paid = $c->get("/financial/charges?$q&source=PROVIDER")->json('items.0');
        $this->assertSame(['RECEIVED', 'RECEIVED'], [$paid['status'], $paid['group']]);

        ['client' => $other] = $this->createTenantWithOwner();
        $other->get("/financial/charges?$q")->assertStatus(404);
        $other->get("/financial/charges/sync?$q")->assertStatus(404);
    }

    public function test_status_e_clear_alcancam_so_a_conta_informada(): void
    {
        ['tenant' => $tenant] = $this->createTenantWithOwner();
        ['tenant' => $otherTenant] = $this->createTenantWithOwner();
        $a = $this->account($tenant->id);
        $b = $this->account($otherTenant->id);
        $gw = $this->gateway();
        $gw->payments = [self::pay('st1'), self::pay('st2', ['externalReference' => 'entry:y'])];
        $this->mirror()->sync($a, 60);
        $this->mirror()->sync($b, 60);
        $a = $a->fresh();
        $status = $this->mirror()->status($a);
        $this->assertSame([1, $a->chargeSyncFrom], [$status['external'], $status['from']]);
        $this->assertSame($a->chargeSyncedAt->copy()->utc()->format('Y-m-d\TH:i:s.v\Z'), $status['syncedAt']);
        $this->assertSame(['syncedAt' => null, 'from' => null, 'external' => 0], $this->mirror()->status($this->account($tenant->id)));

        $this->mirror()->clear($a);
        $this->assertSame(0, ProviderCharge::admin()->where('accountId', $a->id)->count());
        $this->assertSame([null, null], [$a->fresh()->chargeSyncedAt, $a->fresh()->chargeSyncFrom]);
        $this->assertEmpty(Redis::connection()->get("efi:mirror:v:{$a->id}"));
        $this->assertSame(2, ProviderCharge::admin()->where('accountId', $b->id)->count());
        $this->assertNotNull($b->fresh()->chargeSyncedAt);
    }

    /** §10.7: espelho, extrato e conta saem na mesma transação; um lançamento que chega no meio vira 409 sem apagar nada. */
    public function test_excluir_conta_e_atomico_e_lancamento_concorrente_vira_409(): void
    {
        ['client' => $c, 'tenant' => $tenant, 'user' => $user] = $this->office();
        $id = $c->post('/financial/accounts', ['name' => 'Efí', 'kind' => 'OTHER'])->assertStatus(201)->json('id');
        $base = ['tenantId' => $tenant->id, 'accountId' => $id, 'provider' => 'EFI', 'externalId' => 'x'];
        ProviderCharge::admin()->create($base + ['status' => 'PENDING', 'billingType' => 'BOLETO', 'value' => '1', 'payment' => ['id' => 'x']]);
        ProviderStatementLine::admin()->create($base + ['source' => 'PIX_IN', 'direction' => 'IN', 'amount' => '1', 'occurredAt' => Carbon::now()]);
        $category = collect($c->get('/financial/categories')->json('items'))->first()['id'];

        // Um lançamento na conta chega depois das conferências e antes de a conta sair (mesma conexão, sem esperar trava).
        $armed = true;
        Db::app()->beforeExecuting(static function (string $query) use (&$armed, $tenant, $user, $id, $category) {
            if ($armed && str_starts_with($query, 'delete from "FinancialAccount"')) {
                $armed = false;
                Db::app()->insert('INSERT INTO "FinancialEntry" (id, "tenantId", direction, kind, "dueDate", description, value, "categoryId", "accountId", "createdById") VALUES (?, ?, \'OUT\', \'EXPENSE\', CURRENT_DATE, \'Concorrente\', 1, ?, ?, ?)', ['concorrente'.self::uid(), $tenant->id, $category, $id, $user->id]);
            }
        });
        $c->del("/financial/accounts/$id")->assertStatus(409)->assertJsonPath('error.code', 'ACCOUNT_HAS_ENTRIES');
        $this->assertSame(1, ProviderCharge::admin()->where('accountId', $id)->count(), 'o espelho não pode sair sem a conta');
        $this->assertSame(1, ProviderStatementLine::admin()->where('accountId', $id)->count());
        $this->assertNotNull(FinancialAccount::admin()->find($id));
    }

    public function test_excluir_a_conta_leva_o_espelho_e_o_extrato(): void
    {
        ['client' => $c, 'tenant' => $tenant] = $this->office();
        $id = $c->post('/financial/accounts', ['name' => 'Efí', 'kind' => 'OTHER'])->assertStatus(201)->json('id');
        $base = ['tenantId' => $tenant->id, 'accountId' => $id, 'provider' => 'EFI', 'externalId' => 'x'];
        ProviderCharge::admin()->create($base + ['status' => 'PENDING', 'billingType' => 'BOLETO', 'value' => '1', 'payment' => ['id' => 'x']]);
        ProviderStatementLine::admin()->create($base + ['source' => 'PIX_IN', 'direction' => 'IN', 'amount' => '1', 'occurredAt' => Carbon::now()]);
        $c->del("/financial/accounts/$id")->assertStatus(204);
        $this->assertSame(0, ProviderCharge::admin()->where('accountId', $id)->count());
        $this->assertSame(0, ProviderStatementLine::admin()->where('accountId', $id)->count());
    }

    public function test_crons_percorrem_as_contas_efi_e_isolam_a_falha_de_uma_delas(): void
    {
        $jobs = app(JobsService::class);
        $crons = array_column($jobs->listCrons(), 'pattern', 'name');
        $this->assertSame(['*/30 * * * *', '0 3 * * *'], [$crons['efi.charges.sync'], $crons['efi.charges.sync.full']]);
        $this->assertContains('efi.charges.sync.account', $jobs->handlerNames());

        ['tenant' => $tenant] = $this->createTenantWithOwner();
        ['tenant' => $gone] = $this->createTenantWithOwner();
        ['tenant' => $purged] = $this->createTenantWithOwner();
        $ok = $this->account($tenant->id);
        $failing = $this->account($tenant->id);
        $asaas = $this->account($tenant->id, ['chargeProvider' => 'ASAAS']);
        $disabled = $this->account($tenant->id, ['chargeEnabled' => false]);
        $deleted = $this->account($gone->id);
        $wiped = $this->account($purged->id);
        Tenant::admin()->where('id', $gone->id)->update(['deletedAt' => Carbon::now()]);
        Tenant::admin()->where('id', $purged->id)->update(['purgedAt' => Carbon::now()]);
        $gw = $this->gateway([$failing->id]);
        $today = self::todaySP();
        try {
            $result = $jobs->runNow('efi.charges.sync');
            $this->assertGreaterThanOrEqual(1, $result['failed']);
            $this->assertGreaterThanOrEqual(1, $result['ok']);
            $this->assertSame($result['accounts'], $result['ok'] + $result['failed']);
            $this->assertContains([self::addDays($today, -60), $today], $gw->listCalls);
            $this->assertNotNull($ok->fresh()->chargeSyncedAt);
            $this->assertNull($failing->fresh()->chargeSyncedAt);
            $this->assertEmpty(Redis::connection()->get("efi:mirror:lock:{$failing->id}"));
            foreach ([$asaas, $disabled, $deleted, $wiped] as $skipped) {
                $this->assertNull($skipped->fresh()->chargeSyncedAt);
            }

            $gw->listCalls = [];
            $jobs->runNow('efi.charges.sync.full');
            $this->assertContains([self::addDays($today, -500), $today], $gw->listCalls);

            // Job por conta: rápido por padrão, completo com `full`; conta de outro escritório ou sem espelho é ignorada.
            $gw->listCalls = [];
            $quick = $jobs->runNow('efi.charges.sync.account', ['tenantId' => $tenant->id, 'accountId' => $ok->id]);
            $this->assertSame([[self::addDays($today, -60), $today]], $gw->listCalls);
            $this->assertArrayHasKey('syncedAt', $quick);
            $gw->listCalls = [];
            $jobs->runNow('efi.charges.sync.account', ['tenantId' => $tenant->id, 'accountId' => $ok->id, 'full' => true]);
            $this->assertSame([[self::addDays($today, -500), $today]], $gw->listCalls);
            $this->assertSame(['ignored' => true], $jobs->runNow('efi.charges.sync.account', ['tenantId' => $gone->id, 'accountId' => $ok->id]));
            $this->assertSame(['ignored' => true], $jobs->runNow('efi.charges.sync.account', ['tenantId' => $tenant->id, 'accountId' => $disabled->id]));
            $this->assertSame(['ignored' => true], $jobs->runNow('efi.charges.sync.account', ['tenantId' => $tenant->id, 'accountId' => $asaas->id]));
        } finally {
            FinancialAccount::admin()->whereIn('id', [$ok->id, $failing->id, $deleted->id, $wiped->id])->update(['chargeEnabled' => false]);
        }
    }

    public function test_enqueue_full_enfileira_com_as_opcoes_do_original_e_nao_propaga_falha_da_fila(): void
    {
        $spy = new class extends JobsService
        {
            public array $calls = [];

            public bool $fails = false;

            public function enqueue(string $name, array $data = [], array $opts = []): array
            {
                if ($this->fails) {
                    throw new RuntimeException('Fila temporariamente indisponível');
                }
                $this->calls[] = [$name, $data, $opts];

                return ['id' => 'x', 'name' => $name, 'data' => $data];
            }
        };
        $mirror = new ProviderChargeMirrorService(new ChargeProviderRegistry, $spy);
        $before = Js::now();
        $mirror->enqueueFull(['id' => 'conta', 'tenantId' => 'escritorio']);
        [$name, $data, $opts] = $spy->calls[0];
        $this->assertSame('efi.charges.sync.account', $name);
        $this->assertSame(['tenantId' => 'escritorio', 'accountId' => 'conta', 'full' => true, '__tenantId' => 'escritorio'], $data);
        $this->assertSame([3, ['type' => 'exponential', 'delay' => 60000]], [$opts['attempts'], $opts['backoff']]);
        $this->assertMatchesRegularExpression('/^efi-sync-conta-\d+$/D', $opts['jobId']);
        $this->assertGreaterThanOrEqual($before, (int) substr($opts['jobId'], strlen('efi-sync-conta-')));
        $spy->fails = true;
        $mirror->enqueueFull(['id' => 'conta', 'tenantId' => 'escritorio']);
        $this->assertCount(1, $spy->calls);
    }

    public function test_registro_de_provedores_resolve_pela_conta(): void
    {
        $service = static fn (string $name) => new class($name)
        {
            public function __construct(public string $name) {}

            public function forAccount(mixed $a): object
            {
                return (object) ['via' => "{$this->name}.forAccount"];
            }

            public function simulatedForAccount(string $id): object
            {
                return (object) ['via' => "{$this->name}.simulated:$id"];
            }
        };
        $this->app->instance('App\Modules\Asaas\AsaasService', $service('asaas'));
        $this->app->instance('App\Modules\Efi\EfiService', $service('efi'));
        $registry = new ChargeProviderRegistry;
        $this->assertSame('asaas.forAccount', $registry->forAccount(['chargeProvider' => null])->via);
        $this->assertSame('asaas.forAccount', $registry->forAccount(['chargeProvider' => 'ASAAS'])->via);
        $this->assertSame('efi.forAccount', $registry->forAccount(new FinancialAccount(['chargeProvider' => 'EFI']))->via);
        $this->assertSame('efi.simulated:a1', $registry->simulatedFor('EFI', 'a1')->via);
        $this->assertSame('asaas.simulated:a2', $registry->simulatedFor('ASAAS', 'a2')->via);
        try {
            $registry->forAccount(['chargeProvider' => 'XPTO']);
            $this->fail('Provedor desconhecido deveria falhar.');
        } catch (AppError $e) {
            $this->assertSame([422, 'CHARGE_PROVIDER_UNSUPPORTED', 'Provedor de cobrança não suportado: XPTO.'], [$e->status, $e->errorCode, $e->getMessage()]);
        }
        $this->assertSame('ASAAS', ChargeProviderRegistry::providerOf(['chargeProvider' => null]));
    }

    public function test_utilitarios_do_contrato_neutro(): void
    {
        $mirror = new class
        {
            public string $mode = 'SANDBOX';

            public function listCreated(): array
            {
                return [];
            }

            public function chargeDetail(): ?array
            {
                return null;
            }

            public function simulate(): array
            {
                return [];
            }
        };
        $this->assertTrue(ChargeGatewayUtils::hasMirror($mirror));
        $this->assertTrue(ChargeGatewayUtils::hasDetails($mirror));
        $this->assertFalse(ChargeGatewayUtils::isSimulatable($mirror));
        $mirror->mode = 'SIMULATED';
        $this->assertTrue(ChargeGatewayUtils::isSimulatable($mirror));
        $plain = new class
        {
            public string $mode = 'SIMULATED';
        };
        $this->assertFalse(ChargeGatewayUtils::hasMirror($plain));
        $this->assertFalse(ChargeGatewayUtils::hasDetails($plain));
        $this->assertFalse(ChargeGatewayUtils::isSimulatable($plain));

        $hosts = ['efipay.com.br', 'gerencianet.com.br'];
        $this->assertTrue(ChargeGatewayUtils::isProviderHost('https://efipay.com.br/x.pdf', $hosts));
        $this->assertTrue(ChargeGatewayUtils::isProviderHost('https://download.GERENCIANET.com.br/x.pdf', $hosts));
        $this->assertFalse(ChargeGatewayUtils::isProviderHost('http://efipay.com.br/x.pdf', $hosts));
        $this->assertFalse(ChargeGatewayUtils::isProviderHost('https://malefipay.com.br/x.pdf', $hosts));
        $this->assertFalse(ChargeGatewayUtils::isProviderHost('https://efipay.com.br.exemplo.com/x.pdf', $hosts));
        $this->assertFalse(ChargeGatewayUtils::isProviderHost('não é url', $hosts));

        $svc = new ProviderChargeMirrorService(new ChargeProviderRegistry, app(JobsService::class));
        $this->assertTrue($svc->supports(['chargeEnabled' => true, 'chargeProvider' => 'EFI']));
        $this->assertFalse($svc->supports(['chargeEnabled' => false, 'chargeProvider' => 'EFI']));
        $this->assertFalse($svc->supports(['chargeEnabled' => true, 'chargeProvider' => 'ASAAS']));
        $this->assertFalse($svc->supports(['chargeEnabled' => true, 'chargeProvider' => null]));
    }
}

/** Provedor com espelho em memória (contrato ChargeMirrorGateway). */
final class FakeMirrorGateway
{
    public string $provider = 'EFI';

    public string $mode = 'SANDBOX';

    /** @var list<array<string, mixed>> */
    public array $payments = [];

    /** @var array<string, array<string, mixed>|\Throwable> */
    public array $details = [];

    /** @var list<array{0: string, 1: string}> */
    public array $listCalls = [];

    /** @var list<string> */
    public array $detailCalls = [];

    public ?\Throwable $listFails = null;

    public function listCreated(string $begin, string $end): array
    {
        $this->listCalls[] = [$begin, $end];
        if ($this->listFails) {
            throw $this->listFails;
        }

        return $this->payments;
    }

    public function getPayment(string $id): ?array
    {
        $this->detailCalls[] = $id;
        $detail = $this->details[$id] ?? null;
        if ($detail instanceof \Throwable) {
            throw $detail;
        }

        return $detail;
    }
}
