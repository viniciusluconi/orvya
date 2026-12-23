<?php

namespace Tests\Feature;

use App\Core\Support\Crypto;
use App\Models\Session;
use DateTimeInterface;
use Illuminate\Support\Carbon;
use PHPUnit\Framework\Attributes\DataProvider;
use Tests\TestCase;

/** "Manter conectado neste aparelho" vale 30 dias, com ou sem uso; sem a caixa, a sessão termina depois de 12 h sem uso. */
class SessaoLembradaTest extends TestCase
{
    use AcessoFixtures;

    protected function setUp(): void
    {
        parent::setUp();
        $this->freezeTime();
    }

    /** @param array<string, string> $headers */
    private function entrar(string $email, bool $remember, array $headers = []): AcessoAgent
    {
        $agent = AcessoAgent::guest($this);
        $agent->post('/auth/login', ['email' => $email, 'password' => self::PASSWORD, 'remember' => $remember], $headers)->assertOk();

        return $agent;
    }

    private static function sessao(AcessoAgent $agent): Session
    {
        return Session::admin()->findOrFail(Crypto::sha256($agent->cookies['orvya_sid']));
    }

    /** O banco guarda milissegundos. */
    private function assertInstante(DateTimeInterface $expected, DateTimeInterface $actual): void
    {
        $this->assertSame($expected->format('Y-m-d H:i:s.v'), $actual->format('Y-m-d H:i:s.v'));
    }

    /** @return array<string, array{array<string, string>}> */
    public static function aparelhos(): array
    {
        return [
            'navegador' => [['User-Agent' => 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) Chrome/143.0.0.0 Safari/537.36']],
            'app do iPhone' => [['User-Agent' => 'Orvya/1.0.14 (iPhone; iOS 18.2)']],
        ];
    }

    /** @param array<string, string> $headers */
    #[DataProvider('aparelhos')]
    public function test_sessao_lembrada_passa_dias_sem_uso_e_termina_em_30_dias(array $headers): void
    {
        ['email' => $email] = $this->escritorio();
        $agent = $this->entrar($email, true, $headers);
        $limit = Carbon::now()->addDays(30);
        $this->assertInstante($limit, self::sessao($agent)->expiresAt);

        $this->travel(4)->days();
        $agent->get('/auth/me', $headers)->assertOk();
        $this->assertInstante($limit, self::sessao($agent)->expiresAt);
        $this->assertInstante(Carbon::now(), self::sessao($agent)->lastSeenAt);

        $this->travelTo($limit->copy()->subMinute());
        $agent->get('/auth/me', $headers)->assertOk();
        $this->travelTo($limit->copy()->addSecond());
        $agent->get('/auth/me', $headers)->assertStatus(401);
    }

    public function test_sessao_lembrada_aberta_antes_da_mudanca_ganha_o_prazo_no_primeiro_uso(): void
    {
        ['email' => $email] = $this->escritorio();
        $agent = $this->entrar($email, true);
        $limit = Carbon::now()->addDays(30);
        Session::admin()->where('id', self::sessao($agent)->id)->update(['expiresAt' => Carbon::now()->addHours(12)]);

        // Mesmo dentro dos 5 minutos em que o último uso não é regravado: a pessoa pode fechar o navegador agora.
        $this->travel(1)->minutes();
        $agent->get('/auth/me')->assertOk();
        $this->assertInstante($limit, self::sessao($agent)->expiresAt);
        $this->travel(2)->days();
        $agent->get('/auth/me')->assertOk();
    }

    public function test_sem_a_caixa_a_sessao_termina_depois_de_12_horas_sem_uso(): void
    {
        ['email' => $email] = $this->escritorio();
        $agent = $this->entrar($email, false);
        $this->travel(11)->hours();
        $agent->get('/auth/me')->assertOk();
        $this->assertInstante(Carbon::now()->addHours(12), self::sessao($agent)->expiresAt);
        $this->travel(12 * 60 + 1)->minutes();
        $agent->get('/auth/me')->assertStatus(401);
    }

    public function test_acesso_de_atendimento_continua_com_o_proprio_prazo(): void
    {
        ['tenant' => $tenant] = $this->escritorio();
        $agent = $this->entrar($this->superAdmin()['email'], true);
        $agent->post("/superadmin/tenants/{$tenant->id}/impersonate", ['mode' => 'READ_ONLY', 'reason' => 'Conferência de dados do teste', 'minutes' => 30])->assertOk();
        $end = Carbon::now()->addMinutes(30);
        $this->travel(10)->minutes();
        $agent->get('/auth/me')->assertOk();
        $this->assertInstante($end, self::sessao($agent)->expiresAt);
        $this->travel(21)->minutes();
        $agent->get('/auth/me')->assertStatus(401);
    }
}
