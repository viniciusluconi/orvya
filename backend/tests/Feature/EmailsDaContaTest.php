<?php

namespace Tests\Feature;

use App\Core\Services\SettingsService;
use App\Models\User;
use App\Models\UserPreference;
use App\Modules\Email\ReachSync;
use App\Modules\Email\Unsubscribe;
use App\Modules\Subscription\TrialMessagesService;
use Closure;
use Illuminate\Http\Client\Request as ClientRequest;
use Illuminate\Support\Facades\Http;
use PHPUnit\Framework\Attributes\DataProvider;
use Tests\TestCase;

/** O que os e-mails da conta dizem é o que acontece: descadastro, novidades, teste grátis e exclusão. */
class EmailsDaContaTest extends TestCase
{
    use AcessoFixtures;

    /** @return array<string, array{string}> */
    public static function avisosDaAgenda(): array
    {
        return ['eventos' => ['events'], 'audiências' => ['hearings'], 'prazos' => ['deadlines']];
    }

    #[DataProvider('avisosDaAgenda')]
    public function test_descadastro_da_agenda_diz_os_tres_avisos_que_desliga(string $key): void
    {
        ['user' => $user] = $this->escritorio();
        $url = '/api/v1/email/unsubscribe?t='.rawurlencode(Unsubscribe::token($user->id, $key));
        $this->get($url)->assertOk()->assertSee('eventos, audiências e prazos');
        $this->post($url)->assertOk()->assertSee('eventos, audiências e prazos');
        $email = UserPreference::admin()->where('userId', $user->id)->first()->notificationPrefs['email'];
        $this->assertSame([false, false, false], [$email['events'], $email['hearings'], $email['deadlines']]);
    }

    public function test_emails_do_teste_gratis_citam_os_menus_de_hoje_e_o_endereco_que_recebe_resposta(): void
    {
        ['user' => $user, 'tenant' => $tenant] = $this->escritorio();
        app(TrialMessagesService::class)->welcome($tenant->id);
        $welcome = (string) $this->ultimoEmail($user->email, 'trial-welcome')->payload['html'];
        $this->assertStringContainsString('no Início, informe', $welcome);
        $this->assertStringContainsString('Configurações › Acesso', $welcome);
        $this->assertStringNotContainsString('rea de trabalho', $welcome);

        $tenant->update(['status' => 'TRIAL', 'createdAt' => now()->subHours(30)]);
        User::admin()->where('id', $user->id)->update(['welcomeOabPending' => true]);
        app(TrialMessagesService::class)->oabReminder();
        $reminder = (string) $this->ultimoEmail($user->email, 'trial-oab')->payload['html'];
        $this->assertStringContainsString('Escreva para suporte@orvya.net', $reminder);
        $this->assertStringNotContainsString('Responda', $reminder);
    }

    public function test_pedido_de_exclusao_nao_manda_responder_a_um_endereco_que_nao_le(): void
    {
        ['user' => $user, 'agent' => $agent] = $this->escritorio();
        $agent->post('/me/account-deletion', ['password' => self::PASSWORD])->assertOk()->assertJson(['status' => 'REQUESTED']);
        $html = (string) $this->ultimoEmail($user->email, 'account.deletion.requested')->payload['html'];
        $this->assertStringContainsString('Se não fez este pedido, escreva para suporte@orvya.net', $html);
        $this->assertStringNotContainsString('responda', $html);
    }

    public function test_unico_administrador_e_mandado_ao_menu_que_existe(): void
    {
        ['tenant' => $tenant] = $this->escritorio();
        ['agent' => $admin, 'user' => $user] = $this->membro($tenant->id, 'COORDINATOR', ['isAdmin' => true]);
        User::admin()->where('id', $tenant->ownerUserId)->update(['isActive' => false]);
        $reasons = collect($admin->get('/me/account-deletion')->assertOk()->json('reasons'));
        $this->assertStringContainsString('em Configurações › Acesso antes', $reasons->firstWhere('code', 'LAST_ADMIN')['message']);
    }

    /**
     * Todos os usuários já são contatos do Reach, com a situação guardada em `$status` (padrão: inscrito). `$fails` diz
     * quais pedidos o Reach recusa.
     *
     * @param  array<string, string>  $status
     */
    private function simularReach(array &$status, ?Closure $fails = null): void
    {
        app(SettingsService::class)->set(ReachSync::KEY, ['tokenEnc' => app(SettingsService::class)->enc('token'), 'profileUuid' => 'perfil', 'enabled' => true]);
        Http::fake(function (ClientRequest $request) use (&$status, $fails) {
            parse_str((string) parse_url($request->url(), PHP_URL_QUERY), $query);
            if ($fails && $fails($request)) {
                return Http::response(['message' => 'indisponível'], 503);
            }
            if ($request->method() === 'PATCH') {
                $status[rawurldecode(basename((string) parse_url($request->url(), PHP_URL_PATH)))] = $request['subscription_status'];

                return Http::response([]);
            }
            if ($request->method() !== 'GET' || isset($query['tag_uuid'])) {
                return Http::response([]);
            }
            $page = User::admin()->orderBy('id')->forPage((int) $query['page'], 100)->pluck('email')->map(static fn ($e) => mb_strtolower(trim($e)));

            return Http::response(['data' => $page->map(static fn ($e) => ['uuid' => $e, 'email' => $e, 'subscription_status' => $status[$e] ?? 'subscribed'])->all()]);
        });
    }

    public function test_religar_novidades_e_dicas_volta_a_inscrever_no_reach(): void
    {
        ['user' => $user, 'agent' => $agent] = $this->escritorio();
        $status = [];
        $this->simularReach($status);
        $news = static fn (): ?bool => UserPreference::admin()->where('userId', $user->id)->first()->notificationPrefs['email']['news'] ?? null;
        $sync = static fn () => app(ReachSync::class)->run();

        try {
            // Desligou no Orvya: descadastra no Reach. Religou: volta a receber, em vez de a preferência cair sozinha.
            $agent->put('/me/preferences', ['notificationPrefs' => ['email' => ['news' => false]]])->assertSuccessful();
            $sync();
            $this->assertSame('unsubscribed', $status[$user->email]);
            $agent->put('/me/preferences', ['notificationPrefs' => ['email' => ['news' => true]]])->assertSuccessful();
            $sync();
            $this->assertSame([true, 'subscribed'], [$news(), $status[$user->email]]);

            // Saiu pelo link do e-mail: a preferência cai no Orvya e fica assim nas rodadas seguintes.
            $status[$user->email] = 'unsubscribed';
            $sync();
            $sync();
            $this->assertSame([false, 'unsubscribed'], [$news(), $status[$user->email]]);

            // E religar em Meu perfil também vale para quem saiu pelo link.
            $agent->put('/me/preferences', ['notificationPrefs' => ['email' => ['news' => true]]])->assertSuccessful();
            $sync();
            $this->assertSame([true, 'subscribed'], [$news(), $status[$user->email]]);

            // Endereço que voltou ou reclamou não é reinscrito.
            $status[$user->email] = 'complained';
            $sync();
            $this->assertSame('complained', $status[$user->email]);
        } finally {
            app(SettingsService::class)->remove(ReachSync::KEY);
        }
    }

    /** @return array<string, array{string}> */
    public static function falhasDaSincronizacao(): array
    {
        return ['nas etiquetas' => ['tags'], 'na inscrição de outra pessoa' => ['contacts']];
    }

    /** A rodada que para no meio não pode deixar na lista de desligados quem ela já reinscreveu. */
    #[DataProvider('falhasDaSincronizacao')]
    public function test_quem_sai_pelo_link_depois_de_uma_sincronizacao_que_falhou_continua_fora(string $step): void
    {
        $people = [$this->escritorio(), $this->escritorio()];
        $status = [];
        $failing = false;
        $patched = 0;
        $this->simularReach($status, static function (ClientRequest $request) use (&$failing, &$patched, $step): bool {
            return $failing && ($step === 'tags' ? $request->method() === 'POST' : $request->method() === 'PATCH' && ++$patched > 1);
        });
        $news = static fn (string $userId): ?bool => UserPreference::admin()->where('userId', $userId)->first()->notificationPrefs['email']['news'] ?? null;
        $prefer = static function (bool $on) use ($people): void {
            foreach ($people as $p) {
                $p['agent']->put('/me/preferences', ['notificationPrefs' => ['email' => ['news' => $on]]])->assertSuccessful();
            }
        };

        try {
            $prefer(false);
            app(ReachSync::class)->run();
            $prefer(true);
            $failing = true;
            $this->assertStringContainsString('indisponível', app(ReachSync::class)->run()['error'] ?? '');
            $failing = false;

            $back = array_values(array_filter($people, static fn ($p) => $status[$p['user']->email] === 'subscribed'));
            $this->assertCount($step === 'tags' ? 2 : 1, $back);
            $left = $back[0]['user'];
            $status[$left->email] = 'unsubscribed'; // saiu pelo link do e-mail
            app(ReachSync::class)->run();
            $this->assertSame([false, 'unsubscribed'], [$news($left->id), $status[$left->email]]);

            // Quem religou e ficou sem ser atendido na rodada que parou volta a ser inscrito na seguinte.
            $other = $people[$people[0]['user']->id === $left->id ? 1 : 0]['user'];
            $this->assertSame([true, 'subscribed'], [$news($other->id), $status[$other->email]]);
        } finally {
            app(SettingsService::class)->remove(ReachSync::KEY);
        }
    }

    /** Desligou numa rodada que parou no meio e religou depois: a lista de desligados também guarda quem saiu nela. */
    public function test_religar_depois_de_uma_sincronizacao_que_falhou_volta_a_inscrever(): void
    {
        ['user' => $user, 'agent' => $agent] = $this->escritorio();
        $status = [];
        $failing = true;
        $this->simularReach($status, static function (ClientRequest $request) use (&$failing): bool {
            return $failing && $request->method() === 'POST';
        });
        try {
            $agent->put('/me/preferences', ['notificationPrefs' => ['email' => ['news' => false]]])->assertSuccessful();
            $this->assertArrayHasKey('error', app(ReachSync::class)->run());
            $this->assertSame('unsubscribed', $status[$user->email]);
            $failing = false;
            $agent->put('/me/preferences', ['notificationPrefs' => ['email' => ['news' => true]]])->assertSuccessful();
            app(ReachSync::class)->run();
            $this->assertSame('subscribed', $status[$user->email]);
            $this->assertTrue(UserPreference::admin()->where('userId', $user->id)->first()->notificationPrefs['email']['news']);
        } finally {
            app(SettingsService::class)->remove(ReachSync::KEY);
        }
    }

    public function test_quem_nao_tem_preferencias_gravadas_e_sai_pelo_reach_continua_fora(): void
    {
        ['user' => $user] = $this->escritorio();
        UserPreference::admin()->where('userId', $user->id)->delete();
        $status = [$user->email => 'unsubscribed'];
        $this->simularReach($status);
        try {
            app(ReachSync::class)->run();
            app(ReachSync::class)->run();
            $this->assertSame('unsubscribed', $status[$user->email]);
            $this->assertFalse(UserPreference::admin()->where('userId', $user->id)->first()?->notificationPrefs['email']['news'] ?? null);
        } finally {
            app(SettingsService::class)->remove(ReachSync::KEY);
        }
    }
}
