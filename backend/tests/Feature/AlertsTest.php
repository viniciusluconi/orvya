<?php

namespace Tests\Feature;

use App\Core\Context\Ctx;
use App\Core\Context\MemberCtx;
use App\Core\Context\RequestCtx;
use App\Core\Database\Db;
use App\Core\Services\MailService;
use App\Models\Activity;
use App\Models\Alert;
use App\Models\Bill;
use App\Models\Contact;
use App\Models\LawsuitMonitor;
use App\Models\OutboundMessage;
use App\Models\User;
use App\Models\UserPreference;
use App\Modules\Alerts\AlertContextService;
use App\Modules\Alerts\AlertsService;
use Tests\TestCase;

class AlertsTest extends TestCase
{
    use AcessoFixtures;
    use ActivitiesHelpers;

    private function svc(): AlertsService
    {
        return app(AlertsService::class);
    }

    public function test_notify_cria_alertas_contadores_e_marcacoes(): void
    {
        ['client' => $c, 'user' => $user, 'tenant' => $tenant] = $this->createTenantWithOwner();
        $svc = $this->svc();
        $svc->notify($user->id, ['tenantId' => $tenant->id, 'category' => 'FINANCIAL', 'title' => 'Fatura paga', 'body' => 'Fatura nº 1 foi paga.', 'link' => '/app/financial']);
        $svc->notify([$user->id], ['tenantId' => $tenant->id, 'category' => 'PUBLICATION', 'title' => 'Nova publicação', 'important' => true]);
        $svc->notify([$user->id], ['tenantId' => $tenant->id, 'category' => 'TASK', 'title' => 'Tarefa atribuída']);
        $counts = $c->get('/alerts/counts')->json();
        $this->assertSame(3, $counts['unread']);
        $this->assertSame(1, $counts['important']);
        foreach (['FINANCIAL', 'PUBLICATION', 'TASK'] as $cat) {
            $this->assertSame(1, $counts['byCategory'][$cat]);
        }
        $fin = $c->get('/alerts?category=FINANCIAL');
        $this->assertCount(1, $fin->json('items'));
        $id = $fin->json('items.0.id');
        $this->assertNotNull($c->post("/alerts/$id/read")->json('readAt'));
        $unreadOnly = $c->get('/alerts?unread=true');
        $this->assertSame(2, $unreadOnly->json('total'));
        foreach ($unreadOnly->json('items') as $alert) {
            $this->assertNull($alert['readAt']);
        }
        $this->assertSame([$id], array_column($c->get('/alerts?read=true')->json('items'), 'id'));
        $this->assertCount(0, $c->get('/alerts?read=true&category=TASK')->json('items'));
        $this->assertTrue($c->patch("/alerts/$id/important", ['important' => true])->json('important'));
        $this->assertCount(2, $c->get('/alerts?important=true')->json('items'));
        $this->assertSame(2, $c->post('/alerts/read-all')->json('updated'));
        $this->assertSame(0, $c->get('/alerts/counts')->json('unread'));
        $this->assertSame(1, $c->post('/alerts/unread-all', ['category' => 'TASK'])->json('updated'));
        $byCat = $c->get('/alerts/counts')->json('byCategory');
        $this->assertSame([0, 0, 1], [$byCat['FINANCIAL'], $byCat['PUBLICATION'], $byCat['TASK']]);
        $this->assertSame(2, $c->post('/alerts/unread-all', ['important' => true])->json('updated'));
        $this->assertSame(3, $c->get('/alerts/counts')->json('unread'));
        $this->assertSame(2, $c->post('/alerts/read-all', ['important' => true])->json('updated'));
        $this->assertSame(1, $c->get('/alerts/counts')->json('unread'));
    }

    public function test_marcar_como_lido_e_nao_lido_respeita_a_versao_vista(): void
    {
        ['client' => $c, 'user' => $user, 'tenant' => $tenant] = $this->createTenantWithOwner();
        $this->svc()->notify($user->id, ['tenantId' => $tenant->id, 'category' => 'OTHER', 'title' => 'Aviso']);
        $alert = $c->get('/alerts')->json('items.0');
        $c->post("/alerts/{$alert['id']}/read", ['createdAt' => '2020-01-01T00:00:00.000Z'])->assertOk()->assertJsonPath('readAt', null);
        $this->assertNotNull($c->post("/alerts/{$alert['id']}/read", ['createdAt' => $alert['createdAt']])->json('readAt'));
        $this->assertNull($c->post("/alerts/{$alert['id']}/unread")->json('readAt'));
    }

    public function test_email_de_novo_andamento_so_sai_com_opcao_explicita(): void
    {
        ['user' => $user, 'tenant' => $tenant] = $this->createTenantWithOwner();
        $pref = $this->userPreferences($user->id);
        $svc = $this->svc();
        $input = ['tenantId' => $tenant->id, 'category' => 'MOVEMENT', 'prefKey' => 'movements', 'email' => true, 'title' => 'Novo andamento recebido'];
        // O assunto passou a ser o título da notificação ("Com opção ligada"): a contagem segue o modelo do e-mail.
        $mails = static fn () => OutboundMessage::admin()->where('to', $user->email)->where('template', 'alert.movement')->count();
        $this->assertFalse($pref->notificationPrefs['email']['movements']);
        $this->assertTrue($pref->notificationPrefs['email']['tasks']);
        $this->assertSame(1, $svc->notify($user->id, $input));
        UserPreference::admin()->where('userId', $user->id)->update(['notificationPrefs' => json_encode(['email' => new \stdClass])]);
        $svc->notify($user->id, ['title' => 'Sem chave gravada'] + $input);
        $this->assertSame(0, $mails());
        UserPreference::admin()->where('userId', $user->id)->update(['notificationPrefs' => json_encode(['email' => ['movements' => true]])]);
        $svc->notify($user->id, ['title' => 'Com opção ligada'] + $input);
        $this->assertSame(1, $mails());
    }

    /** Quem entra pelo convite só ganha a linha de preferências ao abrir o perfil: até lá valem os padrões. */
    public function test_quem_aceitou_o_convite_recebe_os_emails_sem_abrir_o_perfil(): void
    {
        ['agent' => $owner, 'tenant' => $tenant] = $this->escritorio();
        $email = 'convidada-'.self::uid().'@teste.local';
        $owner->post('/office/members', ['name' => 'Ana Convidada', 'email' => $email, 'profile' => 'SUPERVISED_LAWYER'])->assertStatus(201);
        AcessoAgent::guest($this)->post('/auth/accept-invite', ['token' => $this->tokenDeConvite($email), 'name' => 'Ana Convidada', 'password' => 'Senha-Convidada-2026!'])->assertOk();
        $user = User::admin()->where('email', $email)->firstOrFail();
        $this->assertNull(UserPreference::admin()->find($user->id));
        $svc = $this->svc();
        $input = ['tenantId' => $tenant->id, 'category' => 'TASK', 'email' => true];
        $mails = static fn () => OutboundMessage::admin()->where('to', $email)->where('template', 'alert.task')->orderBy('createdAt')->get();

        $this->assertSame(1, $svc->notify($user->id, ['title' => 'Tarefa atribuída a você', 'prefKey' => 'tasks'] + $input));
        $mail = $mails()->sole();
        $this->assertSame('Tarefa atribuída a você — Orvya', $mail->subject);
        // Sem a linha de preferências, o envio também aceita o destinatário.
        OutboundMessage::admin()->where('id', $mail->id)->update(['status' => 'QUEUED', 'attempts' => 0]);
        app(MailService::class)->deliver(['outboundId' => $mail->id]);
        $this->assertSame('SENT', $mail->refresh()->status);

        // O e-mail que só sai para quem escolhe continua sem sair, e a conta desativada não recebe nada.
        $svc->notify($user->id, ['title' => 'Tarefas atrasadas', 'prefKey' => 'overdueTasks'] + $input);
        $user->update(['isActive' => false]);
        $svc->notify($user->id, ['title' => 'Outra tarefa', 'prefKey' => 'tasks'] + $input);
        $this->assertCount(1, $mails());
    }

    public function test_preferencia_inapp_desligada_e_alerta_de_outro_usuario_responde_404(): void
    {
        ['client' => $c, 'user' => $user, 'tenant' => $tenant] = $this->createTenantWithOwner();
        ['client' => $other, 'user' => $otherUser] = $this->addMember($tenant->id, 'COLLABORATOR');
        $this->userPreferences($otherUser->id, ['inApp' => ['tasks' => false], 'email' => new \stdClass]);
        $svc = $this->svc();
        $this->assertSame(0, $svc->notify($otherUser->id, ['tenantId' => $tenant->id, 'category' => 'TASK', 'title' => 'x', 'prefKey' => 'tasks']));
        $svc->notify($user->id, ['tenantId' => $tenant->id, 'category' => 'OTHER', 'title' => 'Meu']);
        $mine = $c->get('/alerts')->json('items.0');
        $other->post("/alerts/{$mine['id']}/read")->assertStatus(404);
        ['client' => $b] = $this->createTenantWithOwner();
        $b->patch("/alerts/{$mine['id']}/important", ['important' => true])->assertStatus(404);
    }

    public function test_aviso_da_atividade_so_chega_a_quem_a_ve(): void
    {
        ['client' => $c, 'user' => $user, 'tenant' => $tenant] = $this->createTenantWithOwner();
        ['user' => $outsider] = $this->addMember($tenant->id, 'AUTONOMOUS_LAWYER');
        $private = $this->newMatter($tenant->id, $user->id, ['visibility' => 'PRIVATE']);
        $id = $c->post('/activities', $this->catalogTitle($c, 'DEADLINE', 'Sigiloso') + ['dueDate' => '2027-01-10', 'matterId' => $private->id, 'responsibleId' => $user->id])->assertStatus(201)->json('id');
        // O formulário recusa quem não vê o processo; o responsável gravado antes dessa regra também não recebe o aviso.
        $this->svc()->notify($outsider->id, ['tenantId' => $tenant->id, 'category' => 'CALENDAR', 'prefKey' => 'deadlines', 'title' => 'Prazo atribuído a você', 'activityId' => $id]);
        $this->assertSame(0, Alert::admin()->where('tenantId', $tenant->id)->where('userId', $outsider->id)->count());
    }

    public function test_notifica_em_transacao_so_publica_e_enfileira_depois_do_commit(): void
    {
        ['client' => $c, 'user' => $user, 'tenant' => $tenant] = $this->createTenantWithOwner();
        $this->userPreferences($user->id);
        $input = ['tenantId' => $tenant->id, 'category' => 'OTHER', 'title' => 'Comentário recebido', 'prefKey' => 'comments', 'email' => true];
        $afterCommit = [];
        try {
            Db::adminTx(function () use ($user, $input, &$afterCommit) {
                $this->assertSame(1, $this->svc()->notifyInTransaction($user->id, $input, 'admin', $afterCommit));
                throw new \RuntimeException('Falha antes do commit');
            });
            $this->fail('A transação deveria falhar');
        } catch (\RuntimeException $error) {
            $this->assertSame('Falha antes do commit', $error->getMessage());
        }
        $this->assertSame(0, $c->get('/alerts')->json('total'));
        $this->assertSame(0, OutboundMessage::admin()->where('to', $user->email)->where('template', 'alert.other')->count());
        $afterCommit = [];
        Db::adminTx(function () use ($user, $input, &$afterCommit) {
            $this->assertSame(1, $this->svc()->notifyInTransaction($user->id, $input, 'admin', $afterCommit));
        });
        // Um callback do SSE e um da fila do e-mail.
        $this->assertCount(2, $afterCommit);
        foreach ($afterCommit as $after) {
            $after();
        }
        $this->assertSame(1, $c->get('/alerts')->json('total'));
    }

    // ---------------- Contexto dos vínculos (alert-context.service) ----------------

    private function decorateAs(MemberCtx $member, string $tenantId, array $rows): array
    {
        $ctx = new RequestCtx('test');
        $ctx->tenantId = $tenantId;
        $ctx->userId = $member->userId;
        $ctx->member = $member;

        return Ctx::run($ctx, static fn () => app(AlertContextService::class)->decorate($rows));
    }

    private static function row(string $id, ?string $link): array
    {
        return ['id' => $id, 'link' => $link, 'tenantId' => 'tenant', 'userId' => 'user', 'category' => 'TASK', 'title' => 'Notificação', 'body' => null, 'readAt' => null, 'important' => false];
    }

    public function test_contexto_resolve_processos_atividades_contatos_e_faturas(): void
    {
        ['user' => $user, 'tenant' => $tenant] = $this->createTenantWithOwner();
        $member = new MemberCtx($user->id, 'COORDINATOR', true, true, true, []);
        $matter = $this->newMatter($tenant->id, $user->id, ['title' => 'Ana Silva x Banco', 'cnjNumber' => '00012345620258260001']);
        $activity = Activity::admin()->create(['tenantId' => $tenant->id, 'type' => 'TASK', 'title' => 'Preparar recurso', 'matterId' => $matter->id, 'createdById' => $user->id, 'responsibleId' => $user->id]);
        $contact = Contact::admin()->create(['tenantId' => $tenant->id, 'kind' => 'PERSON', 'name' => 'Ana Silva', 'createdById' => $user->id]);
        $bill = Bill::admin()->create(['tenantId' => $tenant->id, 'clientId' => $contact->id, 'number' => 12, 'issueDate' => '2026-01-01', 'dueDate' => '2026-02-01', 'grossValue' => '10', 'taxes' => [], 'netValue' => '10', 'status' => 'OPEN']);
        $monitor = LawsuitMonitor::admin()->create(['tenantId' => $tenant->id, 'mode' => 'CNJ', 'status' => 'DONE', 'cnjNumber' => $matter->cnjNumber, 'createdById' => $user->id]);
        $hearing = Activity::admin()->create(['tenantId' => $tenant->id, 'type' => 'HEARING', 'title' => 'Audiência', 'matterId' => $matter->id, 'createdById' => $user->id, 'responsibleId' => $user->id]);
        // Aviso de andamento já vem decorado: o vínculo existente é mantido.
        $decorated = ['matter' => ['id' => 'decorado', 'title' => 'Já resolvido'], 'hearingSuggestions' => [['movementId' => 'movement']]] + self::row('movement', "/app/matters/{$matter->id}?tab=events");

        $rows = $this->decorateAs($member, $tenant->id, [
            self::row('lawsuit', "/app/matters/{$matter->id}"),
            self::row('task', "/app/workspace?activity={$activity->id}"),
            self::row('calendar', "/app/calendar?activity={$hearing->id}"),
            $decorated,
            self::row('portal', "/app/contacts/{$contact->id}"),
            self::row('financial', "/app/financial/bills?bill={$bill->id}"),
            // Aviso gravado antes de 12/2026, com o endereço antigo da fatura.
            self::row('financial-antigo', "/app/financial/bills/{$bill->id}"),
            // Assinatura digital descontinuada: o link antigo fica sem contexto.
            self::row('signature', '/app/assinaturas/envelope-antigo'),
            self::row('search', "/app/lawsuit-search/results?tab=individual&search={$monitor->id}"),
        ]);
        $byId = array_column($rows, null, 'id');
        $this->assertSame($matter->id, $byId['lawsuit']['matter']['id']);
        $this->assertSame('Preparar recurso', $byId['task']['contextLabel']);
        $this->assertSame($matter->id, $byId['task']['matter']['id']);
        $this->assertSame('Audiência', $byId['calendar']['contextLabel']);
        $this->assertSame($matter->id, $byId['calendar']['matter']['id']);
        $this->assertSame($decorated['matter'], $byId['movement']['matter']);
        $this->assertSame($decorated['hearingSuggestions'], $byId['movement']['hearingSuggestions']);
        $this->assertSame('Ana Silva', $byId['portal']['contextLabel']);
        $this->assertSame('Fatura nº 12 · Ana Silva', $byId['financial']['contextLabel']);
        $this->assertSame('Fatura nº 12 · Ana Silva', $byId['financial-antigo']['contextLabel']);
        $this->assertArrayNotHasKey('contextLabel', $byId['signature']);
        $this->assertArrayNotHasKey('matter', $byId['signature']);
        $this->assertSame($matter->id, $byId['search']['matter']['id']);
        $this->assertNull($byId['search']['contextLabel']);
    }

    public function test_contexto_nao_expoe_vinculo_invisivel_nem_fatura_sem_permissao(): void
    {
        ['user' => $user, 'tenant' => $tenant] = $this->createTenantWithOwner();
        ['user' => $colleague] = $this->addMember($tenant->id, 'AUTONOMOUS_LAWYER');
        $private = $this->newMatter($tenant->id, $user->id, ['visibility' => 'PRIVATE']);
        $contact = Contact::admin()->create(['tenantId' => $tenant->id, 'kind' => 'PERSON', 'name' => 'Ana Silva', 'createdById' => $user->id]);
        $bill = Bill::admin()->create(['tenantId' => $tenant->id, 'clientId' => $contact->id, 'number' => 12, 'issueDate' => '2026-01-01', 'dueDate' => '2026-02-01', 'grossValue' => '10', 'taxes' => [], 'netValue' => '10', 'status' => 'OPEN']);
        $member = new MemberCtx($colleague->id, 'AUTONOMOUS_LAWYER', false, false, false, []);
        $rows = $this->decorateAs($member, $tenant->id, [
            self::row('private', "/app/matters/{$private->id}"), self::row('deleted', '/app/workspace?activity=inexistente'), self::row('bill', "/app/financial/bills?bill={$bill->id}"),
        ]);
        foreach ($rows as $row) {
            $this->assertNull($row['matter']);
            $this->assertNull($row['contextLabel']);
        }
    }

    public function test_contexto_nao_inventa_vinculo_em_avisos_genericos(): void
    {
        ['user' => $user, 'tenant' => $tenant] = $this->createTenantWithOwner();
        $member = new MemberCtx($user->id, 'COORDINATOR', true, true, true, []);
        $rows = [self::row('generic', '/app/publications'), self::row('external', 'https://outside.example/app/matters/matter'), self::row('none', null)];
        $this->assertSame($rows, $this->decorateAs($member, $tenant->id, $rows));
        $this->assertSame([], $this->decorateAs($member, $tenant->id, []));
    }
}
