<?php

namespace Tests\Feature;

use App\Core\Context\Ctx;
use App\Core\Database\Db;
use App\Core\Jobs\JobsService;
use App\Models\Activity;
use App\Models\Alert;
use App\Models\Comment;
use App\Models\Consultation;
use App\Models\Contact;
use App\Models\Matter;
use App\Models\Movement;
use App\Models\RecordFollower;
use App\Models\UserPreference;
use App\Modules\Auth\AuthService;
use App\Modules\Comments\CommentsService;
use App\Modules\Monitors\Monitoring\MovementAlerts;
use Illuminate\Support\Carbon;
use Illuminate\Support\Facades\DB as Database;
use Tests\TestCase;

/** Comentários com @menção no processo, no atendimento e no contato, e o "Seguir": avisos, preferências e acesso. */
class CommentsFollowTest extends TestCase
{
    private function matter(array $t, array $extra = []): Matter
    {
        return Matter::admin()->create($extra + ['tenantId' => $t['tenant']->id, 'type' => 'CASE', 'title' => 'Caso '.self::uid(), 'status' => 'ACTIVE', 'visibility' => 'PUBLIC', 'responsibleId' => $t['user']->id, 'createdById' => $t['user']->id]);
    }

    /** @return list<string> */
    private function alertTitles(string $userId): array
    {
        return Alert::admin()->where('userId', $userId)->orderBy('createdAt')->pluck('title')->all();
    }

    public function test_comentario_com_mencao_avisa_o_colega_o_responsavel_e_quem_segue(): void
    {
        $t = $this->createTenantWithOwner();
        $ana = $this->addMember($t['tenant']->id, 'AUTONOMOUS_LAWYER');
        $bia = $this->addMember($t['tenant']->id, 'AUTONOMOUS_LAWYER');
        $m = $this->matter($t, ['responsibleId' => $ana['user']->id]);

        $bia['client']->post('/follows', ['entity' => 'MATTER', 'id' => $m->id])->assertOk()->assertJson(['following' => true, 'followers' => 1]);
        $bia['client']->post('/follows', ['entity' => 'MATTER', 'id' => $m->id])->assertOk()->assertJsonPath('followers', 1);

        $res = $t['client']->post('/comments', ['entity' => 'MATTER', 'id' => $m->id, 'text' => '@Ana veja o prazo', 'mentions' => [$ana['user']->id, 'nao-existe', $t['user']->id]])->assertStatus(201);
        $this->assertSame([$ana['user']->id], array_column($res->json('mentions'), 'id'));
        $this->assertTrue($res->json('canDelete'));
        $titles = $this->alertTitles($ana['user']->id);
        $this->assertCount(1, $titles, 'A mencionada (que também é responsável) recebe um aviso só');
        $this->assertStringContainsString('mencionou você no processo', $titles[0]);
        $this->assertStringContainsString('Novo comentário', $this->alertTitles($bia['user']->id)[0]);
        $this->assertSame([], $this->alertTitles($t['user']->id), 'Quem comenta não se avisa');
        $alert = Alert::admin()->where('userId', $bia['user']->id)->firstOrFail();
        $this->assertSame($m->id, $alert->matterId);
        $this->assertSame("/app/matters/{$m->id}?tab=comments", $alert->link);

        $list = $bia['client']->get("/comments?entity=MATTER&id={$m->id}")->assertOk()->json();
        $this->assertSame(['@Ana veja o prazo'], array_column($list, 'text'));
        $this->assertFalse($list[0]['canDelete']);
        $bia['client']->del('/comments/'.$list[0]['id'])->assertStatus(403);
        $t['client']->del('/comments/'.$list[0]['id'])->assertStatus(204);
        $this->assertSame(0, Comment::admin()->where('matterId', $m->id)->count());

        $bia['client']->del("/follows?entity=MATTER&id={$m->id}")->assertOk()->assertJson(['following' => false, 'followers' => 0]);
    }

    public function test_preferencia_desliga_o_aviso_de_comentarios(): void
    {
        $t = $this->createTenantWithOwner();
        $ana = $this->addMember($t['tenant']->id, 'AUTONOMOUS_LAWYER');
        UserPreference::admin()->create(['notificationPrefs' => ['inApp' => ['comments' => false], 'email' => ['comments' => false]]] + AuthService::defaultPreferences($ana['user']->id));
        $c = Contact::admin()->create(['tenantId' => $t['tenant']->id, 'kind' => 'PERSON', 'name' => 'Cliente', 'createdById' => $t['user']->id]);
        $t['client']->post('/comments', ['entity' => 'CONTACT', 'id' => $c->id, 'text' => 'Ligar amanhã', 'mentions' => [$ana['user']->id]])->assertStatus(201);
        $this->assertSame([], $this->alertTitles($ana['user']->id));
        $this->assertSame(['Ligar amanhã'], array_column($ana['client']->get("/comments?entity=CONTACT&id={$c->id}")->json(), 'text'));
        // Contato não tem "Seguir".
        $ana['client']->post('/follows', ['entity' => 'CONTACT', 'id' => $c->id])->assertStatus(422);
    }

    public function test_quem_nao_ve_o_registro_nao_comenta_nao_segue_nem_recebe(): void
    {
        $t = $this->createTenantWithOwner();
        $ana = $this->addMember($t['tenant']->id, 'AUTONOMOUS_LAWYER');
        $secret = $this->matter($t, ['visibility' => 'PRIVATE', 'title' => 'Sigiloso']);
        $consultation = Consultation::admin()->create(['tenantId' => $t['tenant']->id, 'subject' => 'Reservado', 'clientIds' => [], 'matterId' => $secret->id, 'responsibleId' => $t['user']->id, 'createdById' => $t['user']->id]);

        $ana['client']->get("/comments?entity=MATTER&id={$secret->id}")->assertStatus(404);
        $ana['client']->post('/comments', ['entity' => 'CONSULTATION', 'id' => $consultation->id, 'text' => 'x'])->assertStatus(404);
        $ana['client']->post('/follows', ['entity' => 'MATTER', 'id' => $secret->id])->assertStatus(404);
        // Mencionada sem acesso: o comentário sai, o aviso não.
        $t['client']->post('/comments', ['entity' => 'CONSULTATION', 'id' => $consultation->id, 'text' => '@Ana', 'mentions' => [$ana['user']->id]])->assertStatus(201);
        $this->assertSame([], $this->alertTitles($ana['user']->id));

        // Seguia e perdeu o acesso: o andamento não chega.
        $open = $this->matter($t, ['visibility' => 'PUBLIC']);
        $ana['client']->post('/follows', ['entity' => 'MATTER', 'id' => $open->id])->assertOk();
        Matter::admin()->where('id', $open->id)->update(['visibility' => 'PRIVATE']);
        $mv = Movement::admin()->create(['tenantId' => $t['tenant']->id, 'matterId' => $open->id, 'source' => 'MANUAL', 'occurredAt' => Carbon::now(), 'contentHtml' => '<p>Andamento</p>']);
        Ctx::runAsTenant($t['tenant']->id, fn () => app(MovementAlerts::class)->notifyMovements($t['tenant']->id, ['matter' => Matter::admin()->findOrFail($open->id), 'count' => 1, 'body' => 'Andamento', 'movementIds' => [$mv->id]]));
        $this->assertSame([], $this->alertTitles($ana['user']->id));
    }

    public function test_quem_segue_recebe_andamentos_e_prazos_como_o_responsavel(): void
    {
        $t = $this->createTenantWithOwner();
        $tid = $t['tenant']->id;
        $ana = $this->addMember($tid, 'AUTONOMOUS_LAWYER');
        $m = $this->matter($t);
        $ana['client']->post('/follows', ['entity' => 'MATTER', 'id' => $m->id])->assertOk();

        $mv = Movement::admin()->create(['tenantId' => $tid, 'matterId' => $m->id, 'source' => 'MANUAL', 'occurredAt' => Carbon::now(), 'contentHtml' => '<p>Sentença publicada</p>']);
        Ctx::runAsTenant($tid, fn () => app(MovementAlerts::class)->notifyMovements($tid, ['matter' => $m, 'count' => 1, 'body' => 'Sentença publicada', 'movementIds' => [$mv->id]]));
        $this->assertSame(['Novo andamento recebido'], $this->alertTitles($ana['user']->id));

        $consultation = Consultation::admin()->create(['tenantId' => $tid, 'subject' => 'Consulta', 'clientIds' => [], 'responsibleId' => $t['user']->id, 'createdById' => $t['user']->id]);
        $ana['client']->post('/follows', ['entity' => 'CONSULTATION', 'id' => $consultation->id])->assertOk()->assertJsonPath('following', true);
        $this->assertTrue($ana['client']->get("/follows?entity=CONSULTATION&id={$consultation->id}")->json('following'));
        $due = Carbon::now()->addDays(3);
        foreach ([['matterId' => $m->id], ['consultationId' => $consultation->id]] as $link) {
            Activity::admin()->create($link + ['tenantId' => $tid, 'type' => 'DEADLINE', 'title' => 'Contestação', 'status' => 'OPEN', 'dueDate' => $due->toDateString(), 'alertAmount' => 3, 'alertUnit' => 'DAYS', 'alertAt' => Carbon::now()->subHour(), 'responsibleId' => $t['user']->id, 'createdById' => $t['user']->id]);
        }
        app(JobsService::class)->runNow('activities.alerts', ['tenantId' => $tid, 'now' => Carbon::now()->toIso8601String()]);
        $this->assertCount(2, array_filter($this->alertTitles($ana['user']->id), static fn ($title) => str_starts_with($title, 'Prazo se aproximando')));
    }

    public function test_isolamento_entre_escritorios(): void
    {
        $a = $this->createTenantWithOwner();
        $b = $this->createTenantWithOwner();
        $m = $this->matter($a);
        $a['client']->post('/comments', ['entity' => 'MATTER', 'id' => $m->id, 'text' => 'Interno'])->assertStatus(201);
        $a['client']->post('/follows', ['entity' => 'MATTER', 'id' => $m->id])->assertOk();
        $b['client']->get("/comments?entity=MATTER&id={$m->id}")->assertStatus(404);
        $b['client']->post('/follows', ['entity' => 'MATTER', 'id' => $m->id])->assertStatus(404);
        $b['client']->del('/comments/'.Comment::admin()->where('matterId', $m->id)->value('id'))->assertStatus(404);
        $seen = Ctx::runAsTenant($b['tenant']->id, static fn () => Db::tx(static fn () => [
            Database::connection('pgsql')->table('Comment')->where('matterId', $m->id)->count(),
            Database::connection('pgsql')->table('RecordFollower')->where('matterId', $m->id)->count(),
        ]));
        $this->assertSame([0, 0], $seen);
        $this->assertSame(1, RecordFollower::admin()->where('matterId', $m->id)->count());
    }

    public function test_acima_do_limite_somem_os_mais_antigos_e_nao_os_novos(): void
    {
        $t = $this->createTenantWithOwner();
        $m = $this->matter($t);
        $now = now();
        $rows = [];
        for ($i = 0; $i < CommentsService::MAX_LIST + 2; $i++) {
            $rows[] = ['id' => 'cmt'.str_pad((string) $i, 6, '0', STR_PAD_LEFT).self::uid(), 'tenantId' => $t['tenant']->id, 'matterId' => $m->id, 'authorId' => $t['user']->id, 'kind' => 'MANUAL', 'text' => "Comentário $i", 'mentions' => '{}', 'createdAt' => $now->copy()->subMinutes(1000 - $i)];
        }
        Database::connection('admin')->table('Comment')->insert($rows);
        $t['client']->post('/comments', ['entity' => 'MATTER', 'id' => $m->id, 'text' => 'O mais novo'])->assertStatus(201);
        $list = $t['client']->get("/comments?entity=MATTER&id={$m->id}")->assertOk()->json();
        $this->assertCount(CommentsService::MAX_LIST, $list);
        $this->assertSame('O mais novo', end($list)['text']);
        $this->assertNotContains('Comentário 0', array_column($list, 'text'));
    }
}
