<?php

namespace Tests\Feature;

use App\Models\Activity;
use App\Models\Alert;
use App\Models\Consultation;
use App\Models\Document;
use App\Models\Matter;
use App\Modules\Alerts\AlertsService;
use Illuminate\Support\Carbon;
use Tests\TestCase;

/**
 * Caixa de avisos: o aviso de uma atividade, de um documento ou de um atendimento some de quem deixou de ver o registro
 * (o processo ficou privado ou passou a outra equipe) e volta quando o acesso volta.
 */
class AlertsRecordScopeTest extends TestCase
{
    public function test_aviso_some_da_caixa_de_quem_deixou_de_ver_o_registro(): void
    {
        $t = $this->createTenantWithOwner();
        $tenantId = $t['tenant']->id;
        $owner = $t['user'];
        ['client' => $client, 'user' => $member] = $this->addMember($tenantId, 'SUPERVISED_LAWYER');
        $matter = Matter::admin()->create(['tenantId' => $tenantId, 'type' => 'LAWSUIT', 'title' => 'Processo '.self::uid(), 'visibility' => 'PUBLIC', 'responsibleId' => $owner->id, 'createdById' => $owner->id]);
        $activity = Activity::admin()->create(['tenantId' => $tenantId, 'type' => 'TASK', 'title' => 'Petição', 'dueDate' => Carbon::today(), 'matterId' => $matter->id, 'responsibleId' => $member->id, 'createdById' => $owner->id]);
        $doc = Document::admin()->create(['tenantId' => $tenantId, 'kind' => 'LINK', 'description' => 'Procuração', 'url' => 'https://exemplo.com.br/doc', 'matterId' => $matter->id, 'responsibleId' => $member->id, 'createdById' => $owner->id]);
        $consultation = Consultation::admin()->create(['tenantId' => $tenantId, 'subject' => 'Inventário', 'matterId' => $matter->id, 'responsibleId' => $member->id, 'createdById' => $owner->id]);
        $alerts = app(AlertsService::class);
        $alerts->notify($member->id, ['tenantId' => $tenantId, 'category' => 'TASK', 'title' => 'Tarefa: Petição', 'activityId' => $activity->id]);
        $alerts->notify($member->id, ['tenantId' => $tenantId, 'category' => 'CUSTOMER_PORTAL', 'title' => 'Cliente baixou: Procuração', 'documentId' => $doc->id]);
        $alerts->notify($member->id, ['tenantId' => $tenantId, 'category' => 'OTHER', 'title' => 'Aguardando: Inventário', 'consultationId' => $consultation->id]);
        $alerts->notify($member->id, ['tenantId' => $tenantId, 'category' => 'OTHER', 'title' => 'Aviso geral']);
        $saved = Alert::admin()->where('userId', $member->id)->get()->keyBy('title');
        $this->assertSame($activity->id, $saved['Tarefa: Petição']->activityId);
        $this->assertSame($doc->id, $saved['Cliente baixou: Procuração']->documentId);
        $this->assertSame($consultation->id, $saved['Aguardando: Inventário']->consultationId);

        $titles = fn () => collect($client->get('/alerts?limit=50')->assertOk()->json('items'))->pluck('title')->sort()->values()->all();
        $this->assertSame(['Aguardando: Inventário', 'Aviso geral', 'Cliente baixou: Procuração', 'Tarefa: Petição'], $titles());
        $this->assertSame(4, $client->get('/alerts/counts')->assertOk()->json('unread'));

        // O processo fica privado do titular: os avisos dos registros dele somem da lista, da contagem e do detalhe.
        Matter::admin()->where('id', $matter->id)->update(['visibility' => 'PRIVATE']);
        $this->assertSame(['Aviso geral'], $titles());
        $this->assertSame(1, $client->get('/alerts/counts')->assertOk()->json('unread'));
        foreach (['Tarefa: Petição', 'Cliente baixou: Procuração', 'Aguardando: Inventário'] as $title) {
            $client->get("/alerts/{$saved[$title]->id}")->assertStatus(404);
            $client->post("/alerts/{$saved[$title]->id}/read")->assertStatus(404);
        }
        // "Marcar todas como lidas" também não alcança os avisos escondidos.
        $client->post('/alerts/read-all', [])->assertOk()->assertJsonPath('updated', 1);
        $this->assertSame(3, Alert::admin()->where('userId', $member->id)->whereNull('readAt')->count());

        // O acesso volta: os avisos também.
        Matter::admin()->where('id', $matter->id)->update(['visibility' => 'PUBLIC']);
        $this->assertSame(['Aguardando: Inventário', 'Aviso geral', 'Cliente baixou: Procuração', 'Tarefa: Petição'], $titles());
        $client->get("/alerts/{$saved['Cliente baixou: Procuração']->id}")->assertOk();
    }
}
