<?php

namespace Tests\Feature;

use App\Core\Context\Ctx;
use App\Core\Context\MemberCtx;
use App\Models\Contact;
use App\Models\Matter;
use App\Models\MatterInstance;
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

    public function test_parte_na_lixeira_nao_impede_editar_os_demais_dados(): void
    {
        $t = $this->createTenantWithOwner();
        $matter = Matter::admin()->create(['tenantId' => $t['tenant']->id, 'type' => 'LAWSUIT', 'title' => 'x', 'instance' => 'FIRST', 'status' => 'CLOSED', 'responsibleId' => $t['user']->id, 'createdById' => $t['user']->id, 'visibility' => 'PUBLIC']);
        $contact = static fn (string $name) => Contact::admin()->create(['tenantId' => $t['tenant']->id, 'kind' => 'PERSON', 'name' => $name, 'createdById' => $t['user']->id, 'deletedAt' => now()]);
        $kept = $contact('Maria Beta');
        MatterParty::admin()->create(['tenantId' => $t['tenant']->id, 'matterId' => $matter->id, 'contactId' => $kept->id]);
        $body = static fn (string $id) => ['type' => 'LAWSUIT', 'instance' => 'FIRST', 'responsibleId' => $t['user']->id, 'notes' => 'Caixa 12', 'parties' => [['contactId' => $id, 'isClient' => false]]];
        $t['client']->put("/matters/{$matter->id}", $body($kept->id))->assertOk()->assertJsonPath('notes', 'Caixa 12');
        // Contato excluído não entra como parte nova.
        $t['client']->put("/matters/{$matter->id}", $body($contact('Outro')->id))->assertStatus(422);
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
        // A descrição que o modelo lê diz o mesmo que o cartão.
        $descriptions = array_column($this->assistant($t, static fn (OfficeWrites $w) => $w->tools()), 'description', 'name');
        foreach (['excluir_processo', 'excluir_contato', 'excluir_atividade'] as $tool) {
            $this->assertStringContainsString('na lixeira por 30 dias', $descriptions[$tool], $tool);
            $this->assertStringNotContainsString('Não tem volta', $descriptions[$tool], $tool);
        }
    }

    public function test_assistente_avisa_do_monitoramento_ao_encerrar_e_ao_reabrir(): void
    {
        $t = $this->createTenantWithOwner();
        $create = static fn (array $extra) => Matter::admin()->create($extra + ['tenantId' => $t['tenant']->id, 'type' => 'LAWSUIT', 'title' => 'x', 'instance' => 'FIRST', 'cnjNumber' => '10001236420268260100', 'responsibleId' => $t['user']->id, 'createdById' => $t['user']->id, 'visibility' => 'PUBLIC']);
        $warning = fn (Matter $m, array $in) => $this->assistant($t, static fn (OfficeWrites $w) => $w->prepare('editar_processo', ['id' => $m->id] + $in))['card']['warning'] ?? null;
        $monitored = $create(['isMonitored' => true, 'monitorStatus' => 'LINKED']);
        $this->assertSame('O monitoramento no tribunal será desligado e não volta sozinho se o processo for ativado de novo.', $warning($monitored, ['situacao' => 'encerrado']));
        $this->assertNull($warning($monitored, ['assunto' => 'Cobrança']));
        // Só o recurso é monitorado: encerrar também o desliga.
        $appeal = $create(['cnjNumber' => null]);
        $this->assertNull($warning($appeal, ['situacao' => 'encerrado']));
        MatterInstance::admin()->create(['tenantId' => $t['tenant']->id, 'matterId' => $appeal->id, 'kind' => 'APPEAL', 'instance' => 'SECOND', 'isMonitored' => true]);
        $this->assertStringContainsString('será desligado', (string) $warning($appeal, ['situacao' => 'encerrado']));

        $closed = $create(['status' => 'CLOSED', 'cnjNumber' => '10001254920268260100']);
        $this->assertSame('O monitoramento no tribunal segue desligado: para voltar a buscar andamentos, use “Vincular ao tribunal” na página do processo.', $warning($closed, ['situacao' => 'ativo']));
        $this->assertNull($warning($create(['type' => 'CASE', 'status' => 'CLOSED', 'cnjNumber' => null]), ['situacao' => 'ativo']));
    }
}
