<?php

namespace Tests\Feature;

use App\Core\Jobs\JobsService;
use App\Models\Alert;
use App\Models\Consultation;
use App\Models\Contact;
use App\Models\Matter;
use App\Models\OutboundMessage;
use App\Models\Tenant;
use App\Models\UserPreference;
use App\Modules\Alerts\AlertsService;
use App\Modules\Auth\AuthService;
use App\Modules\Consultations\ConsultationWaitAlerts;
use Illuminate\Support\Carbon;
use Tests\TestCase;

/** "De quem é a vez" no atendimento: situação de espera, filtro da lista e aviso ao responsável depois de N dias. */
class ConsultationWaitingTest extends TestCase
{
    private function consultation(array $t, string $subject = 'Inventário'): string
    {
        $c = Contact::admin()->create(['tenantId' => $t['tenant']->id, 'kind' => 'PERSON', 'name' => 'Cliente '.self::uid(), 'isClient' => true, 'createdById' => $t['user']->id]);
        $res = $t['client']->post('/consultations', ['clientIds' => [$c->id], 'subject' => $subject, 'noteHtml' => '<p>Primeiro</p>']);
        $this->assertSame(201, $res->getStatusCode(), $res->getContent());

        return $res->json('id');
    }

    public function test_marca_a_vez_filtra_a_lista_e_encerrar_zera(): void
    {
        $t = $this->createTenantWithOwner();
        $client = $t['client'];
        $waitingClient = $this->consultation($t);
        $waitingOffice = $this->consultation($t);
        $free = $this->consultation($t);
        $res = $client->put("/consultations/$waitingClient/waiting", ['waitingOn' => 'CLIENT'])->assertStatus(200);
        $this->assertSame('CLIENT', $res->json('waitingOn'));
        $this->assertNotNull($res->json('waitingSince'));
        $this->assertArrayNotHasKey('waitingAlertedAt', $res->json());
        $client->put("/consultations/$waitingOffice/waiting", ['waitingOn' => 'OFFICE'])->assertStatus(200);
        $client->put("/consultations/$free/waiting", ['waitingOn' => 'OUTRO'])->assertStatus(422);

        $ids = static fn ($res) => array_column($res->json('items'), 'id');
        $this->assertSame([$waitingClient], $ids($client->get('/consultations?waitingOn=CLIENT')));
        $this->assertSame([$waitingOffice], $ids($client->get('/consultations?waitingOn=OFFICE')));
        $this->assertSame([$free], $ids($client->get('/consultations?waitingOn=NONE')));
        $row = collect($client->get('/consultations')->json('items'))->firstWhere('id', $waitingClient);
        $this->assertSame('CLIENT', $row['waitingOn']);

        // Repetir a mesma situação não reinicia a contagem; trocar reinicia.
        $since = Consultation::admin()->find($waitingClient)->waitingSince;
        Carbon::setTestNow(Carbon::now()->addHour());
        try {
            $client->put("/consultations/$waitingClient/waiting", ['waitingOn' => 'CLIENT'])->assertStatus(200);
            $this->assertTrue($since->eq(Consultation::admin()->find($waitingClient)->waitingSince));
        } finally {
            Carbon::setTestNow();
        }
        $client->put("/consultations/$waitingClient/waiting", ['waitingOn' => null])->assertStatus(200)->assertJsonPath('waitingOn', null);
        $client->put("/consultations/$waitingOffice/waiting", ['waitingOn' => 'CLIENT'])->assertStatus(200);

        // Encerrar zera a espera; encerrado não aceita espera.
        $client->post("/consultations/$waitingOffice/close")->assertStatus(200)->assertJsonPath('waitingOn', null);
        $client->put("/consultations/$waitingOffice/waiting", ['waitingOn' => 'CLIENT'])->assertStatus(422)->assertJsonPath('error.code', 'CONSULTATION_CLOSED');
    }

    public function test_avisa_o_responsavel_uma_vez_depois_do_limite_do_escritorio_e_nada_vai_ao_cliente(): void
    {
        $t = $this->createTenantWithOwner();
        $tenantId = $t['tenant']->id;
        $late = $this->consultation($t, 'Contrato social');
        $recent = $this->consultation($t, 'Recente');
        $office = $this->consultation($t, 'Aguardando o escritório');
        $t['client']->put("/consultations/$late/waiting", ['waitingOn' => 'CLIENT'])->assertStatus(200);
        $t['client']->put("/consultations/$recent/waiting", ['waitingOn' => 'CLIENT'])->assertStatus(200);
        $t['client']->put("/consultations/$office/waiting", ['waitingOn' => 'OFFICE'])->assertStatus(200);
        Consultation::admin()->where('id', $late)->update(['waitingSince' => Carbon::now()->subDays(4)]);
        Consultation::admin()->where('id', $recent)->update(['waitingSince' => Carbon::now()->subDays(2)]);
        Consultation::admin()->where('id', $office)->update(['waitingSince' => Carbon::now()->subDays(10)]);
        $emails = OutboundMessage::admin()->where('tenantId', $tenantId)->count();

        $jobs = app(JobsService::class);
        $this->assertContains(['name' => ConsultationWaitAlerts::CRON, 'pattern' => ConsultationWaitAlerts::CRON_PATTERN], $jobs->listCrons());
        $run = app(ConsultationWaitAlerts::class);
        $this->assertSame(1, $run->run(null, $tenantId)['alerted']);
        $alerts = Alert::admin()->where('tenantId', $tenantId)->where('link', "/app/consultations/$late")->get();
        $this->assertCount(1, $alerts);
        $this->assertSame($t['user']->id, $alerts[0]->userId);
        $this->assertStringStartsWith('Atendimento aguardando o cliente há 4 dias: Contrato social', $alerts[0]->title);
        $this->assertSame(0, Alert::admin()->where('tenantId', $tenantId)->whereIn('link', ["/app/consultations/$recent", "/app/consultations/$office"])->count());
        $this->assertSame($emails, OutboundMessage::admin()->where('tenantId', $tenantId)->count());

        // A rodada seguinte não repete; o limite vem do escritório.
        $this->assertSame(0, $run->run(null, $tenantId)['alerted']);
        Tenant::admin()->where('id', $tenantId)->update(['consultationWaitDays' => 1]);
        $this->assertSame(1, $run->run(null, $tenantId)['alerted']);
        $this->assertSame(1, Alert::admin()->where('tenantId', $tenantId)->where('link', "/app/consultations/$recent")->count());

        // Marcar de novo "Aguardando o cliente" abre outro período de espera, com aviso próprio.
        $t['client']->put("/consultations/$late/waiting", ['waitingOn' => 'OFFICE'])->assertStatus(200);
        $t['client']->put("/consultations/$late/waiting", ['waitingOn' => 'CLIENT'])->assertStatus(200);
        Consultation::admin()->where('id', $late)->update(['waitingSince' => Carbon::now()->subDays(2)]);
        $this->assertSame(1, $run->run(null, $tenantId)['alerted']);
        $this->assertSame(2, Alert::admin()->where('tenantId', $tenantId)->where('link', "/app/consultations/$late")->count());
    }

    public function test_preferencia_desligada_e_limite_configuravel_nas_configuracoes(): void
    {
        $t = $this->createTenantWithOwner();
        $tenantId = $t['tenant']->id;
        $id = $this->consultation($t);
        $t['client']->put("/consultations/$id/waiting", ['waitingOn' => 'CLIENT'])->assertStatus(200);
        Consultation::admin()->where('id', $id)->update(['waitingSince' => Carbon::now()->subDays(5)]);
        UserPreference::admin()->create(['notificationPrefs' => ['inApp' => ['consultationWaiting' => false]]] + AuthService::defaultPreferences($t['user']->id));
        app(ConsultationWaitAlerts::class)->run(null, $tenantId);
        $this->assertSame(0, Alert::admin()->where('tenantId', $tenantId)->where('link', "/app/consultations/$id")->count());

        $office = $t['client']->get('/office')->assertStatus(200);
        $this->assertSame(3, $office->json('consultationWaitDays'));
        $body = ['name' => $office->json('name'), 'practiceAreas' => [], 'consultationWaitDays' => 7];
        $t['client']->put('/office', $body)->assertStatus(200)->assertJsonPath('consultationWaitDays', 7);
        $t['client']->put('/office', ['consultationWaitDays' => 0] + $body)->assertStatus(422);
        $this->assertSame(7, Tenant::admin()->find($tenantId)->consultationWaitDays);
    }

    public function test_nao_avisa_responsavel_que_nao_ve_o_atendimento_de_processo_privado(): void
    {
        $t = $this->createTenantWithOwner();
        $tenantId = $t['tenant']->id;
        $outsider = $this->addMember($tenantId, 'AUTONOMOUS_LAWYER');
        $matter = Matter::admin()->create(['tenantId' => $tenantId, 'type' => 'CASE', 'title' => 'Sigiloso', 'visibility' => 'PRIVATE', 'responsibleId' => $t['user']->id, 'createdById' => $t['user']->id]);
        $id = $this->consultation($t, 'Atendimento sigiloso');
        Consultation::admin()->where('id', $id)->update(['matterId' => $matter->id, 'responsibleId' => $outsider['user']->id, 'waitingOn' => 'CLIENT', 'waitingSince' => Carbon::now()->subDays(5)]);
        $this->assertSame(1, app(ConsultationWaitAlerts::class)->run(null, $tenantId)['alerted']);
        $this->assertSame(0, Alert::admin()->where('tenantId', $tenantId)->where('link', "/app/consultations/$id")->count());
        // Um por período de espera: a rodada seguinte não tenta de novo.
        $this->assertNotNull(Consultation::admin()->find($id)->waitingAlertedAt);
    }

    public function test_periodo_novo_aberto_durante_a_rodada_nao_fica_marcado_como_avisado(): void
    {
        $t = $this->createTenantWithOwner();
        $tenantId = $t['tenant']->id;
        $id = $this->consultation($t);
        $t['client']->put("/consultations/$id/waiting", ['waitingOn' => 'CLIENT'])->assertStatus(200);
        Consultation::admin()->where('id', $id)->update(['waitingSince' => Carbon::now()->subDays(5)]);
        // Enquanto a rodada avisa o período antigo, alguém troca a vez e volta para "Aguardando o cliente".
        $this->partialMock(AlertsService::class, fn ($m) => $m->shouldReceive('notify')->once()->andReturnUsing(function () use ($t, $id) {
            $t['client']->put("/consultations/$id/waiting", ['waitingOn' => 'OFFICE'])->assertStatus(200);
            $t['client']->put("/consultations/$id/waiting", ['waitingOn' => 'CLIENT'])->assertStatus(200);

            return 1;
        }));
        $this->assertSame(1, app(ConsultationWaitAlerts::class)->run(null, $tenantId)['alerted']);
        $saved = Consultation::admin()->findOrFail($id);
        $this->assertSame('CLIENT', $saved->waitingOn);
        // O período novo continua sem aviso e recebe o seu quando passar do limite.
        $this->assertNull($saved->waitingAlertedAt);
    }
}
