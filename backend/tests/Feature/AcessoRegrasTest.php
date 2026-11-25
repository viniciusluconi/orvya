<?php

namespace Tests\Feature;

use App\Core\Shared\Notices;
use App\Core\Shared\Password;
use App\Core\Shared\Schemas\Auth;
use App\Core\Shared\Uploads;
use Tests\TestCase;

/** Regras de packages/shared usadas no acesso: política de senha, gênero (removido) nos cadastros, avisos e limites de envio. */
class AcessoRegrasTest extends TestCase
{
    private const IDENTIDADE = ['officeName' => 'Escritório', 'name' => 'Pessoa', 'email' => 'pessoa@example.com', 'password' => 'Senha-Segura-2026!', 'token' => 'convite-de-teste', 'attribution' => ['sources' => ['GOOGLE']]];

    private const AVISO = ['text' => '  Manutenção programada ', 'fontSize' => 14, 'textColor' => '#ffffff', 'backgroundColor' => '#2563EB', 'icon' => 'info-circle', 'expiresAt' => '2026-12-01T03:00:00.000Z', 'dismissible' => true, 'hasButton' => false, 'enabled' => true];

    public function test_politica_de_senha(): void
    {
        $this->assertSame('A senha deve ter pelo menos 6 caracteres.', Password::passwordProblem('curta'));
        $this->assertNull(Password::passwordProblem('123456'));
        $this->assertNull(Password::passwordProblem('joaosilva', 'joaosilva@x.com'));
        $this->assertNull(Password::passwordProblem('aaaaaa'));
    }

    public function test_convite_nao_pede_genero_e_descarta_o_da_tela_antiga(): void
    {
        $schema = Auth::acceptInvite();
        $this->assertTrue($schema->safeParse(self::IDENTIDADE)['success']);
        // O gênero do usuário foi removido: o valor que a tela antiga ainda envie, válido ou não, sai do dado validado.
        foreach (['MALE', 'FEMALE', '', null, ['MALE', 'FEMALE'], 'UNKNOWN'] as $gender) {
            $result = $schema->safeParse(self::IDENTIDADE + ['gender' => $gender]);
            $this->assertTrue($result['success']);
            $this->assertArrayNotHasKey('gender', $result['data']);
        }
    }

    public function test_convite_por_google_nao_pede_genero_sem_alterar_o_login_normal(): void
    {
        $schema = Auth::googleStart();
        $this->assertTrue($schema->safeParse(['purpose' => 'LOGIN'])['success']);
        $this->assertTrue($schema->safeParse(['purpose' => 'INVITE', 'invite' => 'token'])['success']);
        $legacy = $schema->safeParse(['purpose' => 'INVITE', 'invite' => 'token', 'gender' => 'UNKNOWN']);
        $this->assertTrue($legacy['success']);
        $this->assertSame(['purpose' => 'INVITE', 'invite' => 'token'], $legacy['data']);
    }

    public function test_cadastro_permite_complementos_ausentes(): void
    {
        foreach ([Auth::signup(), Auth::googleSignup()] as $schema) {
            $this->assertTrue($schema->safeParse(['name' => 'Pessoa', 'email' => 'pessoa@example.com', 'password' => 'Senha-Segura-2026!'])['success']);
            $legacy = $schema->safeParse(self::IDENTIDADE + ['gender' => 'UNKNOWN']);
            $this->assertTrue($legacy['success']);
            $this->assertArrayNotHasKey('gender', $legacy['data']);
        }
    }

    /** @return array<string, string> Primeira mensagem de cada campo recusado. */
    private static function errosDoAviso(array $alteracoes): array
    {
        $resultado = Notices::noticeInputSchema()->safeParse($alteracoes + self::AVISO);
        $erros = [];
        foreach ($resultado['success'] ? [] : $resultado['error']->issues as $issue) {
            $erros[implode('.', $issue['path'])] ??= $issue['message'];
        }

        return $erros;
    }

    public function test_aviso_normaliza_o_texto_e_preenche_os_padroes(): void
    {
        $resultado = Notices::noticeInputSchema()->safeParse(self::AVISO);
        $this->assertTrue($resultado['success']);
        $this->assertSame('Manutenção programada', $resultado['data']['text']);
        $this->assertSame(['', ''], [$resultado['data']['buttonText'], $resultado['data']['buttonUrl']]);
    }

    public function test_aviso_recusa_cor_prazo_e_botao_invalidos(): void
    {
        $this->assertSame([], self::errosDoAviso([]));
        $this->assertSame('Informe o texto do aviso.', self::errosDoAviso(['text' => '   '])['text']);
        $this->assertSame('Informe uma cor hexadecimal válida.', self::errosDoAviso(['textColor' => 'branco'])['textColor']);
        $this->assertSame('Informe uma data e hora válidas.', self::errosDoAviso(['expiresAt' => 'amanhã'])['expiresAt']);
        $this->assertArrayHasKey('fontSize', self::errosDoAviso(['fontSize' => 19]));
        $this->assertSame([], self::errosDoAviso(['icon' => null]));

        $semBotao = self::errosDoAviso(['hasButton' => true]);
        $this->assertSame('Informe o texto do botão.', $semBotao['buttonText']);
        $this->assertSame('Informe uma URL com http:// ou https://.', $semBotao['buttonUrl']);
        $this->assertSame('Informe uma URL com http:// ou https://.', self::errosDoAviso(['hasButton' => true, 'buttonText' => 'Abrir', 'buttonUrl' => 'javascript:alert(1)'])['buttonUrl']);
        $this->assertSame([], self::errosDoAviso(['hasButton' => true, 'buttonText' => 'Abrir', 'buttonUrl' => 'https://orvya.com.br/novidades']));
    }

    public function test_limites_de_envio_deixam_folga_para_o_multipart(): void
    {
        $this->assertGreaterThanOrEqual(Uploads::UPLOAD_MAX_FILE_BYTES, Uploads::UPLOAD_MAX_TOTAL_BYTES);
        $this->assertGreaterThanOrEqual(1024 * 1024, Uploads::UPLOAD_PROXY_MAX_BYTES - Uploads::UPLOAD_MAX_TOTAL_BYTES);
    }
}
