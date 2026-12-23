<?php

namespace Tests\Feature;

use App\Models\Membership;
use App\Models\User;
use Illuminate\Support\Carbon;
use Tests\TestCase;

/** Conta criada só com a Apple: a senha gravada é aleatória, e a pessoa precisa saber por onde definir a própria. */
class ContaSemSenhaTest extends TestCase
{
    use AcessoFixtures;

    /** @return array{user: User, agent: AcessoAgent} */
    private function contaSoDaApple(): array
    {
        $office = $this->escritorio();
        User::admin()->where('id', $office['user']->id)->update(['appleSub' => 'apple-'.self::uid(), 'appleLinkedAt' => $office['user']->createdAt, 'passwordChangedAt' => null]);

        return ['user' => User::admin()->find($office['user']->id), 'agent' => $office['agent']];
    }

    public function test_perfil_da_conta_so_da_apple_diz_que_nao_ha_senha(): void
    {
        $this->contaSoDaApple()['agent']->get('/auth/me')->assertOk()->assertJsonPath('user.hasPassword', false);
    }

    public function test_convite_da_conta_so_da_apple_avisa_que_ela_entra_pela_apple_e_nao_troca_a_senha(): void
    {
        ['user' => $user] = $this->contaSoDaApple();
        ['token' => $token, 'membership' => $membership] = $this->conviteDe($this->escritorio()['tenant']->id, $user->id);
        $guest = AcessoAgent::guest($this);
        $guest->get("/auth/invite/$token")->assertOk()->assertJson(['requiresApple' => true, 'requiresGoogle' => false]);
        $guest->post('/auth/accept-invite', ['token' => $token, 'name' => 'Intruso', 'password' => 'Outra-Senha-Segura-2026!'])->assertStatus(422);
        $this->assertSame($user->passwordHash, User::admin()->find($user->id)->passwordHash);
        $this->assertSame('INVITED', Membership::admin()->find($membership->id)->status);

        // Depois de "Esqueceu sua senha?", o mesmo convite aceita a senha definida.
        $password = 'Primeira-Senha-2026!';
        AcessoAgent::guest($this)->post('/auth/reset-password', ['token' => $this->tokenDeReset($user->id), 'password' => $password])->assertSuccessful();
        $guest->get("/auth/invite/$token")->assertOk()->assertJson(['requiresApple' => false, 'hasPassword' => true]);
        $guest->post('/auth/accept-invite', ['token' => $token, 'name' => 'Pessoa', 'password' => $password])->assertOk();
    }

    public function test_conta_migrada_que_ligou_a_apple_depois_continua_com_senha(): void
    {
        $office = $this->escritorio();
        $signup = Carbon::now()->subYear();
        User::admin()->where('id', $office['user']->id)->update(['createdAt' => $signup, 'emailVerifiedAt' => $signup, 'appleSub' => 'apple-'.self::uid(), 'appleLinkedAt' => Carbon::now(), 'passwordChangedAt' => null]);
        $office['agent']->get('/auth/me')->assertOk()->assertJsonPath('user.hasPassword', true);
        ['token' => $token] = $this->conviteDe($this->escritorio()['tenant']->id, $office['user']->id);
        AcessoAgent::guest($this)->get("/auth/invite/$token")->assertOk()->assertJson(['requiresApple' => false, 'hasPassword' => true]);
    }
}
