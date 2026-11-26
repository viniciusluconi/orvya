<?php

namespace Tests\Feature;

use App\Core\Context\Ctx;
use App\Core\Errors\AppError;
use App\Core\Services\StorageService;
use App\Models\User;
use App\Models\UserPreference;
use App\Modules\Me\MeService;
use Illuminate\Http\UploadedFile;
use Tests\TestCase;

class MeTest extends TestCase
{
    use AcessoFixtures;

    private const PNG_BASE64 = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII=';

    protected function setUp(): void
    {
        parent::setUp();
        app(StorageService::class)->ensureBucket();
    }

    public function test_perfil_le_atualiza_e_valida(): void
    {
        ['agent' => $a, 'email' => $email] = $this->escritorio();
        $a->get('/me/profile')->assertOk()->assertJsonPath('email', $email);
        $name = 'Dra. Ana '.self::uid();
        $p = $a->put('/me/profile', ['name' => $name, 'nickname' => 'Aninha']);
        $p->assertOk()->assertJsonPath('nickname', 'Aninha');
        $this->assertSame(['id', 'name', 'nickname', 'email', 'hasPhoto'], array_keys($p->json()));
        $a->get('/auth/me')->assertJsonPath('user.name', $name);
        $a->put('/me/profile', ['name' => ''])->assertStatus(422);
        // O gênero do usuário foi removido: o que a tela antiga ainda envie é descartado, sem recusar o pedido.
        foreach (['FEMALE', null, 'OUTRO'] as $gender) {
            $a->put('/me/profile', ['name' => $name, 'nickname' => 'Ana', 'gender' => $gender])->assertOk()->assertJsonPath('nickname', 'Ana')->assertJsonMissingPath('gender');
        }
        $this->assertArrayNotHasKey('gender', $a->get('/me/profile')->assertOk()->json());
    }

    public function test_foto_upload_download_formato_invalido_e_avatar_de_membro(): void
    {
        ['agent' => $a, 'tenant' => $tenant, 'user' => $user] = $this->escritorio();
        $png = base64_decode(self::PNG_BASE64);
        $a->get('/me/photo')->assertStatus(404);
        $up = $a->upload('/me/photo', 'file', $png, 'foto.png', 'image/png');
        $up->assertOk()->assertJsonPath('hasPhoto', true);
        $get = $a->get('/me/photo');
        $get->assertOk();
        $this->assertStringContainsString('image/png', $get->headers->get('Content-Type'));
        $this->assertSame($png, $get->streamedContent());
        $this->assertEqualsCanonicalizing(['private', 'max-age=60'], array_map('trim', explode(',', (string) $get->headers->get('Cache-Control'))));
        $this->assertSame('nosniff', $get->headers->get('X-Content-Type-Options'));
        $a->upload('/me/photo', 'file', 'texto', 'foto.txt', 'text/plain')->assertStatus(422)->assertJsonPath('error.details.fieldErrors.0.path', 'file');

        $m = $this->membro($tenant->id, 'COLLABORATOR');
        $m['agent']->get("/users/{$user->id}/photo")->assertOk();
        $other = $this->escritorio();
        $other['agent']->get("/users/{$user->id}/photo")->assertStatus(404);
        $a->del('/me/photo')->assertStatus(204);
        $a->get('/me/photo')->assertStatus(404);
    }

    public function test_foto_por_put_e_trocada_e_arquivo_grande_recusado(): void
    {
        ['agent' => $a, 'user' => $user] = $this->escritorio();
        $tmp = tempnam(sys_get_temp_dir(), 'put');
        file_put_contents($tmp, base64_decode(self::PNG_BASE64));
        $file = new UploadedFile($tmp, 'foto.png', 'image/png', null, true);
        $put = $this->call('PUT', '/api/v1/me/photo', [], $a->cookies, ['file' => $file], ['HTTP_ACCEPT' => 'application/json', 'HTTP_X_CSRF_TOKEN' => $a->csrf, 'CONTENT_TYPE' => 'multipart/form-data; boundary=x']);
        $put->assertOk()->assertJsonPath('hasPhoto', true);
        $firstKey = User::admin()->find($user->id)->photoKey;
        $this->assertStringStartsWith("platform/avatars/{$user->id}/", $firstKey);
        // Trocar a foto remove o objeto anterior.
        $a->upload('/me/photo', 'file', base64_decode(self::PNG_BASE64), 'outra.png', 'image/png')->assertOk();
        $this->assertNull(app(StorageService::class)->size($firstKey));
        $a->upload('/me/photo', 'file', str_repeat('x', 5 * 1024 * 1024 + 1), 'grande.png', 'image/png')->assertStatus(413);
        $a->post('/me/photo', ['x' => 1])->assertStatus(422)->assertJsonPath('error.details.fieldErrors.0.message', 'Selecione uma imagem.');
    }

    public function test_preferencias_fuso_matriz_de_notificacoes_e_widgets(): void
    {
        ['agent' => $a] = $this->escritorio();
        $a->get('/me/preferences')->assertJsonPath('timezone', 'America/Sao_Paulo');
        $p = $a->put('/me/preferences', ['timezone' => 'America/Manaus', 'notificationPrefs' => ['email' => ['publications' => false], 'publications' => 'ALERTS_ONLY'], 'widgetsConfig' => ['showNumbersWidget' => false]]);
        $p->assertOk()->assertJsonPath('timezone', 'America/Manaus');
        $this->assertFalse($p->json('notificationPrefs.email.publications'));
        $this->assertTrue($p->json('notificationPrefs.email.tasks'));
        $this->assertSame('ALERTS_ONLY', $p->json('notificationPrefs.publications'));
        $this->assertFalse($p->json('widgetsConfig.showNumbersWidget'));
        $this->assertTrue($p->json('widgetsConfig.showActivitiesWidget'));
        $a->put('/me/preferences', ['timezone' => 'Marte/Olympus'])->assertStatus(422)->assertJsonPath('error.details.fieldErrors.0.message', 'Fuso horário inválido');
        $a->put('/me/preferences', ['timezone' => 'america/sao_paulo'])->assertOk();
        $a->put('/me/preferences', ['widgetsConfig' => ['x' => 'nao-booleano']])->assertStatus(422);
    }

    public function test_impersonacao_nao_entrega_a_url_do_calendario_nem_gira_o_token(): void
    {
        ['tenant' => $tenant, 'user' => $user] = $this->escritorio();
        $token = UserPreference::admin()->find($user->id)->icalToken;
        $service = app(MeService::class);
        foreach (['icalUrlGet', 'rotateIcal'] as $method) {
            try {
                Ctx::runAsTenant($tenant->id, static fn () => $service->{$method}(), ['userId' => $user->id, 'impersonatedBy' => 'suporte']);
                $this->fail("$method não deveria responder em impersonação.");
            } catch (AppError $e) {
                $this->assertSame(404, $e->status);
            }
        }
        $this->assertSame($token, UserPreference::admin()->find($user->id)->icalToken);
    }

    public function test_url_ical_com_rotacao(): void
    {
        ['agent' => $a, 'user' => $user] = $this->escritorio();
        $i = $a->get('/me/ical-url');
        $i->assertOk();
        $this->assertMatchesRegularExpression('/\/api\/v1\/ical\/.+\.ics$/', $i->json('url'));
        $this->assertStringStartsWith('webcal:', $i->json('webcalUrl'));
        $r = $a->post('/me/ical-url/rotate');
        $this->assertNotSame($i->json('url'), $r->json('url'));
        $this->assertSame($r->json('url'), $a->get('/me/ical-url')->json('url'));
        $this->assertMatchesRegularExpression('/^[\w-]{43}$/', UserPreference::admin()->find($user->id)->icalToken);
    }

    public function test_preferencias_sao_criadas_uma_unica_vez_quando_ausentes(): void
    {
        ['agent' => $a, 'user' => $user] = $this->escritorio();
        UserPreference::admin()->where('userId', $user->id)->delete();
        $first = $a->get('/me/preferences')->assertOk();
        $second = $a->get('/me/preferences')->assertOk();
        $this->assertSame($first->json('icalToken'), $second->json('icalToken'));
        $this->assertSame(1, UserPreference::admin()->where('userId', $user->id)->count());
        $this->assertArrayNotHasKey('helpTipsSeen', $first->json());
        $this->assertArrayNotHasKey('onboardingState', $first->json());
    }
}
