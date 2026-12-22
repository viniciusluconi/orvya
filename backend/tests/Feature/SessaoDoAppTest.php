<?php

namespace Tests\Feature;

use App\Core\Support\Crypto;
use App\Models\Session;
use DateTimeInterface;
use Illuminate\Support\Carbon;
use PHPUnit\Framework\Attributes\DataProvider;
use Tests\TestCase;

/**
 * Quanto a sessão dura sem uso: 12 h no web e no app antigo; no app novo do iPhone, que envia `X-Orvya-App`, a sessão
 * lembrada vale até o limite absoluto de 30 dias.
 */
class SessaoDoAppTest extends TestCase
{
    use AcessoFixtures;

    private const APP = ['X-Orvya-App' => 'ios/2.0.0'];

    protected function setUp(): void
    {
        parent::setUp();
        $this->freezeTime();
    }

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

    public static function regraDas12Horas(): array
    {
        $web = ['User-Agent' => 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.2 Safari/605.1.15'];

        return [
            'web sem lembrar' => [false, $web],
            'web lembrado' => [true, $web],
            'app antigo lembrado, sem o cabeçalho' => [true, ['User-Agent' => 'Orvya/1.0.14 (iPhone; iOS 18.2)']],
            'app novo sem lembrar' => [false, self::APP],
            'cabeçalho vazio' => [true, ['X-Orvya-App' => '']],
            'cabeçalho sem versão' => [true, ['X-Orvya-App' => 'ios/']],
            'cabeçalho com versão que não é número' => [true, ['X-Orvya-App' => 'ios/nova']],
            'cabeçalho com texto depois da versão' => [true, ['X-Orvya-App' => 'ios/2.0.0; web']],
            'cabeçalho de outra plataforma' => [true, ['X-Orvya-App' => 'web/2.0.0']],
        ];
    }

    #[DataProvider('regraDas12Horas')]
    public function test_a_sessao_termina_depois_de_12_horas_sem_uso(bool $remember, array $headers): void
    {
        ['email' => $email] = $this->escritorio();
        $agent = $this->entrar($email, $remember, $headers);
        $session = self::sessao($agent);
        $this->assertInstante(Carbon::now()->addHours(12), $session->expiresAt);
        $this->assertInstante(Carbon::now()->addHours($remember ? 30 * 24 : 24), $session->absoluteExpiresAt);

        // O uso renova por mais 12 h.
        $this->travel(11)->hours();
        $agent->get('/auth/me', $headers)->assertOk();
        $this->assertInstante(Carbon::now()->addHours(12), self::sessao($agent)->expiresAt);

        $this->travel(12 * 60 + 1)->minutes();
        $agent->get('/auth/me', $headers)->assertStatus(401)->assertJsonPath('error.code', 'UNAUTHENTICATED');
    }

    public function test_no_app_novo_a_sessao_lembrada_passa_dias_sem_uso_e_termina_no_limite_absoluto(): void
    {
        ['email' => $email] = $this->escritorio();
        $app = $this->entrar($email, true, self::APP);
        $limit = Carbon::now()->addDays(30);
        $this->assertInstante($limit, self::sessao($app)->expiresAt);
        $this->assertInstante($limit, self::sessao($app)->absoluteExpiresAt);

        // Dentro dos 5 minutos nada é gravado de novo; depois, só o último uso muda.
        $seenAt = self::sessao($app)->lastSeenAt;
        $this->travel(4)->minutes();
        $app->get('/auth/me', self::APP)->assertOk();
        $this->assertInstante($seenAt, self::sessao($app)->lastSeenAt);
        $this->travel(20)->days();
        $app->get('/auth/me', self::APP)->assertOk();
        $this->assertInstante(Carbon::now(), self::sessao($app)->lastSeenAt);
        $this->assertInstante($limit, self::sessao($app)->expiresAt);

        $this->travelTo($limit->copy()->subMinute());
        $app->get('/auth/me', self::APP)->assertOk();
        $this->travelTo($limit->copy()->addSecond());
        $app->get('/auth/me', self::APP)->assertStatus(401);
    }

    public function test_sessao_aberta_sem_o_cabecalho_ganha_a_janela_do_app_no_primeiro_uso_por_ele(): void
    {
        ['email' => $email] = $this->escritorio();
        [$remembered, $common] = [$this->entrar($email, true), $this->entrar($email, false)];
        $limit = Carbon::now()->addDays(30);

        // Ainda dentro dos 5 minutos sem renovação: se a pessoa fechar o app agora, a sessão precisa durar até amanhã.
        $this->travel(1)->minutes();
        $remembered->get('/auth/me', self::APP)->assertOk();
        $common->get('/auth/me', self::APP)->assertOk();
        $this->assertInstante($limit, self::sessao($remembered)->expiresAt);

        $this->travel(13)->hours();
        $remembered->get('/auth/me', self::APP)->assertOk();
        $common->get('/auth/me', self::APP)->assertStatus(401);
    }

    public function test_sessao_vencida_por_falta_de_uso_nao_volta_com_o_cabecalho(): void
    {
        ['email' => $email] = $this->escritorio();
        $agent = $this->entrar($email, true);
        $session = self::sessao($agent);

        $this->travel(12 * 60 + 1)->minutes();
        $agent->get('/auth/me', self::APP)->assertStatus(401);
        $this->assertInstante($session->expiresAt, $session->fresh()->expiresAt);
    }

    public function test_requisicao_do_app_sem_o_cabecalho_nao_encurta_a_sessao(): void
    {
        ['email' => $email] = $this->escritorio();
        $app = $this->entrar($email, true, self::APP);
        $limit = Carbon::now()->addDays(30);

        // O serviço de tempo real confere a sessão sem repassar o cabeçalho.
        $this->travel(2)->days();
        $app->get('/auth/me')->assertOk();
        $this->assertInstante($limit, self::sessao($app)->expiresAt);

        $this->travel(13)->hours();
        $app->get('/auth/me', self::APP)->assertOk();
    }

    public function test_impersonacao_continua_com_o_proprio_prazo(): void
    {
        ['tenant' => $tenant] = $this->escritorio();
        $agent = $this->entrar($this->superAdmin()['email'], true, self::APP);
        $agent->post("/superadmin/tenants/{$tenant->id}/impersonate", ['mode' => 'READ_ONLY', 'reason' => 'Conferência de dados do teste', 'minutes' => 30], self::APP)->assertOk();
        $end = Carbon::now()->addMinutes(30);
        $this->assertInstante($end, self::sessao($agent)->expiresAt);

        $this->travel(10)->minutes();
        $agent->get('/auth/me', self::APP)->assertOk()->assertJsonPath('impersonation.mode', 'READ_ONLY');
        $this->assertInstante($end, self::sessao($agent)->expiresAt);

        $this->travel(21)->minutes();
        $agent->get('/auth/me', self::APP)->assertStatus(401);
    }
}
