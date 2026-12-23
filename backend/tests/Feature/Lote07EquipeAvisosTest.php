<?php

namespace Tests\Feature;

use App\Core\Jobs\JobsService;
use App\Models\Activity;
use App\Models\Alert;
use App\Models\Membership;
use App\Models\OutboundMessage;
use App\Models\TeamMember;
use Illuminate\Support\Carbon;
use Tests\TestCase;

/** Prazo cujo responsável não entra mais no escritório: o aviso vai a um administrador, e o lembrete não se gasta à toa. */
class Lote07EquipeAvisosTest extends TestCase
{
    use ActivitiesHelpers;

    private function prazo(string $tenantId, string $criador, array $dados): Activity
    {
        return Activity::admin()->create($dados + ['tenantId' => $tenantId, 'type' => 'DEADLINE', 'title' => 'Contestação', 'status' => 'OPEN', 'createdById' => $criador, 'dueDate' => $this->addDays($this->spToday(), 2), 'alertAmount' => 3, 'alertUnit' => 'DAYS']);
    }

    private function desativa(string $tenantId, string $userId): void
    {
        Membership::admin()->where('tenantId', $tenantId)->where('userId', $userId)->update(['status' => 'INACTIVE']);
    }

    /** @return list<array{0: string, 1: string, 2: string|null}> */
    private function avisos(string $tenantId): array
    {
        return Alert::admin()->where('tenantId', $tenantId)->orderBy('createdAt')->get()->map(static fn (Alert $a) => [$a->userId, $a->title, $a->body])->all();
    }

    private function roda(string $job, string $tenantId, ?string $now = null): void
    {
        app(JobsService::class)->runNow($job, ['tenantId' => $tenantId, 'now' => $now ?? Carbon::now()->toIso8601String()]);
    }

    public function test_lembrete_sem_responsavel_ativo_avisa_o_titular(): void
    {
        ['user' => $titular, 'tenant' => $t] = $this->createTenantWithOwner();
        $saiu = $this->addMember($t->id, 'AUTONOMOUS_LAWYER')['user'];
        $equipe = $this->makeTeam($t->id, 'Prazos', [$saiu->id]);
        $this->desativa($t->id, $saiu->id);
        $this->prazo($t->id, $titular->id, ['title' => 'Da pessoa', 'responsibleId' => $saiu->id]);
        $this->prazo($t->id, $titular->id, ['title' => 'Da equipe', 'responsibleTeamId' => $equipe->id]);
        $this->roda('activities.alerts', $t->id);
        $avisos = $this->avisos($t->id);
        $this->assertEqualsCanonicalizing([[$titular->id, 'Prazo se aproximando: Da pessoa'], [$titular->id, 'Prazo se aproximando: Da equipe']], array_map(static fn ($a) => [$a[0], $a[1]], $avisos));
        $this->assertStringContainsString('Defina outro responsável', $avisos[0][2]);
        // Avisado uma vez só.
        $this->roda('activities.alerts', $t->id);
        $this->assertCount(2, $this->avisos($t->id));
    }

    public function test_responsavel_que_nao_ve_o_processo_restrito_nao_gasta_o_lembrete(): void
    {
        ['user' => $titular, 'tenant' => $t] = $this->createTenantWithOwner();
        $semAcesso = $this->addMember($t->id, 'AUTONOMOUS_LAWYER')['user'];
        $processo = $this->newMatter($t->id, $titular->id, ['visibility' => 'PRIVATE']);
        $this->prazo($t->id, $titular->id, ['responsibleId' => $semAcesso->id, 'matterId' => $processo->id]);
        $this->roda('activities.alerts', $t->id);
        $this->assertSame([$titular->id], array_column($this->avisos($t->id), 0));
    }

    public function test_com_envolvido_ativo_o_lembrete_segue_so_para_ele(): void
    {
        ['user' => $titular, 'tenant' => $t] = $this->createTenantWithOwner();
        $saiu = $this->addMember($t->id, 'AUTONOMOUS_LAWYER')['user'];
        $envolvido = $this->addMember($t->id, 'COLLABORATOR')['user'];
        $this->desativa($t->id, $saiu->id);
        $a = $this->prazo($t->id, $titular->id, ['responsibleId' => $saiu->id]);
        $a->participants()->create(['tenantId' => $t->id, 'userId' => $envolvido->id]);
        $this->roda('activities.alerts', $t->id);
        $this->assertSame([$envolvido->id], array_column($this->avisos($t->id), 0));
    }

    public function test_sem_ninguem_para_avisar_o_lembrete_fica_para_quem_assumir(): void
    {
        ['user' => $titular, 'tenant' => $t] = $this->createTenantWithOwner();
        $saiu = $this->addMember($t->id, 'AUTONOMOUS_LAWYER')['user'];
        $equipe = $this->makeTeam($t->id, 'Prazos', [$saiu->id]);
        $this->desativa($t->id, $saiu->id);
        $this->desativa($t->id, $titular->id);
        $prazo = $this->prazo($t->id, $titular->id, ['responsibleTeamId' => $equipe->id]);
        $this->roda('activities.alerts', $t->id);
        $this->assertNull(Activity::admin()->find($prazo->id)->alertSentAt);
        $novo = $this->addMember($t->id, 'AUTONOMOUS_LAWYER')['user'];
        TeamMember::admin()->create(['tenantId' => $t->id, 'teamId' => $equipe->id, 'userId' => $novo->id]);
        $this->roda('activities.alerts', $t->id);
        $this->assertSame([[$novo->id, 'Prazo se aproximando: Contestação']], array_map(static fn ($a) => [$a[0], $a[1]], $this->avisos($t->id)));
    }

    public function test_atrasada_e_resumos_do_dia_sem_responsavel_ativo_chegam_ao_titular(): void
    {
        ['user' => $titular, 'tenant' => $t, 'email' => $email] = $this->createTenantWithOwner();
        $this->userPreferences($titular->id, ['dailyDigest' => 'EVERY_DAY', 'dailyReport' => 'EVERY_DAY', 'email' => [], 'inApp' => []]);
        $saiu = $this->addMember($t->id, 'AUTONOMOUS_LAWYER')['user'];
        $equipe = $this->makeTeam($t->id, 'Prazos', [$saiu->id]);
        $this->desativa($t->id, $saiu->id);
        $ontem = $this->addDays($this->spToday(), -1);
        $this->prazo($t->id, $titular->id, ['title' => 'Vencida', 'responsibleId' => $saiu->id, 'dueDate' => $ontem]);
        $this->prazo($t->id, $titular->id, ['title' => 'Vencida da equipe', 'responsibleTeamId' => $equipe->id, 'dueDate' => $ontem]);
        $this->prazo($t->id, $titular->id, ['title' => 'Prazo de hoje', 'responsibleId' => $saiu->id, 'dueDate' => $this->spToday(), 'alertAmount' => null, 'alertUnit' => null]);
        $this->roda('activities.overdue', $t->id);
        $this->assertSame([[$titular->id, 'Tarefas atrasadas', '2 atividades atrasadas estão com quem não tem mais acesso ao escritório. Defina outro responsável.']], $this->avisos($t->id));
        foreach (['alerts.dailyDigest', 'alerts.dailyReport'] as $job) {
            $this->roda($job, $t->id);
            $this->assertStringContainsString('Prazo de hoje', (string) OutboundMessage::admin()->where('tenantId', $t->id)->where('to', $email)->where('template', $job)->firstOrFail()->payload['html']);
        }
    }

    public function test_atrasada_e_resumos_vao_ao_administrador_que_ve_a_atividade(): void
    {
        ['user' => $titular, 'tenant' => $t] = $this->createTenantWithOwner();
        ['user' => $coordenador, 'email' => $email] = $this->addMember($t->id, 'COORDINATOR', ['isAdmin' => true]);
        // O titular administra o escritório sem ser coordenador: não vê todo processo restrito.
        Membership::admin()->where('tenantId', $t->id)->where('userId', $titular->id)->update(['profile' => 'AUTONOMOUS_LAWYER']);
        foreach ([$titular, $coordenador] as $u) {
            $this->userPreferences($u->id, ['dailyDigest' => 'EVERY_DAY', 'dailyReport' => 'EVERY_DAY', 'email' => [], 'inApp' => []]);
        }
        $saiu = $this->addMember($t->id, 'AUTONOMOUS_LAWYER')['user'];
        $restrito = $this->newMatter($t->id, $saiu->id, ['visibility' => 'PRIVATE']);
        $this->desativa($t->id, $saiu->id);
        $ontem = $this->addDays($this->spToday(), -1);
        $semLembrete = ['responsibleId' => $saiu->id, 'alertAmount' => null, 'alertUnit' => null];
        $this->prazo($t->id, $titular->id, $semLembrete + ['title' => 'Vencida', 'dueDate' => $ontem]);
        $this->prazo($t->id, $saiu->id, $semLembrete + ['title' => 'Vencida restrita', 'dueDate' => $ontem, 'matterId' => $restrito->id]);
        $this->prazo($t->id, $saiu->id, $semLembrete + ['title' => 'Outra restrita', 'dueDate' => $ontem, 'matterId' => $restrito->id]);
        $this->prazo($t->id, $saiu->id, $semLembrete + ['title' => 'Restrita de hoje', 'dueDate' => $this->spToday(), 'matterId' => $restrito->id]);
        $this->roda('activities.overdue', $t->id);
        $this->assertEqualsCanonicalizing([
            [$titular->id, 'Tarefas atrasadas', '1 atividade atrasada está com quem não tem mais acesso ao escritório. Defina outro responsável.'],
            [$coordenador->id, 'Tarefas atrasadas', '2 atividades atrasadas estão com quem não tem mais acesso ao escritório. Defina outro responsável.'],
        ], $this->avisos($t->id));
        foreach (['alerts.dailyDigest', 'alerts.dailyReport'] as $job) {
            $this->roda($job, $t->id);
            $resumos = OutboundMessage::admin()->where('tenantId', $t->id)->where('template', $job)->get();
            $this->assertSame([$email], $resumos->pluck('to')->all());
            $this->assertStringContainsString('Restrita de hoje', (string) $resumos[0]->payload['html']);
        }

        // Sem coordenador ativo ninguém vê as restritas: o titular segue avisado de todas.
        $this->desativa($t->id, $coordenador->id);
        Alert::admin()->where('tenantId', $t->id)->delete();
        $this->roda('activities.overdue', $t->id);
        $this->assertSame([[$titular->id, 'Tarefas atrasadas', '3 atividades atrasadas estão com quem não tem mais acesso ao escritório. Defina outro responsável.']], $this->avisos($t->id));
    }
}
