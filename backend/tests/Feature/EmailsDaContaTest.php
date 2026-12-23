<?php

namespace Tests\Feature;

use App\Models\User;
use App\Models\UserPreference;
use App\Modules\Email\Unsubscribe;
use App\Modules\Subscription\TrialMessagesService;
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
}
