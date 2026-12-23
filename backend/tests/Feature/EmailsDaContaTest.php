<?php

namespace Tests\Feature;

use App\Models\UserPreference;
use App\Modules\Email\Unsubscribe;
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
}
