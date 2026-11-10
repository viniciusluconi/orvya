<?php

namespace Tests\Feature;

use App\Core\Database\Db;
use App\Models\Contact;
use App\Models\FinancialAccount;
use App\Models\FinancialCategory;
use App\Models\FinancialEntry;
use App\Modules\Asaas\AsaasClient;
use App\Modules\Tenants\TenantProvisioningService;
use Illuminate\Support\Carbon;
use Illuminate\Support\Facades\Http;

/** Cenários dos testes de Asaas. Nunca há chamada real ao provedor: `preventStrayRequests` derruba o teste. */
trait AsaasFixtures
{
    protected function setUp(): void
    {
        parent::setUp();
        Http::preventStrayRequests();
        AsaasClient::$retryDelaysMs = [1, 1, 1];
    }

    protected function tearDown(): void
    {
        AsaasClient::$retryDelaysMs = [1000, 4000, 10000];
        parent::tearDown();
    }

    /** CPF válido e único (cpfFromBase do original). */
    protected static function cpf(): string
    {
        $base = (string) random_int(100000000, 899999999);
        $digit = static function (string $s, int $weight): int {
            $sum = 0;
            foreach (str_split($s) as $d) {
                $sum += (int) $d * $weight--;
            }
            $r = $sum % 11;

            return $r < 2 ? 0 : 11 - $r;
        };
        $d1 = $digit($base, 10);

        return $base.$d1.$digit($base.$d1, 11);
    }

    protected static function todaySP(): string
    {
        return substr(gmdate('Y-m-d', time() - 3 * 3600), 0, 10);
    }

    protected static function addDays(string $iso, int $days): string
    {
        return Carbon::parse("{$iso}T12:00:00Z")->addDays($days)->format('Y-m-d');
    }

    /** Escritório provisionado (categorias e conta padrão vêm do seed). */
    protected function office(): array
    {
        $t = $this->createTenantWithOwner();
        Db::adminTx(fn () => app(TenantProvisioningService::class)->provision($t['tenant']->id, $t['user']->id));
        $t['account'] = FinancialAccount::admin()->where('tenantId', $t['tenant']->id)->where('isDefault', true)->firstOrFail();

        return $t;
    }

    /** `tenantWithCharge()`: escritório, cliente sem documento e lançamento de entrada. */
    protected function tenantWithCharge(): array
    {
        $t = $this->office();
        $category = FinancialCategory::admin()->where('tenantId', $t['tenant']->id)->where('allowsEntries', true)->where('name', 'Honorários')->firstOrFail();
        $t['doc'] = self::cpf();
        $t['contact'] = Contact::admin()->create(['tenantId' => $t['tenant']->id, 'kind' => 'PERSON', 'isClient' => true, 'name' => 'Cliente '.self::uid(), 'documents' => [], 'emails' => [['type' => 'PERSONAL', 'address' => 'cli-'.self::uid().'@teste.local']], 'createdById' => $t['user']->id]);
        $t['category'] = $category;
        $t['entry'] = FinancialEntry::admin()->create(['tenantId' => $t['tenant']->id, 'direction' => 'IN', 'kind' => 'STANDALONE', 'dueDate' => Carbon::now()->addDays(5), 'description' => 'Honorários iniciais', 'value' => '1500.00', 'categoryId' => $category->id, 'accountId' => $t['account']->id, 'counterpartId' => $t['contact']->id, 'createdById' => $t['user']->id]);

        return $t;
    }

    protected function connectSimulated(array $t, array $extra = []): void
    {
        $t['client']->post("/financial/accounts/{$t['account']->id}/asaas/connect", ['environment' => 'SIMULATED'] + $extra)->assertStatus(200);
    }

    protected function giveDocument(array $t): void
    {
        Contact::admin()->where('id', $t['contact']->id)->update(['documents' => json_encode(['cpf' => $t['doc']])]);
    }
}
