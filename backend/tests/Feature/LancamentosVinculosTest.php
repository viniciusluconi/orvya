<?php

namespace Tests\Feature;

use App\Models\Contact;
use App\Models\FinancialEntry;
use Tests\TestCase;

/** Editar um lançamento sem trocar o processo nem o contato, quando a pessoa não vê o processo ou o contato foi excluído. */
class LancamentosVinculosTest extends TestCase
{
    use FinancialFixtures;

    private function lancamento(array $o, array $x = []): array
    {
        return $o['client']->post('/financial/entries', $x + ['direction' => 'IN', 'dueDate' => self::today(), 'counterpartId' => $o['contact']->id, 'description' => 'Honorários', 'value' => '100', 'categoryId' => self::cat($o, 'Honorários')['id'], 'accountId' => $o['defaultAccount']['id']])->assertStatus(201)->json();
    }

    public function test_processo_que_a_pessoa_nao_ve_continua_no_lancamento(): void
    {
        $o = $this->office();
        ['user' => $lawyer] = $this->addMember($o['tenant']->id, 'AUTONOMOUS_LAWYER');
        ['client' => $fin] = $this->addMember($o['tenant']->id, 'AUTONOMOUS_LAWYER', ['canAccessFinancial' => true]);
        $private = $this->newCase($o['tenant']->id, $lawyer->id, 'PRIVATE');
        $other = $this->newCase($o['tenant']->id, $lawyer->id, 'PRIVATE');
        $e = $this->lancamento($o, ['matterId' => $private->id]);
        $path = "/financial/entries/{$e['id']}";

        $fin->get($path)->assertOk()->assertJsonPath('matter', null)->assertJsonPath('matterId', $private->id);
        $fin->put($path, ['description' => 'Texto novo', 'matterId' => $private->id])->assertOk()->assertJsonPath('description', 'Texto novo');
        $this->assertSame($private->id, FinancialEntry::admin()->find($e['id'])->matterId);
        // Vincular outro processo que a pessoa não vê continua recusado; desvincular de propósito, não.
        $fin->put($path, ['matterId' => $other->id])->assertStatus(422)->assertJsonPath('error.details.fieldErrors.0.path', 'matterId');
        $fin->put($path, ['matterId' => null])->assertOk()->assertJsonPath('matterId', null);
    }

    public function test_lancamento_de_contato_excluido_segue_editavel(): void
    {
        $o = $this->office();
        $e = $this->lancamento($o);
        Contact::admin()->where('id', $o['contact']->id)->update(['deletedAt' => now()]);
        $gone = Contact::admin()->create(['tenantId' => $o['tenant']->id, 'kind' => 'PERSON', 'name' => 'Outro', 'createdById' => $o['user']->id, 'deletedAt' => now()]);
        $path = "/financial/entries/{$e['id']}";
        $o['client']->put($path, ['documentNumber' => 'NF 1', 'counterpartId' => $o['contact']->id])->assertOk()->assertJsonPath('documentNumber', 'NF 1');
        $o['client']->put($path, ['counterpartId' => $gone->id])->assertStatus(422)->assertJsonPath('error.details.fieldErrors.0.path', 'counterpartId');
    }
}
