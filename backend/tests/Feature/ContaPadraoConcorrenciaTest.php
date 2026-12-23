<?php

namespace Tests\Feature;

use App\Models\FinancialAccount;
use App\Models\FinancialCategory;
use Tests\TestCase;

/** Duas pessoas mexendo na conta padrão (ou criando a categoria de transferência) ao mesmo tempo: a segunda espera a primeira. */
class ContaPadraoConcorrenciaTest extends TestCase
{
    use ConcorrenciaReal, FinancialFixtures;

    protected function tearDown(): void
    {
        $this->stopServer();
        parent::tearDown();
    }

    public function test_contas_salvas_como_padrao_ao_mesmo_tempo_deixam_uma_so_padrao(): void
    {
        $o = $this->office();
        $other = $o['client']->post('/financial/accounts', ['name' => 'Outra', 'kind' => 'OTHER'])->assertStatus(201)->json('id');
        $this->startServer();
        $this->holdAdvisory("{$o['tenant']->id}:default-account");
        $this->fire($this->request($o['client'], 'POST', '/financial/accounts', ['name' => 'A', 'kind' => 'OTHER', 'isDefault' => true]), lockType: 'advisory');
        $this->fire($this->request($o['client'], 'POST', '/financial/accounts', ['name' => 'B', 'kind' => 'OTHER', 'isDefault' => true]), lockType: 'advisory');
        $this->fire($this->request($o['client'], 'PUT', "/financial/accounts/$other", ['name' => 'Outra', 'kind' => 'OTHER', 'isDefault' => true, 'isActive' => true]), lockType: 'advisory');
        $this->release();
        $this->assertSame([200, 201, 201], self::statuses($this->finish()));
        $this->assertSame(1, FinancialAccount::admin()->where('tenantId', $o['tenant']->id)->where('isDefault', true)->count());
    }

    public function test_primeiras_transferencias_ao_mesmo_tempo_criam_uma_so_categoria(): void
    {
        $o = $this->office();
        $to = $o['client']->post('/financial/accounts', ['name' => 'Destino', 'kind' => 'OTHER'])->assertStatus(201)->json('id');
        $body = ['fromAccountId' => $o['defaultAccount']['id'], 'toAccountId' => $to, 'date' => self::today(), 'value' => '10', 'description' => 'Transferência', 'responsibleId' => $o['user']->id];
        $this->startServer();
        $this->holdAdvisory("{$o['tenant']->id}:transfer-category");
        $this->fire($this->request($o['client'], 'POST', '/financial/transfers', $body), lockType: 'advisory');
        $this->fire($this->request($o['client'], 'POST', '/financial/transfers', $body), lockType: 'advisory');
        $this->release();
        $this->assertSame([201, 201], self::statuses($this->finish()));
        $this->assertSame(1, FinancialCategory::admin()->where('tenantId', $o['tenant']->id)->where('defaultFor', 'TRANSFER')->count());
    }
}
