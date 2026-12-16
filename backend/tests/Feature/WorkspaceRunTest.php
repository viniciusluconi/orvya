<?php

namespace Tests\Feature;

use App\Models\Activity;
use App\Models\Matter;
use App\Modules\Activities\ActivityUtils;
use Tests\TestCase;

/** Modo prazo, um a um: a fila dos cartões "Hoje" e "Atrasados" bate com o número do cartão. */
class WorkspaceRunTest extends TestCase
{
    public function test_fila_de_hoje_e_dos_atrasados_com_o_processo_atras_e_so_o_que_o_usuario_ve(): void
    {
        $t = $this->createTenantWithOwner();
        $tenantId = $t['tenant']->id;
        $u = $t['user']->id;
        $today = ActivityUtils::spToday();
        $matter = Matter::admin()->create(['tenantId' => $tenantId, 'type' => 'LAWSUIT', 'title' => 'Processo '.self::uid(), 'visibility' => 'PUBLIC', 'responsibleId' => $u, 'createdById' => $u]);
        $private = Matter::admin()->create(['tenantId' => $tenantId, 'type' => 'CASE', 'title' => 'Privado', 'visibility' => 'PRIVATE', 'responsibleId' => $u, 'createdById' => $u]);
        $act = static fn (string $title, string $due, array $extra = []) => Activity::admin()->create($extra + ['tenantId' => $tenantId, 'type' => 'DEADLINE', 'title' => $title, 'dueDate' => ActivityUtils::pureDate($due), 'responsibleId' => $u, 'createdById' => $u]);
        $act('Contestação', $today, ['matterId' => $matter->id]);
        $act('Réplica', $today);
        $old = $act('Recurso', ActivityUtils::addDaysIso($today, -5), ['matterId' => $matter->id]);
        $older = $act('Embargos', ActivityUtils::addDaysIso($today, -9));
        $act('Cumprido', ActivityUtils::addDaysIso($today, -3), ['status' => 'DONE']);
        $act('Amanhã', ActivityUtils::addDaysIso($today, 1));
        $act('Privado atrasado', ActivityUtils::addDaysIso($today, -2), ['matterId' => $private->id]);

        $client = $t['client'];
        $summary = $client->get('/workspace/summary')->assertStatus(200);
        $todayRun = $client->get('/workspace/run?scope=today')->assertStatus(200);
        $this->assertSame($summary->json('commitments.today'), $todayRun->json('total'));
        $this->assertEqualsCanonicalizing(['Contestação', 'Réplica'], array_column($todayRun->json('items'), 'title'));
        $overdue = $client->get('/workspace/run?scope=overdue')->assertStatus(200);
        $this->assertSame($summary->json('commitments.overdue'), $overdue->json('total'));
        $this->assertSame(['Embargos', 'Recurso', 'Privado atrasado'], array_column($overdue->json('items'), 'title'));
        $this->assertSame([$older->id, $old->id], array_slice(array_column($overdue->json('items'), 'id'), 0, 2));
        $this->assertSame($matter->id, $overdue->json('items.1.matterId'));

        // Quem não vê o processo privado não recebe a atividade dele na fila.
        $member = $this->addMember($tenantId, 'AUTONOMOUS_LAWYER');
        $memberOverdue = $member['client']->get('/workspace/run?scope=overdue')->assertStatus(200);
        $this->assertNotContains('Privado atrasado', array_column($memberOverdue->json('items'), 'title'));
        $this->assertSame($member['client']->get('/workspace/summary')->json('commitments.overdue'), $memberOverdue->json('total'));
        $client->get('/workspace/run?scope=semana')->assertStatus(422);
    }
}
