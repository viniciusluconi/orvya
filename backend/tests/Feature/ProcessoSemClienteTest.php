<?php

namespace Tests\Feature;

use App\Core\Context\Ctx;
use App\Core\Context\MemberCtx;
use App\Models\Contact;
use App\Models\Matter;
use App\Models\MatterParty;
use App\Models\Membership;
use App\Modules\Captain\Office\OfficeWrites;
use Tests\TestCase;

/** Processo importado sem cliente marcado: os outros dados podem ser editados sem mexer nas partes. */
class ProcessoSemClienteTest extends TestCase
{
    /** O Assistente em nome da pessoa, como no chat. */
    private function assistant(array $t, callable $fn): mixed
    {
        $member = MemberCtx::from(Membership::admin()->where('tenantId', $t['tenant']->id)->where('userId', $t['user']->id)->firstOrFail());

        return Ctx::runAsTenant($t['tenant']->id, static fn () => $fn(app(OfficeWrites::class)), ['userId' => $t['user']->id, 'member' => $member]);
    }

    public function test_edita_os_demais_dados_sem_marcar_cliente_e_a_troca_de_partes_continua_exigindo(): void
    {
        $t = $this->createTenantWithOwner();
        $matter = Matter::admin()->create(['tenantId' => $t['tenant']->id, 'type' => 'LAWSUIT', 'title' => 'x', 'instance' => 'FIRST', 'responsibleId' => $t['user']->id, 'createdById' => $t['user']->id, 'visibility' => 'PUBLIC']);
        $parties = [];
        foreach (['Banco Alfa', 'Maria Beta'] as $name) {
            $contact = Contact::admin()->create(['tenantId' => $t['tenant']->id, 'kind' => 'PERSON', 'name' => $name, 'createdById' => $t['user']->id]);
            MatterParty::admin()->create(['tenantId' => $t['tenant']->id, 'matterId' => $matter->id, 'contactId' => $contact->id]);
            $parties[] = ['contactId' => $contact->id, 'contactName' => null, 'roleId' => null, 'roleName' => null, 'pole' => null, 'isClient' => false, 'isMainClient' => false];
        }
        $body = ['type' => 'LAWSUIT', 'instance' => 'FIRST', 'responsibleId' => $t['user']->id, 'subject' => 'Cobrança', 'notes' => 'Ligar para o cliente'];
        $t['client']->put("/matters/{$matter->id}", $body + ['parties' => $parties])->assertOk()->assertJsonPath('notes', 'Ligar para o cliente');
        $this->assertSame(2, MatterParty::admin()->where('matterId', $matter->id)->count());

        // Mexeu nas partes: a regra do cliente vale.
        foreach ([[$parties[0]], [], [['roleId' => 'inexistente'] + $parties[0], $parties[1]]] as $changed) {
            $t['client']->put("/matters/{$matter->id}", $body + ['parties' => $changed])->assertStatus(422)->assertJsonPath('error.details.fieldErrors.0.path', 'parties');
        }
        $this->assertSame(2, MatterParty::admin()->where('matterId', $matter->id)->count());

        // O Assistente edita pelo mesmo caminho.
        $card = $this->assistant($t, static fn (OfficeWrites $w) => $w->prepare('editar_processo', ['id' => $matter->id, 'observacoes' => 'Audiência confirmada']));
        $this->assertArrayNotHasKey('erro', $card, json_encode($card, JSON_UNESCAPED_UNICODE));
        $this->assistant($t, static fn (OfficeWrites $w) => $w->apply('editar_processo', $card['input']));
        $this->assertSame('Audiência confirmada', Matter::admin()->find($matter->id)->notes);
        $this->assertSame(2, MatterParty::admin()->where('matterId', $matter->id)->count());
    }

    public function test_assistente_avisa_que_a_exclusao_vai_para_a_lixeira(): void
    {
        $t = $this->createTenantWithOwner();
        $matter = Matter::admin()->create(['tenantId' => $t['tenant']->id, 'type' => 'CASE', 'title' => 'x', 'responsibleId' => $t['user']->id, 'createdById' => $t['user']->id, 'visibility' => 'PUBLIC']);
        $contact = Contact::admin()->create(['tenantId' => $t['tenant']->id, 'kind' => 'PERSON', 'name' => 'Maria Beta', 'createdById' => $t['user']->id]);
        foreach (['excluir_processo' => $matter->id, 'excluir_contato' => $contact->id] as $tool => $id) {
            $warning = $this->assistant($t, static fn (OfficeWrites $w) => $w->prepare($tool, ['id' => $id]))['card']['warning'];
            $this->assertStringContainsString('lixeira, onde fica por 30 dias', $warning);
            $this->assertStringNotContainsString('desfazer', $warning);
        }
    }
}
