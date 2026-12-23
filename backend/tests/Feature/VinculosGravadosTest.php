<?php

namespace Tests\Feature;

use App\Models\Consultation;
use App\Models\Contact;
use App\Models\Document;
use App\Models\FinancialAccount;
use App\Models\Matter;
use App\Models\MatterParty;
use App\Models\Membership;
use App\Models\Movement;
use App\Models\OdsignEnvelope;
use App\Models\Team;
use Tests\TestCase;

/**
 * O formulário manda de volta tudo o que está gravado: o responsável que saiu do escritório, a equipe sem membros e o
 * contato na lixeira, que já estavam no registro, não impedem corrigir o resto. A troca continua conferida.
 */
class VinculosGravadosTest extends TestCase
{
    private function contact(array $t, string $name, array $extra = []): Contact
    {
        return Contact::admin()->create($extra + ['tenantId' => $t['tenant']->id, 'kind' => 'PERSON', 'name' => $name, 'createdById' => $t['user']->id]);
    }

    private function matter(array $t, array $extra = []): Matter
    {
        return Matter::admin()->create($extra + ['tenantId' => $t['tenant']->id, 'type' => 'LAWSUIT', 'title' => 'x', 'instance' => 'FIRST', 'responsibleId' => $t['user']->id, 'createdById' => $t['user']->id, 'visibility' => 'PUBLIC']);
    }

    /** Pessoa do escritório já desativada em Usuários. */
    private function inactive(array $t): string
    {
        $member = $this->addMember($t['tenant']->id, 'AUTONOMOUS_LAWYER');
        Membership::admin()->where('tenantId', $t['tenant']->id)->where('userId', $member['user']->id)->update(['status' => 'INACTIVE']);

        return $member['user']->id;
    }

    public function test_processo_do_colega_desativado_aceita_edicao(): void
    {
        $t = $this->createTenantWithOwner();
        $left = $this->inactive($t);
        $matter = $this->matter($t, ['responsibleId' => $left]);
        $body = ['type' => 'LAWSUIT', 'instance' => 'FIRST', 'responsibleId' => $left, 'notes' => 'Nova', 'parties' => []];
        $t['client']->put("/matters/{$matter->id}", $body)->assertOk()->assertJsonPath('notes', 'Nova')->assertJsonPath('responsibleId', $left);

        // Trocar por quem saiu, ou cadastrar com ele, segue recusado.
        $other = $this->matter($t);
        $t['client']->put("/matters/{$other->id}", $body)->assertStatus(422)->assertJsonPath('error.details.fieldErrors.0.path', 'responsibleId');
        $client = $this->contact($t, 'Cliente');
        $t['client']->post('/matters', ['parties' => [['contactId' => $client->id, 'roleName' => 'Autor', 'isClient' => true, 'isMainClient' => true]]] + $body)->assertStatus(422)->assertJsonPath('error.details.fieldErrors.0.path', 'responsibleId');
    }

    public function test_processo_da_equipe_sem_membros_aceita_edicao(): void
    {
        $t = $this->createTenantWithOwner();
        [$team, $empty] = array_map(static fn ($name) => Team::admin()->create(['tenantId' => $t['tenant']->id, 'name' => $name])->id, ['Cível', 'Vazia']);
        $matter = $this->matter($t, ['responsibleId' => null, 'responsibleTeamId' => $team]);
        $body = ['type' => 'LAWSUIT', 'instance' => 'FIRST', 'responsibleTeamId' => $team, 'subject' => 'Cobrança', 'parties' => []];
        $t['client']->put("/matters/{$matter->id}", $body)->assertOk()->assertJsonPath('subject', 'Cobrança');
        $t['client']->put("/matters/{$matter->id}", ['responsibleTeamId' => $empty] + $body)->assertStatus(422)->assertJsonPath('error.details.fieldErrors.0.path', 'responsibleId');
    }

    public function test_processo_de_acesso_por_equipe_excluida_aceita_edicao(): void
    {
        $t = $this->createTenantWithOwner();
        $matter = $this->matter($t, ['visibility' => 'TEAM', 'teamId' => null]);
        $body = ['type' => 'LAWSUIT', 'instance' => 'FIRST', 'responsibleId' => $t['user']->id, 'visibility' => 'TEAM', 'teamId' => null, 'subject' => 'Cobrança', 'parties' => []];
        $t['client']->put("/matters/{$matter->id}", $body)->assertOk()->assertJsonPath('subject', 'Cobrança')->assertJsonPath('visibility', 'TEAM');
        // Escolher o acesso por equipe continua pedindo a equipe.
        $t['client']->put("/matters/{$this->matter($t)->id}", $body)->assertStatus(422)->assertJsonPath('error.details.fieldErrors.0.path', 'teamId');
    }

    public function test_processo_com_parte_na_lixeira_aceita_edicao(): void
    {
        $t = $this->createTenantWithOwner();
        [$gone, $other] = [$this->contact($t, 'Parte Antiga', ['deletedAt' => now()]), $this->contact($t, 'Outra na lixeira', ['deletedAt' => now()])];
        $matter = $this->matter($t, ['status' => 'CLOSED']);
        MatterParty::admin()->create(['tenantId' => $t['tenant']->id, 'matterId' => $matter->id, 'contactId' => $gone->id]);
        $party = static fn (string $id, bool $client = false) => ['contactId' => $id, 'isClient' => $client, 'isMainClient' => $client] + ($client ? ['roleName' => 'Autor'] : []);
        $body = ['type' => 'LAWSUIT', 'instance' => 'FIRST', 'responsibleId' => $t['user']->id, 'notes' => 'Nova'];
        $t['client']->put("/matters/{$matter->id}", $body + ['parties' => [$party($gone->id)]])->assertOk()->assertJsonPath('notes', 'Nova');
        $this->assertSame([$gone->id], MatterParty::admin()->where('matterId', $matter->id)->pluck('contactId')->all());

        // Outra parte entra junto da que já estava; a que está na lixeira e não estava no processo, não.
        $client = $this->contact($t, 'Cliente');
        $t['client']->put("/matters/{$matter->id}", $body + ['parties' => [$party($gone->id), $party($client->id, true)]])->assertOk();
        $t['client']->put("/matters/{$matter->id}", $body + ['parties' => [$party($client->id, true), $party($other->id)]])->assertStatus(422)->assertJsonPath('error.details.fieldErrors.0.path', 'parties[1].contactId');
    }

    public function test_atendimento_com_cliente_na_lixeira_ou_responsavel_que_saiu_aceita_edicao(): void
    {
        $t = $this->createTenantWithOwner();
        [$gone, $other] = [$this->contact($t, 'Cliente Antigo', ['deletedAt' => now()]), $this->contact($t, 'Outro na lixeira', ['deletedAt' => now()])];
        $left = $this->inactive($t);
        $row = Consultation::admin()->create(['tenantId' => $t['tenant']->id, 'subject' => 'Rescisao', 'clientIds' => [$gone->id], 'responsibleId' => $left, 'createdById' => $t['user']->id]);
        $body = ['subject' => 'Rescisão', 'clientIds' => [$gone->id], 'matterId' => null, 'responsibleId' => $left];
        $t['client']->put("/consultations/{$row->id}", $body)->assertOk()->assertJsonPath('subject', 'Rescisão');
        $t['client']->put("/consultations/{$row->id}", ['clientIds' => [$gone->id, $other->id]] + $body)->assertStatus(422)->assertJsonPath('error.details.fieldErrors.0.path', 'clientIds');
        $t['client']->put("/consultations/{$row->id}", ['responsibleId' => $this->inactive($t)] + $body)->assertStatus(422)->assertJsonPath('error.details.fieldErrors.0.path', 'responsibleId');
    }

    public function test_andamento_do_responsavel_que_saiu_aceita_edicao(): void
    {
        $t = $this->createTenantWithOwner();
        $matter = $this->matter($t);
        $left = $this->inactive($t);
        $row = Movement::admin()->create(['tenantId' => $t['tenant']->id, 'matterId' => $matter->id, 'source' => 'MANUAL', 'occurredAt' => now(), 'contentHtml' => '<p>Contato</p>', 'responsibleId' => $left, 'createdById' => $t['user']->id]);
        $body = ['contentHtml' => '<p>Contato feito</p>', 'date' => '2026-12-01', 'time' => null, 'responsibleId' => $left, 'shareWithClient' => false];
        $t['client']->put("/matters/{$matter->id}/movements/{$row->id}", $body)->assertOk()->assertJsonPath('contentHtml', '<p>Contato feito</p>');
        $t['client']->put("/matters/{$matter->id}/movements/{$row->id}", ['responsibleId' => $this->inactive($t)] + $body)->assertStatus(422)->assertJsonPath('error.details.fieldErrors.0.path', 'responsibleId');
    }

    public function test_documento_e_conta_com_contato_na_lixeira_aceitam_edicao(): void
    {
        $t = $this->createTenantWithOwner();
        [$gone, $other] = [$this->contact($t, 'Contato Antigo', ['deletedAt' => now()]), $this->contact($t, 'Outro na lixeira', ['deletedAt' => now()])];
        $left = $this->inactive($t);
        $document = Document::admin()->create(['tenantId' => $t['tenant']->id, 'kind' => 'LINK', 'description' => 'Contrato', 'url' => 'https://exemplo.test/a', 'contactId' => $gone->id, 'responsibleId' => $left, 'createdById' => $t['user']->id]);
        $body = ['description' => 'Contrato assinado', 'contactId' => $gone->id, 'responsibleId' => $left];
        $t['client']->put("/documents/{$document->id}", $body)->assertOk()->assertJsonPath('description', 'Contrato assinado');
        $t['client']->put("/documents/{$document->id}", ['contactId' => $other->id] + $body)->assertStatus(422)->assertJsonPath('error.details.fieldErrors.0.path', 'contactId');

        $file = Document::admin()->create(['tenantId' => $t['tenant']->id, 'kind' => 'FILE', 'description' => 'Procuração', 'contactId' => $gone->id, 'responsibleId' => $left, 'createdById' => $t['user']->id]);
        $t['client']->upload("/documents/{$file->id}/file", 'file', '%PDF-1.4 teste', 'a.pdf', ['description' => 'Procuração', 'contactId' => $gone->id, 'responsibleId' => $left])->assertSuccessful();

        $account = $t['client']->post('/financial/accounts', ['name' => 'Conta'])->assertSuccessful()->json();
        FinancialAccount::admin()->where('id', $account['id'])->update(['managerContactId' => $gone->id]);
        $body = ['name' => 'Conta corrente', 'managerContactId' => $gone->id, 'isDefault' => $account['isDefault'], 'isActive' => true];
        $t['client']->put("/financial/accounts/{$account['id']}", $body)->assertOk()->assertJsonPath('name', 'Conta corrente');
        $t['client']->put("/financial/accounts/{$account['id']}", ['managerContactId' => $other->id] + $body)->assertStatus(422)->assertJsonPath('error.details.fieldErrors.0.path', 'managerContactId');
    }

    public function test_envelope_com_contato_na_lixeira_aceita_a_troca_do_processo(): void
    {
        $t = $this->createTenantWithOwner();
        [$gone, $other] = [$this->contact($t, 'Contato Antigo', ['deletedAt' => now()]), $this->contact($t, 'Outro na lixeira', ['deletedAt' => now()])];
        $matter = $this->matter($t);
        $envelope = OdsignEnvelope::admin()->create(['tenantId' => $t['tenant']->id, 'odsignId' => 'e'.self::uid(), 'subject' => 'Contrato', 'status' => 'sent', 'origin' => 'ORVYA', 'recipientsText' => '', 'recipients' => [], 'contactId' => $gone->id]);
        $url = "/odsign/envelopes/{$envelope->id}";
        $t['client']->patch($url, ['contactId' => $gone->id, 'matterId' => $matter->id])->assertOk()->assertJsonPath('matter.id', $matter->id)->assertJsonPath('contact.id', $gone->id);
        $t['client']->patch($url, ['contactId' => $other->id, 'matterId' => $matter->id])->assertStatus(422)->assertJsonPath('error.details.fieldErrors.0.path', 'contactId');
        $t['client']->patch($url, ['contactId' => null])->assertOk()->assertJsonPath('contact', null)->assertJsonPath('matter.id', $matter->id);
    }
}
