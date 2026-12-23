<?php

namespace Tests\Feature;

use App\Models\Membership;
use Tests\TestCase;

/** Responsável da transferência: só quem está ativo na equipe. */
class LancamentosTransferenciaTest extends TestCase
{
    use FinancialFixtures;

    public function test_transferencia_recusa_responsavel_que_saiu_da_equipe(): void
    {
        $o = $this->office();
        $c = $o['client'];
        $bank = $c->post('/financial/accounts', ['name' => 'Banco', 'kind' => 'OTHER'])->json('id');
        ['user' => $user] = $this->addMember($o['tenant']->id, 'COORDINATOR');
        $body = ['fromAccountId' => $o['defaultAccount']['id'], 'toAccountId' => $bank, 'date' => self::today(), 'value' => '1', 'description' => 'T', 'responsibleId' => $user->id];
        $c->post('/financial/transfers', $body)->assertStatus(201);
        Membership::admin()->where('tenantId', $o['tenant']->id)->where('userId', $user->id)->update(['status' => 'INACTIVE']);
        $c->post('/financial/transfers', $body)->assertStatus(422)->assertJsonPath('error.details.fieldErrors.0.path', 'responsibleId');
    }
}
