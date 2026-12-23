<?php

namespace Tests\Feature;

use App\Core\Shared\Validators;
use App\Models\Alert;
use App\Models\Matter;
use App\Models\OutboundMessage;
use App\Models\Publication;
use App\Models\PublicationSearch;
use App\Models\RecordFollower;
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
        ['user' => $b] = $this->addMember($tenant->id, 'AUTONOMOUS_LAWYER');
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
        $mails = OutboundMessage::admin()->where('tenantId', $tenant->id)->where('template', 'alert.publication')->get();
        $this->assertSame([$email], $mails->pluck('to')->all());
        $this->assertStringContainsString($first->content, $mails[0]->payload['html']);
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
}
