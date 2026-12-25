<?php

namespace Tests\Feature;

use App\Core\Services\SettingsService;
use App\Core\Shared\Validators;
use App\Models\Activity;
use App\Models\Alert;
use App\Models\Matter;
use App\Models\Movement;
use App\Models\OutboundMessage;
use App\Models\Publication;
use App\Models\PublicationSearch;
use App\Models\RecordFollower;
use App\Models\ServiceHeartbeat;
use App\Models\UserPreference;
use App\Modules\Alerts\AlertsService;
use App\Modules\SearchApi\SearchApiJobs;
use Illuminate\Http\Client\Factory;
use Illuminate\Support\Carbon;
use Illuminate\Support\Facades\Http;
use RuntimeException;
use Tests\TestCase;
use Throwable;

/** Captura do DJEN no lado do Laravel: a fila de avisos gravada pelo serviço, as canceladas e o alerta de fonte parada. */
class Lote03CapturaTest extends TestCase
{
    private function search(string $tenantId, array $recipientIds, array $extra = []): PublicationSearch
    {
        return PublicationSearch::admin()->create($extra + [
            'tenantId' => $tenantId, 'personKind' => 'PF', 'name' => 'Ana Ribeiro Prado', 'homonymRisk' => false, 'oabNumber' => '123456', 'oabUf' => 'SP',
            'scope' => 'ALL', 'states' => [], 'recipientIds' => $recipientIds, 'isActive' => true, 'activeFrom' => Carbon::now()->subDay(),
        ]);
    }

    /** Publicação como a captura a grava: na fila, com quem deve saber dela. */
    private function captured(string $tenantId, array $userIds, array $extra = []): Publication
    {
        return Publication::admin()->create($extra + [
            'id' => 'djen_'.self::uid().self::uid(), 'tenantId' => $tenantId, 'source' => 'DJEN', 'journal' => 'TJSP', 'content' => 'Intimação para réplica '.self::uid().'.',
            'communicationType' => 'Intimação', 'publishedAt' => Carbon::parse('2026-12-10T15:00:00Z'), 'alertPending' => true, 'alertUserIds' => $userIds, 'alertedUserIds' => [],
        ]);
    }

    private static function cnj(): string
    {
        $n = (string) random_int(1000000, 9999999);

        return $n.Validators::cnjCheckDigits($n, '2026', '8', '26', '0100').'20268260100';
    }

    /** Uma rodada em que o serviço responde `$reply` (corpo ou situação de erro), depois de `$during`. */
    private function round(array|int $reply = ['synced' => [], 'failed' => []], ?callable $during = null): ?Throwable
    {
        Http::swap(new Factory);
        Http::fake(['*/v1/court/jobs/searchApi.publications' => function () use ($reply, $during) {
            $during && $during();

            return is_int($reply) ? Http::response('', $reply) : Http::response(['result' => $reply, 'alerts' => []]);
        }]);
        try {
            app(SearchApiJobs::class)->capturePublications();
        } catch (Throwable $error) {
            return $error;
        }

        return null;
    }

    /** @return list<string> */
    private function titles(string $userId): array
    {
        return Alert::admin()->where('userId', $userId)->orderBy('createdAt')->orderBy('id')->pluck('title')->all();
    }

    public function test_aviso_sai_mesmo_quando_a_rodada_cai_depois_de_gravar(): void
    {
        ['user' => $user, 'tenant' => $tenant] = $this->createTenantWithOwner();
        $read = $this->search($tenant->id, [$user->id], ['lastError' => SearchApiJobs::CAPTURE_FAILURE, 'lastErrorAt' => Carbon::now()->subHours(2)]);
        $unread = $this->search($tenant->id, [$user->id]);
        $pub = null;
        $error = $this->round(502, function () use (&$pub, $tenant, $user, $read) {
            $pub = $this->captured($tenant->id, [$user->id], ['searchId' => $read->id]);
            PublicationSearch::admin()->where('id', $read->id)->update(['lastSyncAt' => Carbon::now()]);
        });
        $this->assertNotNull($error, 'a falha do serviço não é engolida');
        $this->assertSame(['1 nova publicação recebida'], $this->titles($user->id));
        $pub->refresh();
        $this->assertFalse($pub->alertPending);
        $this->assertSame([$user->id], $pub->alertedUserIds);
        // Lida antes da queda: sem "Falha na captura". A que não chegou a ser lida fica marcada.
        $this->assertNull($read->refresh()->lastError);
        $this->assertSame(SearchApiJobs::CAPTURE_FAILURE, $unread->refresh()->lastError);
        // A rodada seguinte não repete o aviso.
        $this->assertNull($this->round());
        $this->assertCount(1, $this->titles($user->id));
    }

    public function test_um_aviso_por_pessoa_com_o_total_da_rodada_e_o_email_com_o_texto(): void
    {
        ['user' => $a, 'tenant' => $tenant, 'email' => $email] = $this->createTenantWithOwner();
        // Sem a linha de preferências (entrou pelo convite e não abriu o perfil): valem os padrões, e o e-mail sai.
        ['user' => $b, 'email' => $invited] = $this->addMember($tenant->id, 'AUTONOMOUS_LAWYER');
        ['user' => $c] = $this->addMember($tenant->id, 'AUTONOMOUS_LAWYER');
        UserPreference::admin()->create(['userId' => $a->id, 'notificationPrefs' => [], 'widgetsConfig' => [], 'icalToken' => self::uid().self::uid()]);
        UserPreference::admin()->create(['userId' => $c->id, 'notificationPrefs' => ['email' => ['publications' => false]], 'widgetsConfig' => [], 'icalToken' => self::uid().self::uid()]);
        $first = $this->captured($tenant->id, [$a->id, $b->id]);
        $this->captured($tenant->id, [$b->id, $c->id]);
        $this->round();
        $this->assertSame(['1 nova publicação recebida'], $this->titles($a->id));
        $this->assertSame(['2 novas publicações recebidas'], $this->titles($b->id));
        $this->assertSame(['1 nova publicação recebida'], $this->titles($c->id));
        $alert = Alert::admin()->where('userId', $b->id)->firstOrFail();
        $this->assertSame(['PUBLICATION', '/app/publications'], [$alert->category, $alert->link]);
        // E-mail pela preferência "Publicações", com o texto do que chegou.
        $mails = OutboundMessage::admin()->where('tenantId', $tenant->id)->where('template', 'alert.publication')->get()->keyBy('to');
        $this->assertEqualsCanonicalizing([$email, $invited], $mails->keys()->all());
        $this->assertStringContainsString($first->content, $mails[$email]->payload['html']);
    }

    public function test_quem_segue_o_processo_e_avisado_da_publicacao_que_chega_nele(): void
    {
        ['user' => $owner, 'tenant' => $tenant] = $this->createTenantWithOwner();
        ['user' => $responsible] = $this->addMember($tenant->id, 'AUTONOMOUS_LAWYER');
        ['user' => $follower] = $this->addMember($tenant->id, 'AUTONOMOUS_LAWYER');
        $cnj = self::cnj();
        $hidden = self::cnj();
        $matter = Matter::admin()->create(['tenantId' => $tenant->id, 'type' => 'LAWSUIT', 'title' => 'Prado x Seguradora', 'cnjNumber' => $cnj, 'responsibleId' => $responsible->id, 'createdById' => $owner->id]);
        $private = Matter::admin()->create(['tenantId' => $tenant->id, 'type' => 'LAWSUIT', 'title' => 'Caso restrito', 'cnjNumber' => $hidden, 'responsibleId' => $owner->id, 'createdById' => $owner->id, 'visibility' => 'PRIVATE']);
        foreach ([[$matter, $follower], [$matter, $owner], [$private, $follower]] as [$m, $u]) {
            RecordFollower::admin()->create(['tenantId' => $tenant->id, 'matterId' => $m->id, 'userId' => $u->id]);
        }
        $pub = $this->captured($tenant->id, [$owner->id], ['cnjNumber' => $cnj]);
        $this->captured($tenant->id, [$owner->id], ['cnjNumber' => $hidden]);
        $this->round();
        $this->assertSame($matter->id, $pub->refresh()->matterId, 'o vínculo com o processo não depende de o serviço tê-lo feito');
        // Quem segue recebe pelo processo; quem já recebe pela pesquisa não recebe duas vezes; o restrito não vaza.
        $this->assertSame(['Nova publicação no processo Prado x Seguradora'], $this->titles($follower->id));
        $this->assertSame("/app/matters/{$matter->id}?tab=events", Alert::admin()->where('userId', $follower->id)->value('link'));
        $this->assertSame(['2 novas publicações recebidas'], $this->titles($owner->id));
        $this->round();
        $this->assertCount(1, $this->titles($follower->id));
    }

    public function test_publicacao_ja_tratada_sai_da_fila_sem_aviso_e_a_nova_pesquisa_que_a_traz_avisa_so_quem_falta(): void
    {
        ['user' => $a, 'tenant' => $tenant] = $this->createTenantWithOwner();
        ['user' => $b] = $this->addMember($tenant->id, 'AUTONOMOUS_LAWYER');
        $treated = $this->captured($tenant->id, [$a->id], ['status' => 'REJECTED']);
        $shared = $this->captured($tenant->id, [$a->id, $b->id], ['alertedUserIds' => [$a->id]]);
        $this->round();
        $this->assertSame([], $this->titles($a->id));
        $this->assertSame(['1 nova publicação recebida'], $this->titles($b->id));
        $this->assertFalse($treated->refresh()->alertPending);
        $this->assertEqualsCanonicalizing([$a->id, $b->id], $shared->refresh()->alertedUserIds);
    }

    public function test_aviso_que_falha_continua_na_fila_e_nao_prende_os_outros_escritorios(): void
    {
        ['user' => $a, 'tenant' => $broken] = $this->createTenantWithOwner();
        ['user' => $b, 'tenant' => $healthy] = $this->createTenantWithOwner();
        $pub = $this->captured($broken->id, [$a->id]);
        $this->captured($healthy->id, [$b->id]);
        $real = app(AlertsService::class);
        $this->mock(AlertsService::class, function ($mock) use ($real, $broken) {
            $mock->shouldReceive('notifyInTransaction')->andReturnUsing(function ($users, $input, $connection, &$after) use ($real, $broken) {
                if ($input['tenantId'] === $broken->id) {
                    throw new RuntimeException('banco indisponível');
                }

                return $real->notifyInTransaction($users, $input, $connection, $after);
            });
        });
        $this->round();
        $this->assertSame([[], ['1 nova publicação recebida']], [$this->titles($a->id), $this->titles($b->id)]);
        $this->assertTrue($pub->refresh()->alertPending);
        $this->app->forgetInstance(AlertsService::class);
        $this->app->offsetUnset(AlertsService::class);
        $this->round();
        $this->assertSame(['1 nova publicação recebida'], $this->titles($a->id));
    }

    public function test_cancelada_no_djen_avisa_quem_ja_sabia_e_sinaliza_o_prazo_criado_dela(): void
    {
        ['client' => $c, 'user' => $owner, 'tenant' => $tenant] = $this->createTenantWithOwner();
        ['user' => $lawyer] = $this->addMember($tenant->id, 'AUTONOMOUS_LAWYER');
        ['user' => $late] = $this->addMember($tenant->id, 'AUTONOMOUS_LAWYER');
        $cnj = self::cnj();
        $matter = Matter::admin()->create(['tenantId' => $tenant->id, 'type' => 'LAWSUIT', 'title' => 'Prado x Seguradora', 'cnjNumber' => $cnj, 'responsibleId' => $owner->id, 'createdById' => $owner->id]);
        $pub = $this->captured($tenant->id, [$owner->id], ['cnjNumber' => $cnj]);
        $this->round();
        $c->post("/publications/{$pub->id}/assign", ['matterId' => $matter->id, 'createActivities' => [
            ['type' => 'DEADLINE', 'title' => 'Réplica', 'dueDate' => '2027-02-10', 'responsibleId' => $lawyer->id],
            ['type' => 'DEADLINE', 'title' => 'Já cumprido', 'dueDate' => '2027-02-10', 'responsibleId' => $lawyer->id],
        ]])->assertStatus(200);
        $deadline = Activity::admin()->where('sourcePublicationId', $pub->id)->where('title', 'Réplica')->firstOrFail();
        $done = Activity::admin()->where('sourcePublicationId', $pub->id)->where('title', 'Já cumprido')->firstOrFail();
        $done->update(['status' => 'DONE']);
        Alert::admin()->where('tenantId', $tenant->id)->delete();

        // A releitura do DJEN traz a publicação como cancelada, e outra pesquisa passou a incluir mais uma pessoa.
        $canceled = ['canceledAt' => Carbon::parse('2026-12-11T15:00:00Z'), 'cancelReason' => 'Publicada em <duplicidade>', 'alertPending' => true];
        $pub->refresh()->update($canceled + ['alertUserIds' => [$owner->id, $late->id]]);
        $this->round();

        $formatted = Validators::formatCnj($cnj);
        $this->assertSame(["Publicação cancelada no DJEN: processo $formatted"], $this->titles($owner->id));
        $alert = Alert::admin()->where('userId', $owner->id)->firstOrFail();
        $this->assertSame(["/app/publications/{$pub->id}", true, 'Cancelada em 11/12/2026. Motivo: Publicada em <duplicidade>.'], [$alert->link, $alert->important, $alert->body]);
        $this->assertSame([], $this->titles($late->id), 'quem não soube da publicação não precisa saber do cancelamento');
        // O prazo em aberto avisa o responsável, abre o prazo e fica com o registro; o concluído não muda.
        $this->assertSame(['Publicação cancelada no DJEN: confira “Réplica”'], $this->titles($lawyer->id));
        $this->assertSame([$deadline->id, "/app/calendar?activity={$deadline->id}"], array_values(Alert::admin()->where('userId', $lawyer->id)->firstOrFail(['activityId', 'link'])->only(['activityId', 'link'])));
        $note = '<p><strong>Publicação cancelada no DJEN em 11/12/2026.</strong> Motivo: Publicada em &lt;duplicidade&gt;.</p>';
        $this->assertSame($deadline->description.$note, $deadline->refresh()->description);
        $this->assertSame(2, $deadline->version, 'quem está com o prazo aberto na tela não grava por cima do registro');
        $this->assertStringNotContainsString('cancelada', (string) $done->refresh()->description);
        $this->assertStringStartsWith($note, Movement::admin()->where('matterId', $matter->id)->where('sourceKey', "publication:{$pub->id}")->value('contentHtml'));
        // Página da publicação: data e motivo saem na API.
        $detail = $c->get("/publications/{$pub->id}");
        $this->assertSame(['2026-12-11T15:00:00.000Z', 'Publicada em <duplicidade>'], [$detail->json('canceledAt'), $detail->json('cancelReason')]);
        // Uma vez só.
        $this->round();
        $this->assertSame([1, 1], [count($this->titles($owner->id)), count($this->titles($lawyer->id))]);
        $this->assertSame($deadline->description, $deadline->refresh()->description);
    }

    public function test_cancelada_antes_de_avisar_nao_e_anunciada_como_nova_e_a_antiga_avisa_a_pesquisa(): void
    {
        ['user' => $owner, 'tenant' => $tenant] = $this->createTenantWithOwner();
        $search = $this->search($tenant->id, [$owner->id]);
        $canceled = ['searchId' => $search->id, 'canceledAt' => Carbon::parse('2026-12-11T15:00:00Z'), 'cancelReason' => null];
        $this->captured($tenant->id, [$owner->id], $canceled);
        $this->round();
        $this->assertSame([], $this->titles($owner->id));
        // Gravada antes da fila de avisos: não há registro de quem soube, então vale quem recebe pela pesquisa.
        $this->captured($tenant->id, [], ['alertUserIds' => null, 'alertedUserIds' => null] + $canceled);
        $this->round();
        $this->assertSame(['Publicação cancelada no DJEN'], $this->titles($owner->id));
        $this->assertSame('Cancelada em 11/12/2026.', Alert::admin()->where('userId', $owner->id)->value('body'));
    }

    public function test_cancelada_chega_a_quem_segue_o_processo_so_enquanto_ele_o_ve(): void
    {
        ['user' => $owner, 'tenant' => $tenant] = $this->createTenantWithOwner();
        ['user' => $follower] = $this->addMember($tenant->id, 'AUTONOMOUS_LAWYER');
        ['user' => $outsider] = $this->addMember($tenant->id, 'AUTONOMOUS_LAWYER');
        $make = function (string $visibility, string $userId) use ($tenant, $owner): array {
            $cnj = self::cnj();
            $matter = Matter::admin()->create(['tenantId' => $tenant->id, 'type' => 'LAWSUIT', 'title' => "Caso $visibility", 'cnjNumber' => $cnj, 'responsibleId' => $owner->id, 'createdById' => $owner->id, 'visibility' => $visibility]);
            RecordFollower::admin()->create(['tenantId' => $tenant->id, 'matterId' => $matter->id, 'userId' => $userId]);

            return [$matter, $this->captured($tenant->id, [$owner->id], ['cnjNumber' => $cnj])];
        };
        [$open, $seen] = $make('PUBLIC', $follower->id);
        [, $revoked] = $make('PUBLIC', $follower->id);
        [$private, $hidden] = $make('PRIVATE', $outsider->id);
        $this->round();
        $this->assertEqualsCanonicalizing([$owner->id, $follower->id], $seen->refresh()->alertedUserIds);
        $this->assertSame([$owner->id], $hidden->refresh()->alertedUserIds, 'quem segue e não vê o processo não foi avisado');
        Alert::admin()->where('tenantId', $tenant->id)->delete();

        // Um dos processos deixa de ser visto por quem o segue antes do cancelamento; o restrito passa a ser visto depois da captura.
        Matter::admin()->where('id', $revoked->refresh()->matterId)->update(['visibility' => 'PRIVATE']);
        Matter::admin()->where('id', $private->id)->update(['visibility' => 'PUBLIC']);
        foreach ([$seen, $revoked, $hidden] as $pub) {
            $pub->refresh()->update(['canceledAt' => Carbon::parse('2026-12-11T15:00:00Z'), 'alertPending' => true]);
        }
        $this->round();
        $this->assertSame(['Publicação cancelada no DJEN: processo '.Validators::formatCnj($seen->cnjNumber)], $this->titles($follower->id));
        $alert = Alert::admin()->where('userId', $follower->id)->firstOrFail();
        $this->assertSame([$open->id, "/app/matters/{$open->id}?tab=events"], [$alert->matterId, $alert->link]);
        $this->assertSame([], $this->titles($outsider->id));
        $this->assertCount(3, $this->titles($owner->id));
    }

    public function test_cancelamento_fica_no_andamento_da_vinculada_depois_e_da_dispensada(): void
    {
        ['user' => $owner, 'tenant' => $tenant] = $this->createTenantWithOwner();
        ['user' => $lawyer] = $this->addMember($tenant->id, 'AUTONOMOUS_LAWYER');
        $canceled = ['canceledAt' => Carbon::parse('2026-12-12T01:30:00Z'), 'cancelReason' => ' Publicada em <duplicidade> & erro. ', 'alertPending' => true];
        $note = '<p><strong>Publicação cancelada no DJEN em 11/12/2026.</strong> Motivo: Publicada em &lt;duplicidade&gt; &amp; erro.</p>';
        $matter = fn (string $cnj) => Matter::admin()->create(['tenantId' => $tenant->id, 'type' => 'LAWSUIT', 'title' => 'Prado x Seguradora', 'cnjNumber' => $cnj, 'responsibleId' => $owner->id, 'createdById' => $owner->id]);
        $movement = static fn (Publication $pub) => (string) Movement::admin()->where('sourceKey', "publication:{$pub->id}")->value('contentHtml');

        // Cancelada e entregue sem processo; o processo é cadastrado depois.
        $linked = $this->captured($tenant->id, [$owner->id], ['cnjNumber' => self::cnj()]);
        $this->round();
        $linked->refresh()->update($canceled);
        $this->round();
        $matter($linked->cnjNumber);
        // A mesma situação com o vínculo e o cancelamento na mesma rodada.
        $same = $this->captured($tenant->id, [$owner->id], ['cnjNumber' => self::cnj()] + $canceled);
        $matter($same->cnjNumber);
        $valid = $this->captured($tenant->id, [$owner->id], ['cnjNumber' => self::cnj()]);
        $matter($valid->cnjNumber);
        $this->round();
        $this->round();
        foreach ([$linked, $same] as $pub) {
            $this->assertStringStartsWith($note.'<p><strong>Publicação — TJSP</strong></p>', $movement($pub));
            $this->assertSame(1, substr_count($movement($pub), 'cancelada no DJEN'));
        }
        $this->assertStringStartsWith('<p><strong>Publicação — TJSP</strong></p>', $movement($valid));

        // Dispensada antes do cancelamento: ninguém é avisado dela, só quem responde pelo prazo que ela deixou em aberto.
        $rejected = $this->captured($tenant->id, [$owner->id], ['cnjNumber' => self::cnj()]);
        $matter($rejected->cnjNumber);
        $this->round();
        Activity::admin()->create(['tenantId' => $tenant->id, 'type' => 'DEADLINE', 'title' => 'Réplica', 'status' => 'OPEN', 'dueDate' => '2027-02-10', 'responsibleId' => $lawyer->id, 'createdById' => $owner->id, 'sourcePublicationId' => $rejected->id]);
        Alert::admin()->where('tenantId', $tenant->id)->delete();
        $rejected->refresh()->update(['status' => 'REJECTED', 'treatedById' => $owner->id] + $canceled);
        $this->round();
        $this->assertStringStartsWith($note, $movement($rejected));
        $this->assertSame([], $this->titles($owner->id));
        $this->assertSame(['Publicação cancelada no DJEN: confira “Réplica”'], $this->titles($lawyer->id));
    }

    public function test_comunicacao_ilegivel_avisa_uma_vez_so_mesmo_quem_recebe_apenas_por_email(): void
    {
        ['user' => $owner, 'tenant' => $tenant] = $this->createTenantWithOwner();
        ['user' => $mailOnly, 'email' => $email] = $this->addMember($tenant->id, 'AUTONOMOUS_LAWYER');
        UserPreference::admin()->updateOrCreate(['userId' => $mailOnly->id], ['notificationPrefs' => ['inApp' => ['publications' => false]], 'widgetsConfig' => [], 'icalToken' => self::uid().self::uid()]);
        $mails = static fn () => OutboundMessage::admin()->where('to', $email)->where('template', 'alert.publication')->orderBy('createdAt')->orderBy('id')->get();
        $search = $this->search($tenant->id, [$owner->id, $mailOnly->id]);
        $read = static fn (int $count) => static fn () => PublicationSearch::admin()->where('id', $search->id)->update(['unreadablePending' => $count, 'lastSyncAt' => Carbon::now()]);

        $this->round(during: $read(2));
        $this->round();
        $this->round();
        $this->assertSame(['2 comunicações do DJEN não puderam ser lidas'], $this->titles($owner->id));
        $alert = Alert::admin()->where('userId', $owner->id)->firstOrFail();
        $this->assertSame([true, '/app/publications', 'Elas chegaram sem identificador ou data e não entraram em Publicações. Consulte “Ana Ribeiro Prado” em comunica.pje.jus.br para não perder um prazo.'], [$alert->important, $alert->link, $alert->body]);
        $this->assertSame([], $this->titles($mailOnly->id));
        $this->assertCount(1, $mails());

        // O serviço contou mais uma e a rodada caiu: o aviso sai assim mesmo, só dela.
        $this->round(500, $read(1));
        $this->round();
        $this->assertSame('1 comunicação do DJEN não pôde ser lida', $this->titles($owner->id)[1] ?? null);
        $this->assertCount(2, $this->titles($owner->id));
        $this->assertCount(2, $mails());
        $this->assertSame(0, $search->refresh()->unreadablePending);
    }

    /** @return list<string> assuntos dos e-mails de alerta mandados ao Super Admin */
    private function opsMails(string $email): array
    {
        return OutboundMessage::admin()->where('to', $email)->where('template', 'ops.alert')->orderBy('createdAt')->orderBy('id')->pluck('subject')->all();
    }

    private function beat(string $service, bool $ok, ?string $message = null): void
    {
        ServiceHeartbeat::admin()->updateOrCreate(['service' => $service], ['ok' => $ok, 'message' => $message, 'lastSeenAt' => Carbon::now()]);
    }

    /** JUS.BR ligado e nenhum alerta em curso; no fim, as configurações globais voltam a não existir. */
    private function sources(): SettingsService
    {
        $settings = app(SettingsService::class);
        $clean = static function () use ($settings) {
            foreach (['ops.alert.searchApi.DJEN', 'ops.alert.searchApi.JUSBR', 'searchApi.integration.JUSBR'] as $key) {
                $settings->remove($key);
            }
            ServiceHeartbeat::admin()->whereIn('service', ['DJEN', 'JUSBR'])->delete();
        };
        $clean();
        $this->beforeApplicationDestroyed($clean);
        $settings->set('searchApi.integration.JUSBR', ['enabled' => true]);

        return $settings;
    }

    public function test_djen_parado_avisa_os_super_admins_uma_vez_e_avisa_a_volta(): void
    {
        $this->sources();
        $email = $this->createSuperAdmin()['email'];
        $jobs = app(SearchApiJobs::class);
        $this->travelTo('2026-12-18T11:01:00Z');
        $this->beat('JUSBR', true);
        $this->beat('DJEN', false, 'O DJEN recusou o acesso (HTTP 403). Nova tentativa a partir das 08:31:00.');
        $jobs->alertSourceHealth();
        // Só depois de uma rodada inteira sem volta: a captura é de 2 em 2 horas, e a falha de minutos se resolve na seguinte.
        $this->travelTo('2026-12-18T13:00:00Z');
        $jobs->alertSourceHealth();
        $this->assertSame([], $this->opsMails($email));
        $this->travelTo('2026-12-18T13:21:00Z');
        $this->assertSame(['JUSBR' => ['failing' => false], 'DJEN' => ['failing' => true, 'since' => '2026-12-18T11:01:00+00:00']], $jobs->alertSourceHealth());
        $jobs->alertSourceHealth();
        $this->assertSame(['DJEN parado — Orvya'], $this->opsMails($email));
        $html = OutboundMessage::admin()->where('to', $email)->firstOrFail()->payload['html'];
        $this->assertStringContainsString('parada desde 18/12/2026 às 08:01', $html);
        $this->assertStringContainsString('O DJEN recusou o acesso (HTTP 403).', $html);
        $this->assertStringContainsString('Super Admin › Integrações › Consultas judiciais › Fontes do CNJ', $html);
        $this->beat('DJEN', true);
        $jobs->alertSourceHealth();
        $jobs->alertSourceHealth();
        $this->assertSame(['DJEN parado — Orvya', 'DJEN voltou a funcionar — Orvya'], $this->opsMails($email));
    }

    public function test_card_do_djen_em_falha_desde_a_versao_anterior_nao_vira_email_falso(): void
    {
        $this->sources();
        $email = $this->createSuperAdmin()['email'];
        $jobs = app(SearchApiJobs::class);
        $this->travelTo('2026-12-18T11:01:00Z');
        $this->beat('JUSBR', true);
        $this->beat('DJEN', false, 'O DJEN falhou 5 vezes seguidas.');
        // Primeira volta do alerta dias depois, com a captura funcionando: a rodada seguinte tira o card da falha.
        $this->travelTo('2026-12-23T11:10:00Z');
        $this->assertSame('2026-12-23T11:10:00+00:00', $jobs->alertSourceHealth()['DJEN']['since']);
        $this->travelTo('2026-12-23T13:10:00Z');
        $jobs->alertSourceHealth();
        $this->beat('DJEN', true);
        $jobs->alertSourceHealth();
        $this->assertSame([], $this->opsMails($email));
    }

    public function test_jusbr_suspenso_continua_avisando_em_vinte_minutos_e_so_ligado(): void
    {
        $settings = $this->sources();
        $email = $this->createSuperAdmin()['email'];
        $jobs = app(SearchApiJobs::class);
        $this->beat('DJEN', true);
        $this->travelTo('2026-12-18T11:00:00Z');
        $this->beat('JUSBR', false, 'Certificado recusado.');
        $jobs->alertSourceHealth();
        $this->travelTo('2026-12-18T11:20:00Z');
        $jobs->alertSourceHealth();
        $this->assertSame(['JUS.BR suspenso — Orvya'], $this->opsMails($email));
        $settings->set('searchApi.integration.JUSBR', ['enabled' => false]);
        $jobs->alertSourceHealth();
        $this->assertSame(['JUS.BR suspenso — Orvya', 'JUS.BR voltou a funcionar — Orvya'], $this->opsMails($email));
        $this->assertStringContainsString('ou foi desligada no painel', OutboundMessage::admin()->where('to', $email)->where('subject', 'like', 'JUS.BR voltou%')->firstOrFail()->payload['html']);
    }
}
