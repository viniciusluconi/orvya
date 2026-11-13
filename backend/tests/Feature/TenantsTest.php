<?php

namespace Tests\Feature;

use App\Core\Context\Ctx;
use App\Core\Database\Db;
use App\Core\Errors\AppError;
use App\Core\Shared\Validators;
use App\Models\ActivityTitleItem;
use App\Models\AuditLog;
use App\Models\CostCenter;
use App\Models\FinancialAccount;
use App\Models\FinancialCategory;
use App\Models\GlobalSetting;
use App\Models\KanbanBoard;
use App\Models\KanbanColumn;
use App\Models\Matter;
use App\Models\MatterInstance;
use App\Models\Membership;
use App\Models\MonitoringTarget;
use App\Models\OfficeBillingSettings;
use App\Models\ProcessMonitoring;
use App\Models\Subscription;
use App\Models\TaskList;
use App\Models\Tenant;
use App\Models\User;
use App\Modules\Activities\TaskTitle;
use App\Modules\Tenants\PlanLimitsService;
use App\Modules\Tenants\TenantProvisioningService;
use App\Modules\Tenants\TenantsService;
use Illuminate\Support\Carbon;
use Illuminate\Support\Facades\DB as Database;
use Tests\TestCase;

class TenantsTest extends TestCase
{
    use AcessoFixtures;

    private function dono(): User
    {
        return User::admin()->create(['email' => 'dono-'.self::uid().'@teste.local', 'name' => 'Dono '.self::uid(), 'passwordHash' => 'x']);
    }

    private function criar(array $input = []): Tenant
    {
        return app(TenantsService::class)->createStandalone($input + ['name' => 'Escritório '.self::uid(), 'planCode' => 'INTERNO', 'complimentary' => true, 'owner' => ['userId' => $this->dono()->id]]);
    }

    public function test_slug_sem_acentos_e_com_fallback(): void
    {
        $this->assertSame('silva-associados-ltda', TenantsService::slugify('Silva & Associados — LTDA'));
        $this->assertSame('sao-joao-da-boa-vista', TenantsService::slugify('São João da Boa Vista'));
        $this->assertSame('escritorio', TenantsService::slugify('***'));
        $this->assertSame(40, strlen(TenantsService::slugify(str_repeat('abc ', 30))));
    }

    public function test_slug_duplicado_recebe_sufixo(): void
    {
        $name = 'Duplicado '.self::uid();
        $a = $this->criar(['name' => $name]);
        $b = $this->criar(['name' => $name]);
        $this->assertSame($a->slug.'-2', $b->slug);
    }

    public function test_provisionamento_cria_escritorio_completo(): void
    {
        $tenant = $this->criar(['name' => 'Provisionado '.self::uid()]);
        $this->assertSame('ACTIVE', $tenant->status);
        $this->assertNull($tenant->trialEndsAt);
        $sub = Subscription::admin()->where('tenantId', $tenant->id)->firstOrFail();
        $this->assertSame(['MONTHLY', 'ACTIVE', true], [$sub->cycle, $sub->status, $sub->isComplimentary]);
        $this->assertNull($sub->currentPeriodEnd);
        $m = Membership::admin()->where('tenantId', $tenant->id)->firstOrFail();
        $this->assertSame(['COORDINATOR', true, true, true, 'ACTIVE'], [$m->profile, $m->isAdmin, $m->canAccessFinancial, $m->canAccessHonoraries, $m->status]);
        $this->assertNotNull($m->acceptedAt);

        $categories = FinancialCategory::admin()->where('tenantId', $tenant->id)->get();
        $this->assertCount(24, $categories);
        $impostos = $categories->firstWhere('name', 'Impostos');
        $this->assertFalse($impostos->allowsEntries);
        $this->assertEqualsCanonicalizing(['COFINS', 'IRRF', 'PIS'], $categories->where('parentId', $impostos->id)->pluck('name')->all());
        $this->assertTrue($categories->firstWhere('name', 'Honorários')->isSystem);
        $this->assertSame('HONORARY', $categories->firstWhere('name', 'Honorários')->defaultFor);
        $this->assertEqualsCanonicalizing(['Trabalhista', 'Família', 'Tributário', 'Civil'], CostCenter::admin()->where('tenantId', $tenant->id)->pluck('name')->all());
        $this->assertTrue(FinancialAccount::admin()->where('tenantId', $tenant->id)->where('name', 'Conta padrão')->firstOrFail()->isDefault);
        $board = KanbanBoard::admin()->where('tenantId', $tenant->id)->firstOrFail();
        $this->assertSame('Kanban Padrão', $board->name);
        $columns = KanbanColumn::admin()->where('boardId', $board->id)->orderBy('position')->get();
        $this->assertSame([['A Fazer', 1, null], ['Fazendo', 2, null], ['Concluído', 3, 'DONE']], $columns->map(static fn ($c) => [$c->name, $c->position, $c->mapsToStatus])->all());
        $this->assertSame('Lista de tarefas', TaskList::admin()->where('tenantId', $tenant->id)->where('isDefault', true)->value('name'));
        $billing = OfficeBillingSettings::admin()->where('tenantId', $tenant->id)->firstOrFail();
        $this->assertSame(1, $billing->nextInvoiceNumber);
        $this->assertCount(2, $billing->taxes);

        // Tabelas de títulos padrão (as do escritório "Orvya Digital"), sem observação padrão.
        $titles = ActivityTitleItem::admin()->where('tenantId', $tenant->id)->orderBy('name')->get();
        $this->assertSame([
            'DEADLINE' => ['Alegações finais', 'Contestação', 'Cumprimento de determinação', 'Defesa prévia', 'Embargos de declaração', 'Impugnação à contestação', 'Manifestação', 'Petição', 'Recurso de apelação', 'Resposta à acusação', 'Réplica'],
            'EVENT' => ['Atendimento presencial', 'Reunião', 'Videoconferência'],
            'HEARING' => ['Audiência Preliminar', 'Audiência Una', 'Audiência de Conciliação', 'Audiência de Instrução', 'Audiência de Instrução e Julgamento', 'Audiência de Mediação'],
            'TASK' => ['Aguardar decurso de prazo', 'Atendimento', 'Citação', 'Cópia do Processo', 'Diligências', 'Enviar mensagem', 'Solicitar documentos'],
        ], $titles->groupBy('type')->sortKeys()->map(static fn ($group) => $group->pluck('name')->sort(static fn ($a, $b) => strcmp($a, $b))->values()->all())->all());
        $this->assertSame([null], $titles->pluck('defaultDescription')->unique()->values()->all());
        // O título de tarefa registrado pelos fluxos automáticos reaproveita o padrão com o mesmo nome.
        $this->assertSame($titles->firstWhere('name', 'Atendimento')->id, TaskTitle::registerTaskTitle($tenant->id, ' atendimento ', 'admin')['titleItemId']);
    }

    public function test_avaliacao_e_plano_invalido(): void
    {
        $trial = $this->criar(['complimentary' => false, 'trialDays' => 3]);
        $this->assertSame('TRIAL', $trial->status);
        $this->assertEqualsWithDelta(3 * 86400, $trial->trialEndsAt->getTimestamp() - time(), 5);
        $this->assertSame('TRIAL', Subscription::admin()->where('tenantId', $trial->id)->value('status'));
        try {
            $this->criar(['planCode' => 'NAO_EXISTE']);
            $this->fail('Plano inexistente deveria ser recusado.');
        } catch (AppError $e) {
            $this->assertSame(422, $e->status);
            $this->assertSame('tenant.planCode', $e->details['fieldErrors'][0]['path']);
        }
    }

    public function test_dias_de_avaliacao_vem_da_configuracao_global(): void
    {
        Database::connection('admin')->beginTransaction();
        try {
            GlobalSetting::admin()->where('key', 'signup.trialDays')->delete();
            GlobalSetting::upsertOne(['key' => 'signup.trialDays'], ['value' => 21], [], 'admin');
            $t = $this->criar(['complimentary' => false]);
            $this->assertEqualsWithDelta(21 * 86400, $t->trialEndsAt->getTimestamp() - time(), 5);
        } finally {
            Database::connection('admin')->rollBack();
        }
    }

    public function test_ensure_user_defaults_e_idempotente(): void
    {
        ['tenant' => $tenant, 'user' => $user] = $this->createTenantWithOwner();
        $service = app(TenantProvisioningService::class);
        $service->ensureUserDefaults($tenant->id, $user->id);
        $service->ensureUserDefaults($tenant->id, $user->id);
        $this->assertSame(1, TaskList::admin()->where('tenantId', $tenant->id)->where('ownerId', $user->id)->where('isDefault', true)->count());
    }

    public function test_limites_efetivos_com_override_e_validade(): void
    {
        $tenant = $this->criar();
        $service = app(PlanLimitsService::class);
        $l = $service->limits($tenant->id);
        $this->assertSame(['INTERNO', 'Interno', 30, 80530636800, 3000, 15], [$l['planCode'], $l['planName'], $l['maxUsers'], $l['storageBytes'], $l['monitoredLawsuits'], $l['publicationNames']]);
        $tenant->update(['customLimits' => [
            'maxUsers' => ['value' => 3],
            'monitoredLawsuits' => ['value' => 4.9, 'expiresAt' => Carbon::now()->addDay()->toIso8601String()],
            'publicationNames' => ['value' => 99, 'expiresAt' => Carbon::now()->subDay()->toIso8601String()],
        ]]);
        $l = $service->limits($tenant->id);
        $this->assertSame(3, $l['maxUsers']);
        $this->assertSame(4, $l['monitoredLawsuits']);
        $this->assertSame(15, $l['publicationNames']);
    }

    public function test_limites_sem_assinatura_usam_padroes(): void
    {
        ['tenant' => $tenant] = $this->createTenantWithOwner();
        $l = app(PlanLimitsService::class)->limits($tenant->id);
        $this->assertSame([null, null, 1, 1073741824, 0, 0], [$l['planCode'], $l['planName'], $l['maxUsers'], $l['storageBytes'], $l['monitoredLawsuits'], $l['publicationNames']]);
        $this->assertInstanceOf(\stdClass::class, $l['features']);
    }

    public function test_uso_e_assert_de_usuarios(): void
    {
        ['tenant' => $tenant] = $this->escritorio();
        $service = app(PlanLimitsService::class);
        $usage = $service->usage($tenant->id);
        $this->assertSame(['users' => 1, 'storageBytes' => 0, 'monitoredLawsuits' => 0, 'suspendedMonitorings' => 0, 'publicationNames' => 0], $usage);
        $this->assertSame(['used' => 1, 'max' => 30, 'remaining' => 28], $service->assert('maxUsers', 1, $tenant->id));
        $tenant->update(['customLimits' => ['maxUsers' => ['value' => 1]]]);
        try {
            $service->assert('maxUsers', 1, $tenant->id);
            $this->fail('Sem vaga deveria responder 402.');
        } catch (AppError $e) {
            $this->assertSame(402, $e->status);
            $this->assertSame('PLAN_LIMIT_REACHED', $e->errorCode);
            $this->assertSame(['limit' => 'maxUsers', 'used' => 1, 'max' => 1, 'remaining' => 0], $e->details);
        }
    }

    public function test_reserva_de_armazenamento_e_limite(): void
    {
        ['tenant' => $tenant] = $this->createTenantWithOwner();
        $tenant->update(['customLimits' => ['storageBytes' => ['value' => 100]]]);
        $service = app(PlanLimitsService::class);
        $service->reserveStorage(30, $tenant->id);
        $service->reserveStorage(30, $tenant->id);
        $service->reserveStorage(30, $tenant->id);
        try {
            $service->reserveStorage(30, $tenant->id);
            $this->fail('A cota deveria ser recusada.');
        } catch (AppError $e) {
            $this->assertSame(402, $e->status);
            $this->assertSame(['limit' => 'storageBytes', 'used' => 90, 'max' => 100, 'remaining' => 10], $e->details);
        }
        $service->reserveStorage(0, $tenant->id);
        $service->reserveStorage(-10, $tenant->id);
        $this->assertSame(90, $service->usage($tenant->id, 0)['storageBytes']);
        $service->addStorage(-40, $tenant->id);
        $this->assertSame(50, $service->usage($tenant->id, 0)['storageBytes']);
        $service->reserveStorage(50, $tenant->id);
        $this->assertSame(100, $service->usage($tenant->id, 0)['storageBytes']);
    }

    public function test_consume_acumula_o_contador_do_mes(): void
    {
        ['tenant' => $tenant] = $this->createTenantWithOwner();
        $service = app(PlanLimitsService::class);
        $service->consume('TEST_METRIC', 2, $tenant->id);
        $service->consume('TEST_METRIC', 3, $tenant->id);
        $this->assertSame(5, (int) Db::admin()->table('TenantUsageCounter')->where('tenantId', $tenant->id)->where('metric', 'TEST_METRIC')->where('period', gmdate('Y-m'))->value('value'));
    }

    private function cnj(int $seq): string
    {
        $n = str_pad((string) (6500000 + $seq), 7, '0', STR_PAD_LEFT);

        return $n.Validators::cnjCheckDigits($n, '2026', '8', '26', '0001').'20268260001';
    }

    private function processo(Tenant $tenant, string $userId, ?string $cnj = null): Matter
    {
        return Matter::admin()->create(['tenantId' => $tenant->id, 'type' => 'LAWSUIT', 'responsibleId' => $userId, 'createdById' => $userId, 'title' => 'Processo '.self::uid(), 'cnjNumber' => $cnj]);
    }

    /** @return array{Tenant, User} */
    private function escritorioComContexto(): array
    {
        ['tenant' => $tenant, 'user' => $user] = $this->createTenantWithOwner();
        $tenant->update(['customLimits' => ['monitoredLawsuits' => ['value' => 2]]]);
        Ctx::get()->tenantId = $tenant->id;
        Ctx::get()->userId = $user->id;

        return [$tenant, $user];
    }

    public function test_cota_de_monitoramento_ativa_reconcilia_e_libera(): void
    {
        [$tenant, $user] = $this->escritorioComContexto();
        $service = app(PlanLimitsService::class);
        $a = $this->processo($tenant, $user->id, $this->cnj(1));
        $b = $this->processo($tenant, $user->id, $this->cnj(2));
        $c = $this->processo($tenant, $user->id, $this->cnj(3));

        Db::tx(function () use ($service, $a, $b) {
            $this->assertTrue($service->activateMonitoring(['matterId' => $a->id, 'cnjNumber' => $a->cnjNumber]));
            $this->assertTrue($service->activateMonitoring(['matterId' => $b->id, 'cnjNumber' => $b->cnjNumber]));
        });
        $this->assertSame(['limit' => 2, 'active' => 2, 'suspended' => 0, 'available' => 0], $service->monitoringQuotaView($tenant->id));
        $this->assertSame(['limit' => 2, 'active' => 2, 'suspended' => 0, 'available' => 0], $service->monitoringQuota($tenant->id));
        $this->assertSame('PENDING', Matter::admin()->find($a->id)->monitorStatus);
        $this->assertTrue(Matter::admin()->find($a->id)->isMonitored);

        // Sem vaga: 402 no pedido manual e false no automático.
        Db::tx(function () use ($service, $c) {
            $this->assertFalse($service->activateMonitoring(['matterId' => $c->id, 'cnjNumber' => $c->cnjNumber], true));
        });
        try {
            Db::tx(fn () => $service->activateMonitoring(['matterId' => $c->id, 'cnjNumber' => $c->cnjNumber]));
            $this->fail('Sem vaga deveria responder 402.');
        } catch (AppError $e) {
            $this->assertSame(402, $e->status);
            $this->assertSame('Não há vagas de monitoramento disponíveis neste plano.', $e->getMessage());
            $this->assertSame(['limit' => 2, 'active' => 2, 'suspended' => 0, 'available' => 0], $e->details);
        }

        // Reduzir o limite suspende quem passa da capacidade, por ordem de ativação. A leitura só calcula: não trava nem grava.
        $tenant->update(['customLimits' => ['monitoredLawsuits' => ['value' => 1]]]);
        $this->assertSame(['limit' => 1, 'active' => 1, 'suspended' => 1, 'available' => 0], $service->monitoringQuotaView($tenant->id));
        $this->assertSame(0, ProcessMonitoring::admin()->where('tenantId', $tenant->id)->where('suspended', true)->count());
        $this->assertSame(['limit' => 1, 'active' => 1, 'suspended' => 1, 'available' => 0], $service->monitoringQuota($tenant->id));
        $this->assertSame([false, true], ProcessMonitoring::admin()->where('tenantId', $tenant->id)->orderBy('enabledAt')->orderBy('id')->pluck('suspended')->all());
        $this->assertSame('SUSPENDED', Matter::admin()->find($b->id)->monitorStatus);
        $this->assertSame('monitoring.capacity', AuditLog::admin()->where('tenantId', $tenant->id)->where('action', 'monitoring.capacity')->value('action'));

        // Aumentar a capacidade retoma o suspenso.
        $tenant->update(['customLimits' => ['monitoredLawsuits' => ['value' => 2]]]);
        $this->assertSame(['limit' => 2, 'active' => 2, 'suspended' => 0, 'available' => 0], $service->monitoringQuota($tenant->id));
        $this->assertSame('PENDING', Matter::admin()->find($b->id)->monitorStatus);
        $tenant->update(['customLimits' => ['monitoredLawsuits' => ['value' => 1]]]);
        $this->assertSame(1, $service->monitoringQuota($tenant->id)['suspended']);

        // Desativar libera a vaga e limpa o estado.
        Db::tx(fn () => $service->deactivateMonitoring($a->id));
        $this->assertSame(['limit' => 1, 'active' => 1, 'suspended' => 0, 'available' => 0], $service->monitoringQuotaView($tenant->id));
        $this->assertSame(0, MonitoringTarget::admin()->where('matterId', $a->id)->count());
        $this->assertFalse((bool) Matter::admin()->find($a->id)->isMonitored);
        $this->assertNull(Matter::admin()->find($a->id)->monitorStatus);
    }

    public function test_um_cnj_conta_uma_vez_e_libera_a_vaga_so_no_ultimo_cadastro(): void
    {
        [$tenant, $user] = $this->escritorioComContexto();
        $tenant->update(['customLimits' => ['monitoredLawsuits' => ['value' => 1]]]);
        $service = app(PlanLimitsService::class);
        $cnj = $this->cnj(11);
        $first = $this->processo($tenant, $user->id, $cnj);
        $second = $this->processo($tenant, $user->id, $cnj);
        Db::tx(function () use ($service, $first, $second, $cnj) {
            $this->assertTrue($service->activateMonitoring(['matterId' => $first->id, 'cnjNumber' => $cnj]));
            $this->assertTrue($service->activateMonitoring(['matterId' => $second->id, 'cnjNumber' => $cnj]));
        });
        $this->assertSame(1, $service->monitoringQuotaView($tenant->id)['active']);
        Db::tx(fn () => $service->deactivateMonitoring($first->id));
        $this->assertSame(1, $service->monitoringQuotaView($tenant->id)['active']);
        Db::tx(fn () => $service->deactivateMonitoring($second->id));
        $this->assertSame(['limit' => 1, 'active' => 0, 'suspended' => 0, 'available' => 1], $service->monitoringQuotaView($tenant->id));
    }

    public function test_instancias_com_o_mesmo_cnj_compartilham_a_vaga_e_outro_cnj_precisa_de_capacidade(): void
    {
        [$tenant, $user] = $this->escritorioComContexto();
        $tenant->update(['customLimits' => ['monitoredLawsuits' => ['value' => 1]]]);
        $service = app(PlanLimitsService::class);
        $same = $this->cnj(21);
        $matter = $this->processo($tenant, $user->id, $same);
        $instance = static fn (string $kind, string $cnj) => MatterInstance::admin()->create(['tenantId' => $tenant->id, 'matterId' => $matter->id, 'kind' => $kind, 'instance' => 'FIRST', 'cnjNumber' => $cnj]);
        $linked = $instance('APPEAL', $same);
        $another = $instance('INCIDENT', $this->cnj(22));
        Db::tx(function () use ($service, $matter, $linked, $same) {
            $this->assertTrue($service->activateMonitoring(['matterId' => $matter->id, 'cnjNumber' => $same]));
            $this->assertTrue($service->activateMonitoring(['matterId' => $matter->id, 'instanceId' => $linked->id, 'cnjNumber' => $same]));
        });
        $this->assertSame(1, $service->monitoringQuota($tenant->id)['active']);
        $this->assertTrue((bool) MatterInstance::admin()->find($linked->id)->isMonitored);
        try {
            Db::tx(fn () => $service->activateMonitoring(['matterId' => $matter->id, 'instanceId' => $another->id, 'cnjNumber' => $another->cnjNumber]));
            $this->fail('Outro CNJ sem vaga deveria responder 402.');
        } catch (AppError $e) {
            $this->assertSame(402, $e->status);
        }
        Db::tx(fn () => $service->deactivateMonitoring($matter->id, $linked->id));
        $this->assertSame(1, $service->monitoringQuotaView($tenant->id)['active']);
        Db::tx(fn () => $service->deactivateMonitoring($matter->id));
        $this->assertSame(0, $service->monitoringQuotaView($tenant->id)['active']);
    }

    public function test_expiracao_do_ajuste_reaplica_o_plano_e_desativar_retoma_o_suspenso(): void
    {
        $tenant = $this->criar();
        Ctx::get()->tenantId = $tenant->id;
        Ctx::get()->userId = $tenant->ownerUserId;
        $service = app(PlanLimitsService::class);
        $tenant->update(['customLimits' => ['monitoredLawsuits' => ['value' => 2]]]);
        $a = $this->processo($tenant, $tenant->ownerUserId, $this->cnj(31));
        $b = $this->processo($tenant, $tenant->ownerUserId, $this->cnj(32));
        Db::tx(function () use ($service, $a, $b) {
            $this->assertTrue($service->activateMonitoring(['matterId' => $a->id, 'cnjNumber' => $a->cnjNumber]));
            $this->assertTrue($service->activateMonitoring(['matterId' => $b->id, 'cnjNumber' => $b->cnjNumber]));
        });
        $tenant->update(['customLimits' => ['monitoredLawsuits' => ['value' => 1]]]);
        $this->assertSame(1, $service->monitoringQuota($tenant->id)['suspended']);
        Db::tx(fn () => $service->deactivateMonitoring($a->id));
        $this->assertSame(['limit' => 1, 'active' => 1, 'suspended' => 0, 'available' => 0], $service->monitoringQuotaView($tenant->id));
        $tenant->update(['customLimits' => ['monitoredLawsuits' => ['value' => 0, 'expiresAt' => '2020-01-01T00:00:00Z']]]);
        $this->assertSame(3000, $service->monitoringQuota($tenant->id)['limit']);
    }

    public function test_outro_escritorio_nao_ativa_nem_desliga_o_monitoramento(): void
    {
        [$a, $userA] = $this->escritorioComContexto();
        $service = app(PlanLimitsService::class);
        $processo = $this->processo($a, $userA->id, $this->cnj(41));
        Db::tx(fn () => $service->activateMonitoring(['matterId' => $processo->id, 'cnjNumber' => $processo->cnjNumber]));
        [$b] = $this->escritorioComContexto();
        try {
            Db::tx(fn () => $service->activateMonitoring(['matterId' => $processo->id, 'cnjNumber' => $processo->cnjNumber]));
            $this->fail('Processo de outro escritório não deveria ser monitorado.');
        } catch (AppError $e) {
            $this->assertSame('MONITORING_INELIGIBLE', $e->errorCode);
        }
        Db::tx(fn () => $service->deactivateMonitoring($processo->id));
        $this->assertSame(0, $service->monitoringQuotaView($b->id)['active']);
        $this->assertSame(1, $service->monitoringQuotaView($a->id)['active']);
        $this->assertSame(1, MonitoringTarget::admin()->where('tenantId', $a->id)->where('matterId', $processo->id)->count());
    }

    public function test_monitoramento_recusa_processo_inelegivel_e_cnj_invalido(): void
    {
        [$tenant, $user] = $this->escritorioComContexto();
        $service = app(PlanLimitsService::class);
        $caso = Matter::admin()->create(['tenantId' => $tenant->id, 'type' => 'CASE', 'responsibleId' => $user->id, 'createdById' => $user->id, 'title' => 'Caso']);
        Db::tx(fn () => $this->assertFalse($service->activateMonitoring(['matterId' => $caso->id, 'cnjNumber' => $this->cnj(9)], true)));
        try {
            Db::tx(fn () => $service->activateMonitoring(['matterId' => $caso->id, 'cnjNumber' => $this->cnj(9)]));
            $this->fail('Caso extrajudicial não deveria ser monitorado.');
        } catch (AppError $e) {
            $this->assertSame('MONITORING_INELIGIBLE', $e->errorCode);
        }
        $processo = $this->processo($tenant, $user->id);
        try {
            Db::tx(fn () => $service->activateMonitoring(['matterId' => $processo->id, 'cnjNumber' => '123']));
            $this->fail('CNJ inválido deveria ser recusado.');
        } catch (AppError $e) {
            $this->assertSame('cnjNumber', $e->details['fieldErrors'][0]['path']);
        }
    }
}
