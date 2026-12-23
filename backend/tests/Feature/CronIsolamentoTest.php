<?php

namespace Tests\Feature;

use App\Core\Context\Ctx;
use App\Core\Context\RequestCtx;
use App\Core\Database\Db;
use App\Core\Jobs\JobsService;
use App\Core\Services\AuditService;
use App\Core\Services\MailService;
use App\Core\Services\StorageService;
use App\Models\Activity;
use App\Models\Alert;
use App\Models\Contact;
use App\Models\Membership;
use App\Models\OutboundMessage;
use App\Models\Tenant;
use App\Models\User;
use App\Modules\Activities\ActivitiesService;
use App\Modules\Activities\ActivityJobsService;
use App\Modules\Alerts\AlertsService;
use App\Modules\Tenants\PlanLimitsService;
use Illuminate\Support\Carbon;
use Tests\TestCase;

/**
 * Isolamento por escritório nos crons e jobs (intenção de cron-isolation.test.ts): uma rodada que percorre vários
 * escritórios não mistura dados entre eles, o escritório do payload restringe a rodada, e um job que roda com o
 * contexto de um escritório não lê nem grava linhas de outro pelo papel de runtime (RLS).
 * A falha de um escritório não interromper os demais já é coberta em ActivitiesJobsTest, FinancialBillsTest e ChargesTest.
 */
class CronIsolamentoTest extends TestCase
{
    /** Quarta-feira, dia útil; a meia-noite de Brasília é 03h UTC. */
    private const TODAY = '2026-11-11';

    private const NOW = '2026-11-11T12:00:00Z';

    /** @param list<string> $tenants */
    private function jobsFor(array $tenants): ActivityJobsService
    {
        return new class($tenants, app(AlertsService::class), app(MailService::class), app(AuditService::class), app(ActivitiesService::class), app(StorageService::class), app(PlanLimitsService::class)) extends ActivityJobsService
        {
            /** @param list<string> $tenants */
            public function __construct(private array $tenants, AlertsService $alerts, MailService $mail, AuditService $audit, ActivitiesService $activities, StorageService $storage, PlanLimitsService $limits)
            {
                parent::__construct($alerts, $mail, $audit, $activities, $storage, $limits);
            }

            protected function activeTenants(?string $only): array
            {
                return $only ? array_values(array_intersect($this->tenants, [$only])) : $this->tenants;
            }
        };
    }

    private function task(Tenant $tenant, User $responsible, string $due, string $title = 'Tarefa'): Activity
    {
        return Activity::admin()->create(['tenantId' => $tenant->id, 'type' => 'TASK', 'title' => $title, 'status' => 'OPEN', 'dueDate' => Carbon::parse($due.'T00:00:00Z'), 'responsibleId' => $responsible->id, 'createdById' => $responsible->id]);
    }

    /** Pessoa com vínculo ativo nos dois escritórios, e uma segunda pessoa só no primeiro. @return array{a: Tenant, b: Tenant, both: User, onlyA: User} */
    private function twoOffices(): array
    {
        ['tenant' => $a, 'user' => $both] = $this->createTenantWithOwner();
        ['tenant' => $b] = $this->createTenantWithOwner();
        Membership::admin()->create(['tenantId' => $b->id, 'userId' => $both->id, 'profile' => 'AUTONOMOUS_LAWYER', 'status' => 'ACTIVE', 'acceptedAt' => Carbon::now()]);
        ['user' => $onlyA] = $this->addMember($a->id, 'AUTONOMOUS_LAWYER');

        return ['a' => $a, 'b' => $b, 'both' => $both, 'onlyA' => $onlyA];
    }

    public function test_atrasadas_contam_cada_escritorio_separado_e_so_avisam_quem_e_do_escritorio(): void
    {
        ['a' => $a, 'b' => $b, 'both' => $both, 'onlyA' => $onlyA] = $this->twoOffices();
        $this->task($a, $both, '2026-11-02');
        $this->task($a, $both, '2026-11-03');
        $this->task($b, $both, '2026-11-04');
        // Em B, a segunda pessoa tem vínculo inativo (a FK composta exige o vínculo): a atividade dela não vira aviso.
        Membership::admin()->create(['tenantId' => $b->id, 'userId' => $onlyA->id, 'profile' => 'AUTONOMOUS_LAWYER', 'status' => 'INACTIVE']);
        $this->task($b, $onlyA, '2026-11-04');

        $result = $this->jobsFor([$a->id, $b->id])->overdue(Carbon::parse(self::NOW));

        // O terceiro aviso é o do titular de B: a tarefa de quem não é do escritório está sem ninguém para receber.
        $this->assertSame(['notified' => 3, 'failed' => 0], $result);
        $alerts = Alert::admin()->where('userId', $both->id)->where('title', 'Tarefas atrasadas')->get()->pluck('body', 'tenantId')->all();
        $this->assertSame([$a->id => 'Você possui 2 atividades atrasadas.', $b->id => 'Você possui 1 atividade atrasada.'], $alerts);
        $this->assertSame(0, Alert::admin()->where('userId', $onlyA->id)->count());
    }

    public function test_resumo_do_dia_sai_por_escritorio_com_os_compromissos_de_cada_um(): void
    {
        ['a' => $a, 'b' => $b, 'both' => $both] = $this->twoOffices();
        $this->task($a, $both, self::TODAY, 'Do primeiro');
        $this->task($b, $both, self::TODAY, 'Do segundo 1');
        $this->task($b, $both, self::TODAY, 'Do segundo 2');

        $result = $this->jobsFor([$a->id, $b->id])->dailyDigest(Carbon::parse(self::NOW));

        $this->assertSame(['sent' => 2, 'failed' => 0], $result);
        $mails = OutboundMessage::admin()->where('to', $both->email)->where('template', 'alerts.dailyDigest')->get();
        $this->assertEqualsCanonicalizing([$a->id, $b->id], $mails->pluck('tenantId')->all());
        $html = static fn (string $tenantId) => (string) $mails->firstWhere('tenantId', $tenantId)->payload['html'];
        $this->assertStringContainsString('1 compromisso</strong>', $html($a->id));
        $this->assertStringContainsString($a->name, $html($a->id));
        $this->assertStringNotContainsString($b->name, $html($a->id));
        $this->assertStringContainsString('2 compromissos</strong>', $html($b->id));
    }

    public function test_escritorio_no_payload_restringe_a_rodada_a_ele(): void
    {
        ['a' => $a, 'b' => $b, 'both' => $both] = $this->twoOffices();
        $this->task($a, $both, '2026-11-02');
        $this->task($b, $both, '2026-11-02');

        $result = app(JobsService::class)->runNow('activities.overdue', ['tenantId' => $b->id, 'now' => self::NOW]);

        $this->assertSame(['notified' => 1, 'failed' => 0], $result);
        $this->assertSame([$b->id], Alert::admin()->where('userId', $both->id)->pluck('tenantId')->all());
    }

    public function test_job_no_contexto_de_um_escritorio_nao_le_nem_altera_linhas_de_outro(): void
    {
        ['tenant' => $a, 'user' => $userA] = $this->createTenantWithOwner();
        ['tenant' => $b, 'user' => $userB] = $this->createTenantWithOwner();
        $foreign = Contact::admin()->create(['tenantId' => $b->id, 'kind' => 'PERSON', 'name' => 'Contato de B', 'createdById' => $userB->id]);
        Ctx::enter(new RequestCtx('worker'));
        $jobs = app(JobsService::class);
        $jobs->register('test.isolation.probe', static function (array $d) use ($foreign) {
            $seen = (int) Db::app()->selectOne('SELECT count(*) AS n FROM "Contact" WHERE id = ?', [$foreign->id])->n;
            $changed = Db::app()->update('UPDATE "Contact" SET name = ? WHERE id = ?', ['Alterado pelo job', $foreign->id]);
            $removed = Db::tx(static function () use ($foreign) {
                $n = Db::app()->delete('DELETE FROM "Contact" WHERE id = ?', [$foreign->id]);
                // Nunca grava: a exclusão é só a sonda do RLS.
                Db::app()->rollBack();

                return $n;
            });

            return ['tenant' => Ctx::tenantId(), 'seen' => $seen, 'changed' => $changed, 'removed' => $removed];
        });

        $fromA = $jobs->execute('iso-a-'.self::uid(), 'test.isolation.probe', ['__tenantId' => $a->id, '__userId' => $userA->id], 0, 1, []);
        $this->assertSame(['tenant' => $a->id, 'seen' => 0, 'changed' => 0, 'removed' => 0], $fromA);
        $this->assertSame('Contato de B', Contact::admin()->find($foreign->id)->name);

        // O mesmo job com o contexto de B enxerga a linha: a sonda não é vazia por acaso.
        $jobs->register('test.isolation.read', static fn (array $d) => (int) Db::app()->selectOne('SELECT count(*) AS n FROM "Contact" WHERE id = ?', [$foreign->id])->n);
        $this->assertSame(1, $jobs->execute('iso-b-'.self::uid(), 'test.isolation.read', ['__tenantId' => $b->id, '__userId' => $userB->id], 0, 1, []));
        // Sem escritório (cron global), o runtime não vê linha de escritório nenhum.
        $this->assertSame(0, $jobs->execute('iso-n-'.self::uid(), 'test.isolation.read', ['__tenantId' => null, '__userId' => null], 0, 1, []));
    }
}
