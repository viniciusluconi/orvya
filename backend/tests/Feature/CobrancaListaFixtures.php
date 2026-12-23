<?php

namespace Tests\Feature;

use App\Core\Database\Db;
use App\Models\Contact;
use App\Models\FinancialAccount;
use App\Modules\Efi\EfiClient;
use App\Modules\Tenants\TenantProvisioningService;
use Illuminate\Support\Carbon;
use Illuminate\Support\Facades\Http;

/** Cobranças de uma conta Efí em homologação sobre a API em memória ({@see EfiFake}), pela tela: nenhuma chamada sai. */
trait CobrancaListaFixtures
{
    private EfiFake $efi;

    /** @var list<string> */
    private array $accounts = [];

    protected function setUp(): void
    {
        parent::setUp();
        EfiClient::resetTokens();
        EfiClient::$retryDelaysMs = [0, 0, 0];
        Http::preventStrayRequests();
        $this->efi = new EfiFake('https://cobrancas-h.api.efipay.com.br');
        $this->efi->install();
    }

    protected function tearDown(): void
    {
        FinancialAccount::admin()->whereIn('id', $this->accounts)->update(['chargeEnabled' => false]);
        parent::tearDown();
    }

    private static function day(int $offset): string
    {
        return Carbon::now('America/Sao_Paulo')->addDays($offset)->format('Y-m-d');
    }

    /** Escritório com cliente e a conta padrão credenciada. */
    private function office(string $provider = 'EFI', string $environment = 'SANDBOX'): array
    {
        $t = $this->createTenantWithOwner();
        Db::adminTx(fn () => app(TenantProvisioningService::class)->provision($t['tenant']->id, $t['user']->id));
        $t['account'] = FinancialAccount::admin()->where('tenantId', $t['tenant']->id)->where('isDefault', true)->firstOrFail();
        $this->accounts[] = $t['id'] = $t['account']->id;
        $t['contact'] = Contact::admin()->create(['tenantId' => $t['tenant']->id, 'kind' => 'PERSON', 'isClient' => true, 'name' => 'Cliente '.self::uid(), 'documents' => ['cpf' => '52998224725'], 'emails' => [['type' => 'PERSONAL', 'address' => 'cli-'.self::uid().'@teste.local']], 'createdById' => $t['user']->id]);
        $t['client']->post("/financial/accounts/{$t['id']}/charge-provider/connect", ['provider' => $provider, 'environment' => $environment] + ($provider === 'EFI' ? ['clientId' => EfiFake::CLIENT_ID, 'clientSecret' => EfiFake::CLIENT_SECRET] : []))->assertStatus(200);

        return $t;
    }

    private function charge(array $t, array $extra = []): array
    {
        return $t['client']->post('/financial/charges', $extra + ['accountId' => $t['id'], 'contactId' => $t['contact']->id, 'billingType' => 'BOLETO', 'value' => '90.00', 'dueDate' => self::day(5), 'description' => 'Acordo'])->assertStatus(201)->json();
    }

    /** Carnê com uma parcela por mês, a primeira daqui a 5 dias. @return array{id: string, parcels: list<int>, due: list<string>} */
    private function carnet(array $t, int $parcels, string $value): array
    {
        $id = (int) $this->charge($t, ['billingType' => 'CARNET', 'installmentCount' => $parcels, 'value' => $value])['installment'];
        $charges = $this->efi->carnets[$id]['charges'];

        return ['id' => (string) $id, 'parcels' => $charges, 'due' => array_map(fn ($c) => $this->efi->charges[$c]['expire_at'], $charges)];
    }

    /** Muda a situação no provedor e traz para a lista. */
    private function transition(array $t, array $statusByCharge): void
    {
        foreach ($statusByCharge as $id => $status) {
            $this->efi->transition($id, $status, in_array($status, ['paid', 'settled'], true) ? ['received_by_bank_at' => self::day(0)] : []);
        }
        $t['client']->post('/financial/charges/sync', ['accountId' => $t['id']])->assertStatus(200);
    }

    private function list(array $t, array $q = []): array
    {
        return $t['client']->get('/financial/charges?'.http_build_query(['accountId' => $t['id']] + $q))->assertStatus(200)->json();
    }

    /** Linhas da planilha, sem o cabeçalho, por nome de coluna. @return list<array<string, string>> */
    private function sheet(array $t, array $q = []): array
    {
        $csv = $t['client']->get('/financial/charges/export?'.http_build_query(['accountId' => $t['id']] + $q))->assertStatus(200)->getContent();
        $lines = array_map(static fn (string $l) => str_getcsv($l, ';', '"', ''), explode("\r\n", substr($csv, 3)));
        $header = array_shift($lines);

        return array_map(static fn (array $l) => array_combine($header, $l), $lines);
    }
}
