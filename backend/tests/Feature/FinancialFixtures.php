<?php

namespace Tests\Feature;

use App\Core\Database\Db;
use App\Core\Services\StorageService;
use App\Models\Contact;
use App\Models\Matter;
use App\Models\Tenant;
use App\Models\User;
use App\Modules\Billing\BillingUtil;
use App\Modules\Tenants\TenantProvisioningService;
use Illuminate\Testing\TestResponse;
use Tests\ApiClient;

/** Cenário dos testes de financeiro, faturamento e cobranças: escritório provisionado, cliente e caso, como o `setup()` do original. */
trait FinancialFixtures
{
    protected function setUp(): void
    {
        parent::setUp();
        app(StorageService::class)->ensureBucket();
    }

    /** @return array{client: ApiClient, user: User, tenant: Tenant, contact: Contact, matter: Matter, defaultAccount: array<string, mixed>, cats: array<string, mixed>} */
    protected function office(): array
    {
        $o = $this->createTenantWithOwner();
        // O auxiliar de teste cria só o escritório; categorias, centros de custo, conta padrão e numeração vêm do seed.
        Db::adminTx(fn () => app(TenantProvisioningService::class)->provision($o['tenant']->id, $o['user']->id));
        $o['contact'] = Contact::admin()->create(['tenantId' => $o['tenant']->id, 'kind' => 'COMPANY', 'isClient' => true, 'name' => 'Cliente '.self::uid(), 'createdById' => $o['user']->id]);
        $o['matter'] = $this->newCase($o['tenant']->id, $o['user']->id);
        $o['cats'] = $o['client']->get('/financial/categories')->json();
        $o['defaultAccount'] = $o['client']->get('/financial/accounts')->json(0);

        return $o;
    }

    protected function newCase(string $tenantId, string $userId, string $visibility = 'PUBLIC'): Matter
    {
        return Matter::admin()->create(['tenantId' => $tenantId, 'type' => 'CASE', 'title' => 'Caso '.self::uid(), 'visibility' => $visibility, 'responsibleId' => $userId, 'createdById' => $userId]);
    }

    /** Categoria do seed pelo nome, inclusive subcategorias. @param array{cats: array<string, mixed>} $o */
    protected static function cat(array $o, string $name): array
    {
        foreach ($o['cats']['items'] as $c) {
            foreach ([$c, ...$c['children']] as $candidate) {
                if ($candidate['name'] === $name) {
                    return $candidate;
                }
            }
        }
        self::fail("Categoria não encontrada: $name");
    }

    protected static function today(): string
    {
        return BillingUtil::todayIsoSP();
    }

    /** Honorários (1000 + 500) e uma despesa (200) a faturar, como `billable()` do original. */
    protected function billable(): array
    {
        $s = $this->office();
        $links = ['matterId' => $s['matter']->id, 'clientId' => $s['contact']->id, 'responsibleId' => $s['user']->id];
        $today = self::today();
        $s['hons'] = $s['client']->post('/honoraries', ['items' => [['dueDate' => $today, 'value' => '1000', 'description' => 'Parcela 1'], ['dueDate' => $today, 'value' => '500', 'description' => 'Parcela 2']]] + $links)->assertStatus(201)->json();
        $s['exp'] = $s['client']->post('/expenses', ['kind' => 'CLIENT_EXPENSE', 'items' => [['date' => $today, 'value' => '200', 'description' => 'Custas']]] + $links)->assertStatus(201)->json();

        return $s;
    }

    protected static function fieldPaths(TestResponse $response): array
    {
        return array_column($response->json('error.details.fieldErrors'), 'path');
    }
}
