<?php

namespace Tests\Feature;

use App\Core\Context\Ctx;
use App\Core\Database\Db;
use App\Core\Jobs\JobsService;
use App\Core\Services\SessionService;
use App\Models\Alert;
use App\Models\Bill;
use App\Models\Consultation;
use App\Models\Contact;
use App\Models\Document;
use App\Models\Matter;
use App\Models\Membership;
use App\Models\PushDevice;
use App\Models\Session;
use App\Models\UserPreference;
use App\Modules\Alerts\AlertsService;
use App\Modules\Alerts\ApnsClient;
use App\Modules\Alerts\PushService;
use App\Modules\Financial\BillsService;
use App\Modules\Matters\MattersService;
use Illuminate\Support\Carbon;
use RuntimeException;
use Tests\ApiClient;
use Tests\TestCase;
use Tests\Unit\ApnsDerTest;

/** Notificações push do app do iPhone: aparelhos (Meu perfil), envio pelo APNs (cliente falso) e os pontos que enfileiram. */
class PushTest extends TestCase
{
    use ActivitiesHelpers;

    private ?string $pem = null;

    private static function token(): string
    {
        return bin2hex(random_bytes(32));
    }

    /** Liga o APNs com uma chave P-256 gerada no teste e troca o cliente HTTP pelo falso. */
    private function apns(): FakeApnsClient
    {
        $key = openssl_pkey_new(['curve_name' => 'prime256v1', 'private_key_type' => OPENSSL_KEYTYPE_EC]);
        openssl_pkey_export($key, $pem);
        $this->pem = $pem;
        config(['orvya.apns.key_id' => 'KEY1234567', 'orvya.apns.team_id' => 'X23B5MZ5FB', 'orvya.apns.topic' => 'net.orvya.ios', 'orvya.apns.key_p8' => base64_encode($pem)]);
        $fake = new FakeApnsClient;
        $this->app->instance(ApnsClient::class, $fake);

        return $fake;
    }

    private function register(ApiClient $client, ?string $token = null, string $environment = 'production'): string
    {
        $token ??= self::token();
        $client->post('/me/devices', ['token' => $token, 'environment' => $environment, 'platform' => 'IOS', 'appVersion' => '1.0.0 (7)'])->assertStatus(204);

        return $token;
    }

    /** @return array{sent: int, removed: int} */
    private function send(string $tenantId, string $userId, array $alertIds, array $extra = []): array
    {
        return app(JobsService::class)->runNow(PushService::JOB, ['tenantId' => $tenantId, 'userId' => $userId, 'alertIds' => $alertIds] + $extra);
    }

    private function pushSpy(): PushSpy
    {
        $spy = new PushSpy(app(JobsService::class), app(ApnsClient::class));
        $this->app->instance(PushService::class, $spy);

        return $spy;
    }

    public function test_registra_reatribui_e_remove_o_aparelho_pelo_token(): void
    {
        ['client' => $owner, 'user' => $user, 'tenant' => $tenant] = $this->createTenantWithOwner();
        ['client' => $other, 'user' => $otherUser] = $this->addMember($tenant->id, 'AUTONOMOUS_LAWYER');
        $token = strtoupper(self::token());
        $this->register($owner, $token, 'sandbox');
        $device = PushDevice::admin()->where('token', strtolower($token))->firstOrFail();
        $session = Session::admin()->where('userId', $user->id)->firstOrFail();
        $this->assertSame([$user->id, $session->id, 'sandbox', 'IOS', '1.0.0 (7)'], [$device->userId, $device->sessionId, $device->environment, $device->platform, $device->appVersion]);

        // O mesmo token (troca de conta no iPhone) passa ao usuário e à sessão atuais, sem duplicar.
        $this->register($other, strtolower($token));
        $device = PushDevice::admin()->where('token', strtolower($token))->firstOrFail();
        $this->assertSame([$otherUser->id, 'production'], [$device->userId, $device->environment]);
        $this->assertSame(1, PushDevice::admin()->where('token', strtolower($token))->count());

        // Remover o aparelho de outra pessoa não muda nada (204 também para token desconhecido).
        $owner->del('/me/devices/'.strtolower($token))->assertStatus(204);
        $this->assertTrue(PushDevice::admin()->where('token', strtolower($token))->exists());
        $owner->del('/me/devices/'.self::token())->assertStatus(204);
        $other->del("/me/devices/$token")->assertStatus(204);
        $this->assertFalse(PushDevice::admin()->where('token', strtolower($token))->exists());

        $owner->post('/me/devices', ['token' => 'abc', 'environment' => 'production', 'platform' => 'IOS'])->assertStatus(422);
        $owner->post('/me/devices', ['token' => self::token(), 'environment' => 'staging', 'platform' => 'IOS'])->assertStatus(422);
        $owner->post('/me/devices', ['token' => self::token(), 'environment' => 'production', 'platform' => 'ANDROID'])->assertStatus(422);
    }

    public function test_android_preserva_caixa_roda_token_e_remove_so_a_sessao_atual(): void
    {
        ['client' => $owner, 'user' => $user, 'tenant' => $tenant] = $this->createTenantWithOwner();
        $ios = $this->register($this->clientFor($user->id, $tenant->id));
        $body = ['platform' => 'ANDROID', 'environment' => 'production', 'token' => 'MixedCase:'.self::token()];
        $owner->post('/me/devices', $body)->assertNoContent();
        $this->assertTrue(PushDevice::admin()->where('token', $body['token'])->exists());
        $next = 'NewToken:'.self::token();
        $owner->post('/me/devices', array_merge($body, ['token' => $next]))->assertNoContent();
        $this->assertFalse(PushDevice::admin()->where('token', $body['token'])->exists());
        $owner->del('/me/devices/android/current')->assertNoContent();
        $this->assertFalse(PushDevice::admin()->where('token', $next)->exists());
        $this->assertTrue(PushDevice::admin()->where('token', $ios)->exists());
    }

    public function test_sessao_do_portal_recebe_404(): void
    {
        ['user' => $owner, 'tenant' => $tenant] = $this->createTenantWithOwner();
        $portal = $this->clientFor($owner->id, $tenant->id, 'PORTAL');
        $token = self::token();
        $portal->post('/me/devices', ['token' => $token, 'environment' => 'production', 'platform' => 'IOS'])->assertStatus(404);
        $portal->del("/me/devices/$token")->assertStatus(404);
        $this->assertFalse(PushDevice::admin()->where('token', $token)->exists());
    }

    public function test_logout_e_revogacao_da_sessao_apagam_o_aparelho(): void
    {
        ['client' => $owner, 'user' => $user, 'tenant' => $tenant] = $this->createTenantWithOwner();
        $token = $this->register($owner);
        $owner->post('/auth/logout')->assertStatus(204);
        $this->assertFalse(PushDevice::admin()->where('token', $token)->exists());

        // Revogada por outro caminho (outra sessão, troca de senha, painel): o gatilho do banco tira o aparelho.
        $phone = $this->clientFor($user->id, $tenant->id);
        $token = $this->register($phone);
        $sessionId = PushDevice::admin()->where('token', $token)->value('sessionId');
        $desk = $this->clientFor($user->id, $tenant->id);
        $desk->del('/auth/sessions/'.substr($sessionId, 0, 16))->assertStatus(204);
        $this->assertFalse(PushDevice::admin()->where('token', $token)->exists());
        $kept = $this->register($desk);
        app(SessionService::class)->revokeAllForUser($user->id, PushDevice::admin()->where('token', $kept)->value('sessionId'));
        $this->assertTrue(PushDevice::admin()->where('token', $kept)->exists());
    }

    public function test_envia_o_payload_do_contrato_do_app_com_badge_e_jwt(): void
    {
        $fake = $this->apns();
        ['client' => $owner, 'user' => $user, 'tenant' => $tenant] = $this->createTenantWithOwner();
        $token = $this->register($owner);
        $sandbox = $this->register($this->clientFor($user->id, $tenant->id), null, 'sandbox');
        // O badge soma as não lidas dos escritórios com vínculo ativo; o vínculo inativo fica de fora.
        ['tenant' => $second] = $this->createTenantWithOwner();
        Membership::admin()->create(['tenantId' => $second->id, 'userId' => $user->id, 'profile' => 'COLLABORATOR', 'status' => 'ACTIVE', 'acceptedAt' => Carbon::now()]);
        Alert::admin()->create(['tenantId' => $second->id, 'userId' => $user->id, 'category' => 'OTHER', 'title' => 'Outro escritório']);
        ['tenant' => $gone] = $this->createTenantWithOwner();
        Membership::admin()->create(['tenantId' => $gone->id, 'userId' => $user->id, 'profile' => 'COLLABORATOR', 'status' => 'INACTIVE']);
        Alert::admin()->create(['tenantId' => $gone->id, 'userId' => $user->id, 'category' => 'OTHER', 'title' => 'Vínculo encerrado']);
        Alert::admin()->create(['tenantId' => $tenant->id, 'userId' => $user->id, 'category' => 'OTHER', 'title' => 'Lido', 'readAt' => Carbon::now()]);

        $matter = Matter::admin()->create(['tenantId' => $tenant->id, 'type' => 'LAWSUIT', 'title' => 'João Pereira x Banco Horizonte', 'responsibleId' => $user->id, 'createdById' => $user->id]);
        $link = "/app/matters/{$matter->id}?tab=events&movementId=mov1";
        $movement = Alert::admin()->create(['tenantId' => $tenant->id, 'userId' => $user->id, 'category' => 'MOVEMENT', 'title' => 'Novo andamento recebido', 'body' => 'Conteúdo sigiloso do andamento', 'link' => $link, 'movementMatterId' => $matter->id, 'movementGroupKey' => "matter:{$matter->id}", 'movementIds' => ['mov1', 'mov2']]);
        $this->assertSame(['sent' => 2, 'removed' => 0], $this->send($tenant->id, $user->id, [$movement->id]));

        $this->assertCount(2, $fake->sent);
        $byUrl = array_column($fake->sent, null, 'url');
        $sent = $byUrl["https://api.push.apple.com/3/device/$token"];
        $this->assertArrayHasKey("https://api.sandbox.push.apple.com/3/device/$sandbox", $byUrl);
        $this->assertSame([
            'aps' => [
                'alert' => ['title' => 'Novo andamento recebido', 'body' => 'Novos andamentos em João Pereira x Banco Horizonte'],
                'sound' => 'default',
                'badge' => 2,
                'thread-id' => 'MOVEMENT',
            ],
            'alertId' => $movement->id,
            'tenantId' => $tenant->id,
            'link' => $link,
            'movementMatterId' => $matter->id,
        ], $sent['payload']);
        foreach (['apns-topic' => 'net.orvya.ios', 'apns-push-type' => 'alert', 'apns-priority' => '10', 'apns-collapse-id' => $movement->id] as $name => $value) {
            $this->assertSame($value, $sent['headers'][$name]);
        }

        // JWT ES256: cabeçalho com o Key ID, emissor = equipe, assinatura r‖s que confere com a chave pública.
        [$head, $claims, $signature] = explode('.', substr($sent['headers']['authorization'], strlen('bearer ')));
        $this->assertSame(['alg' => 'ES256', 'kid' => 'KEY1234567'], json_decode(self::b64d($head), true));
        $this->assertSame('X23B5MZ5FB', json_decode(self::b64d($claims), true)['iss']);
        $raw = self::b64d($signature);
        $this->assertSame(64, strlen($raw));
        $public = openssl_pkey_get_details(openssl_pkey_get_private((string) $this->pem))['key'];
        $this->assertSame(1, openssl_verify("$head.$claims", ApnsDerTest::rawToDer($raw), $public, OPENSSL_ALGO_SHA256));
        // O mesmo JWT serve aos envios seguintes do processo.
        $this->assertSame($fake->sent[0]['headers']['authorization'], $fake->sent[1]['headers']['authorization']);

        // Texto longo é cortado; aviso lido não sai.
        $long = Alert::admin()->create(['tenantId' => $tenant->id, 'userId' => $user->id, 'category' => 'TASK', 'title' => 'Tarefa atribuída', 'body' => str_repeat('palavra ', 60), 'link' => '/app/tasks']);
        $fake->sent = [];
        $this->assertSame(2, $this->send($tenant->id, $user->id, [$long->id])['sent']);
        $body = $fake->sent[0]['payload']['aps']['alert']['body'];
        $this->assertSame(180, mb_strlen($body));
        $this->assertStringEndsWith('…', $body);
        $this->assertNull($fake->sent[0]['payload']['movementMatterId']);
        $long->update(['readAt' => Carbon::now()]);
        $this->assertSame(['sent' => 0, 'removed' => 0], $this->send($tenant->id, $user->id, [$long->id]));
    }

    public function test_preferencias_do_celular_e_da_area_de_notificacoes_sao_respeitadas(): void
    {
        $fake = $this->apns();
        ['client' => $owner, 'user' => $user, 'tenant' => $tenant] = $this->createTenantWithOwner();
        $this->register($owner);
        $notify = function (string $title) use ($user, $tenant): Alert {
            app(AlertsService::class)->notify($user->id, ['tenantId' => $tenant->id, 'category' => 'TASK', 'prefKey' => 'tasks', 'title' => $title]);

            return Alert::admin()->where('userId', $user->id)->where('title', $title)->firstOrFail();
        };
        $on = $notify('Com push');
        $this->assertSame(1, $this->send($tenant->id, $user->id, [$on->id], ['prefKey' => 'tasks'])['sent']);

        // Coluna Celular desligada: o aviso continua na área de notificações, sem push.
        $owner->put('/me/preferences', ['notificationPrefs' => ['push' => ['tasks' => false]]])->assertOk();
        $off = $notify('Sem push');
        $this->assertSame(0, $this->send($tenant->id, $user->id, [$off->id], ['prefKey' => 'tasks'])['sent']);
        // Outra preferência segue ligada.
        app(AlertsService::class)->notify($user->id, ['tenantId' => $tenant->id, 'category' => 'OTHER', 'prefKey' => 'comments', 'title' => 'Comentário']);
        $comment = Alert::admin()->where('userId', $user->id)->where('title', 'Comentário')->firstOrFail();
        $this->assertSame(1, $this->send($tenant->id, $user->id, [$comment->id], ['prefKey' => 'comments'])['sent']);

        // Área de notificações desligada (aviso gravado antes da mudança): o push também não sai.
        $owner->put('/me/preferences', ['notificationPrefs' => ['push' => ['tasks' => true], 'inApp' => ['tasks' => false]]])->assertOk();
        $this->assertSame(0, $this->send($tenant->id, $user->id, [$on->id], ['prefKey' => 'tasks'])['sent']);
        $this->assertFalse(UserPreference::admin()->where('userId', $user->id)->value('notificationPrefs')['inApp']['tasks']);
        $this->assertCount(2, $fake->sent);
    }

    public function test_isolamento_entre_escritorios_e_vinculo_reconferido_no_envio(): void
    {
        $fake = $this->apns();
        ['client' => $ownerA, 'user' => $userA, 'tenant' => $tenantA] = $this->createTenantWithOwner();
        ['user' => $userB, 'tenant' => $tenantB] = $this->createTenantWithOwner();
        $this->register($ownerA);
        $alertB = Alert::admin()->create(['tenantId' => $tenantB->id, 'userId' => $userB->id, 'category' => 'OTHER', 'title' => 'Do escritório B']);
        // Job adulterado: o aviso de B não vai ao aparelho de A, nem com o usuário nem com o escritório trocados.
        $this->assertSame(0, $this->send($tenantA->id, $userA->id, [$alertB->id])['sent']);
        $this->assertSame(0, $this->send($tenantB->id, $userA->id, [$alertB->id])['sent']);
        $this->assertSame(0, $this->send($tenantB->id, $userB->id, [$alertB->id])['sent'], 'B não tem aparelho');

        // Vínculo desativado depois de o aviso entrar na fila: nada sai.
        ['client' => $memberClient, 'user' => $member] = $this->addMember($tenantA->id, 'AUTONOMOUS_LAWYER');
        $this->register($memberClient);
        $alert = Alert::admin()->create(['tenantId' => $tenantA->id, 'userId' => $member->id, 'category' => 'OTHER', 'title' => 'Aviso']);
        Membership::admin()->where('tenantId', $tenantA->id)->where('userId', $member->id)->update(['status' => 'INACTIVE']);
        $this->assertSame(0, $this->send($tenantA->id, $member->id, [$alert->id])['sent']);

        // Processo restrito a outra pessoa: o aviso que o abre não vai ao celular de quem perdeu o acesso.
        ['client' => $supClient, 'user' => $sup] = $this->addMember($tenantA->id, 'SUPERVISED_LAWYER');
        $this->register($supClient);
        $matter = Matter::admin()->create(['tenantId' => $tenantA->id, 'type' => 'LAWSUIT', 'title' => 'Restrito '.self::uid(), 'visibility' => 'PRIVATE', 'responsibleId' => $userA->id, 'createdById' => $userA->id]);
        $restricted = Alert::admin()->create(['tenantId' => $tenantA->id, 'userId' => $sup->id, 'category' => 'LAWSUIT', 'title' => 'Processo', 'link' => "/app/matters/{$matter->id}"]);
        $this->assertSame(0, $this->send($tenantA->id, $sup->id, [$restricted->id], ['matterId' => $matter->id])['sent']);
        $this->assertSame([], $fake->sent);
    }

    public function test_documento_e_atendimento_do_aviso_sao_reconferidos_no_envio(): void
    {
        $fake = $this->apns();
        ['user' => $owner, 'tenant' => $tenant] = $this->createTenantWithOwner();
        ['client' => $supClient, 'user' => $sup] = $this->addMember($tenant->id, 'SUPERVISED_LAWYER');
        $this->register($supClient);
        $matter = Matter::admin()->create(['tenantId' => $tenant->id, 'type' => 'LAWSUIT', 'title' => 'Processo '.self::uid(), 'visibility' => 'PUBLIC', 'responsibleId' => $owner->id, 'createdById' => $owner->id]);
        $doc = Document::admin()->create(['tenantId' => $tenant->id, 'kind' => 'LINK', 'description' => 'Procuração', 'url' => 'https://exemplo.com.br/doc', 'matterId' => $matter->id, 'responsibleId' => $sup->id, 'createdById' => $owner->id]);
        $consultation = Consultation::admin()->create(['tenantId' => $tenant->id, 'subject' => 'Inventário', 'matterId' => $matter->id, 'responsibleId' => $sup->id, 'createdById' => $owner->id]);

        // O aviso leva o documento e o atendimento até o job do push.
        $spy = $this->pushSpy();
        app(AlertsService::class)->notify($sup->id, ['tenantId' => $tenant->id, 'category' => 'CUSTOMER_PORTAL', 'prefKey' => 'clientViewed', 'title' => 'Baixou', 'documentId' => $doc->id]);
        app(AlertsService::class)->notify($sup->id, ['tenantId' => $tenant->id, 'category' => 'OTHER', 'prefKey' => 'consultationWaiting', 'title' => 'Aguardando', 'consultationId' => $consultation->id]);
        $this->assertSame([['prefKey' => 'clientViewed', 'activityId' => null, 'documentId' => $doc->id], ['prefKey' => 'consultationWaiting', 'activityId' => null, 'consultationId' => $consultation->id]], array_column($spy->calls, 'scope'));
        $this->app->forgetInstance(PushService::class);

        // O processo fica restrito depois de o aviso entrar na fila: nada sai para quem deixou de vê-lo.
        Matter::admin()->where('id', $matter->id)->update(['visibility' => 'PRIVATE']);
        $docAlert = Alert::admin()->where('userId', $sup->id)->where('title', 'Baixou')->value('id');
        $waitAlert = Alert::admin()->where('userId', $sup->id)->where('title', 'Aguardando')->value('id');
        $this->assertSame(0, $this->send($tenant->id, $sup->id, [$docAlert], ['prefKey' => 'clientViewed', 'documentId' => $doc->id])['sent']);
        $this->assertSame(0, $this->send($tenant->id, $sup->id, [$waitAlert], ['prefKey' => 'consultationWaiting', 'consultationId' => $consultation->id])['sent']);
        $this->assertSame([], $fake->sent);
        Matter::admin()->where('id', $matter->id)->update(['visibility' => 'PUBLIC']);
        $this->assertSame(1, $this->send($tenant->id, $sup->id, [$docAlert], ['prefKey' => 'clientViewed', 'documentId' => $doc->id])['sent']);
    }

    public function test_token_recusado_pelo_apns_sai_e_falha_temporaria_volta_a_fila(): void
    {
        $fake = $this->apns();
        ['client' => $owner, 'user' => $user, 'tenant' => $tenant] = $this->createTenantWithOwner();
        $gone = $this->register($owner);
        $bad = $this->register($this->clientFor($user->id, $tenant->id));
        $ok = $this->register($this->clientFor($user->id, $tenant->id));
        $alert = Alert::admin()->create(['tenantId' => $tenant->id, 'userId' => $user->id, 'category' => 'OTHER', 'title' => 'Aviso']);
        $fake->respond($gone, 410, 'Unregistered');
        $fake->respond($bad, 400, 'BadDeviceToken');
        $this->assertSame(['sent' => 1, 'removed' => 2], $this->send($tenant->id, $user->id, [$alert->id]));
        $this->assertSame([$ok], PushDevice::admin()->where('userId', $user->id)->pluck('token')->all());

        $fake->respond($ok, 503, 'ServiceUnavailable');
        try {
            $this->send($tenant->id, $user->id, [$alert->id]);
            $this->fail('503 deveria voltar à fila');
        } catch (RuntimeException $e) {
            $this->assertStringContainsString('503', $e->getMessage());
        }
        $fake->respond($ok, 429, 'TooManyRequests');
        $this->expectException(RuntimeException::class);
        try {
            $this->send($tenant->id, $user->id, [$alert->id]);
        } finally {
            $this->assertTrue(PushDevice::admin()->where('token', $ok)->exists());
        }
    }

    public function test_sem_chave_o_push_fica_desligado_e_com_chave_so_enfileira_depois_do_commit(): void
    {
        ['client' => $owner, 'user' => $user, 'tenant' => $tenant] = $this->createTenantWithOwner();
        $jobs = new FakeJobs;
        config(['orvya.apns.key_id' => null, 'orvya.apns.key_p8' => null]);
        $push = new PushService($jobs, new FakeApnsClient);
        $push->queue($tenant->id, $user->id, ['a1']);
        $this->assertSame(0, $push->sendJob(['tenantId' => $tenant->id, 'userId' => $user->id, 'alertIds' => ['a1']])['sent']);

        $this->apns();
        $push = new PushService($jobs, new FakeApnsClient);
        $push->queue($tenant->id, $user->id, ['a1']);
        $this->assertSame([], $jobs->enqueued, 'sem aparelho, sem job');
        $this->register($owner);
        Db::adminTx(function () use ($push, $tenant, $user, $jobs) {
            $push->queue($tenant->id, $user->id, ['a1', 'a1', 'a2'], ['prefKey' => 'tasks']);
            $this->assertSame([], $jobs->enqueued);
        });
        $this->assertSame([[PushService::JOB, ['__tenantId' => $tenant->id, 'tenantId' => $tenant->id, 'userId' => $user->id, 'alertIds' => ['a1', 'a2'], 'prefKey' => 'tasks']]], $jobs->enqueued);
        $this->assertContains(PushService::JOB, app(JobsService::class)->handlerNames());
    }

    public function test_os_tres_pontos_de_aviso_enfileiram_o_push(): void
    {
        $spy = $this->pushSpy();
        ['user' => $user, 'tenant' => $tenant] = $this->createTenantWithOwner();

        // 1. AlertsService::notify e notifyInTransaction (este, só depois do commit).
        app(AlertsService::class)->notify($user->id, ['tenantId' => $tenant->id, 'category' => 'TASK', 'prefKey' => 'tasks', 'title' => 'Tarefa', 'activityId' => null]);
        $alert = Alert::admin()->where('userId', $user->id)->where('title', 'Tarefa')->firstOrFail();
        $this->assertSame([['tenantId' => $tenant->id, 'userId' => $user->id, 'alertIds' => [$alert->id], 'scope' => ['prefKey' => 'tasks', 'activityId' => null]]], $spy->calls);
        $spy->calls = [];
        $after = [];
        Db::adminTx(function () use ($user, $tenant, &$after, $spy) {
            app(AlertsService::class)->notifyInTransaction($user->id, ['tenantId' => $tenant->id, 'category' => 'OTHER', 'title' => 'Na transação'], 'admin', $after);
            $this->assertSame([], $spy->calls);
        });
        foreach ($after as $fn) {
            $fn();
        }
        $this->assertSame([Alert::admin()->where('userId', $user->id)->where('title', 'Na transação')->value('id')], $spy->calls[0]['alertIds']);

        // 2. Avisos em lote dos processos.
        $spy->calls = [];
        ['user' => $member] = $this->addMember($tenant->id, 'AUTONOMOUS_LAWYER');
        $matter = Matter::admin()->create(['tenantId' => $tenant->id, 'type' => 'LAWSUIT', 'title' => 'Processo '.self::uid(), 'responsibleId' => $user->id, 'createdById' => $user->id]);
        Ctx::runAsTenant($tenant->id, fn () => app(MattersService::class)->createAlerts([$member->id], ['category' => 'FINANCIAL', 'title' => 'Processo encerrado', 'link' => "/app/matters/{$matter->id}", 'prefKey' => 'financial'], $matter));
        $id = Alert::admin()->where('userId', $member->id)->where('title', 'Processo encerrado')->value('id');
        $this->assertSame([['tenantId' => $tenant->id, 'userId' => $member->id, 'alertIds' => [$id], 'scope' => ['prefKey' => 'financial', 'matterId' => $matter->id]]], $spy->calls);

        // 3. Faturas vencidas (prefKey `financial`), um job por usuário com os avisos dele.
        $spy->calls = [];
        $contact = Contact::admin()->create(['tenantId' => $tenant->id, 'kind' => 'PERSON', 'name' => 'Cliente '.self::uid(), 'isClient' => true, 'createdById' => $user->id]);
        foreach ([1, 2] as $number) {
            Bill::admin()->create(['tenantId' => $tenant->id, 'number' => $number, 'clientId' => $contact->id, 'issueDate' => Carbon::now()->subMonths(2), 'dueDate' => Carbon::now()->subMonth(), 'grossValue' => '100.00', 'netValue' => '100.00', 'taxes' => [], 'status' => 'OPEN']);
        }
        app(BillsService::class)->markOverdue();
        $calls = array_values(array_filter($spy->calls, static fn ($c) => $c['tenantId'] === $tenant->id));
        $this->assertCount(1, $calls);
        $this->assertSame([$user->id, ['prefKey' => 'financial']], [$calls[0]['userId'], $calls[0]['scope']]);
        $ids = Alert::admin()->where('tenantId', $tenant->id)->where('userId', $user->id)->where('title', 'like', 'Fatura nº % vencida')->pluck('id')->all();
        $this->assertEqualsCanonicalizing($ids, $calls[0]['alertIds']);
        $this->assertCount(2, $ids);
    }

    private static function b64d(string $value): string
    {
        return (string) base64_decode(strtr($value, '-_', '+/'));
    }
}

/** Cliente do APNs sem rede: guarda o que seria enviado e responde 200, ou o status combinado para o token. */
class FakeApnsClient extends ApnsClient
{
    /** @var list<array{url: string, headers: array<string, string>, payload: array<string, mixed>}> */
    public array $sent = [];

    /** @var array<string, array{status: int, body: string}> */
    private array $responses = [];

    public function respond(string $token, int $status, string $reason): void
    {
        $this->responses[$token] = ['status' => $status, 'body' => json_encode(['reason' => $reason])];
    }

    protected function request(string $url, array $headers, string $body): array
    {
        $named = [];
        foreach ($headers as $header) {
            [$name, $value] = explode(': ', $header, 2);
            $named[$name] = $value;
        }
        $this->sent[] = ['url' => $url, 'headers' => $named, 'payload' => json_decode($body, true)];

        return $this->responses[substr($url, strrpos($url, '/') + 1)] ?? ['status' => 200, 'body' => ''];
    }
}

class FakeJobs extends JobsService
{
    /** @var list<array{0: string, 1: array<string, mixed>}> */
    public array $enqueued = [];

    public function enqueue(string $name, array $data = [], array $opts = []): array
    {
        $this->enqueued[] = [$name, $data];

        return ['id' => 'fake', 'name' => $name, 'data' => $data];
    }
}

class PushSpy extends PushService
{
    /** @var list<array{tenantId: string, userId: string, alertIds: list<string>, scope: array<string, mixed>}> */
    public array $calls = [];

    public function enabled(): bool
    {
        return true;
    }

    public function queue(string $tenantId, string $userId, array $alertIds, array $scope = []): void
    {
        $this->calls[] = ['tenantId' => $tenantId, 'userId' => $userId, 'alertIds' => $alertIds, 'scope' => $scope];
    }
}
