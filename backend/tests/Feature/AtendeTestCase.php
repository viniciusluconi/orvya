<?php

namespace Tests\Feature;

use App\Core\Services\RateLimitService;
use App\Models\OutboundMessage;
use App\Modules\SupportMcp\AtendeIdentity;
use App\Modules\SupportMcp\AtendePreviews;
use App\Modules\SupportMcp\AtendeToolsController;
use Illuminate\Support\Str;
use Illuminate\Testing\TestResponse;
use stdClass;
use Tests\TestCase;

/** Base dos testes das ferramentas do atende.orvya.net: as chamadas como o servidor do Libredesk as faz. */
abstract class AtendeTestCase extends TestCase
{
    protected const TOKEN = 'token-do-atende';

    protected function setUp(): void
    {
        parent::setUp();
        config(['orvya.atende_tools_token_hash' => hash('sha256', self::TOKEN)]);
        // O limite soma todas as conversas: sem zerar, os testes seguidos o estourariam.
        app(RateLimitService::class)->reset(AtendeToolsController::LIMIT);
    }

    /**
     * @param  array<string, mixed>  $arguments
     * @param  array<string, string>  $headers
     */
    protected function tool(string $name, array $arguments = [], array $headers = [], string $token = self::TOKEN): TestResponse
    {
        $server = ['CONTENT_TYPE' => 'application/json', 'HTTP_AUTHORIZATION' => "Bearer $token"];
        foreach ($headers as $header => $value) {
            $server['HTTP_'.strtoupper(str_replace('-', '_', $header))] = $value;
        }

        return $this->call('POST', "/api/atende/ferramentas/$name", [], [], [], $server, json_encode($arguments === [] ? new stdClass : $arguments));
    }

    /**
     * Uma conversa: os cabeçalhos que o Libredesk acrescenta. Ids altos e aleatórios, porque os limites ficam no Redis.
     *
     * @param  array<string, string>  $extra
     * @return array<string, string>
     */
    protected function conversation(string $type = 'visitor', array $extra = []): array
    {
        return $extra + [
            'X-Libredesk-Contact-Id' => (string) random_int(10_000_000, 999_999_999), 'X-Libredesk-Contact-Type' => $type, 'X-Libredesk-Contact-Verified' => 'false',
            'X-Libredesk-Conversation-UUID' => (string) Str::uuid(), 'X-Libredesk-Message-UUID' => (string) Str::uuid(),
        ];
    }

    /** A pessoa mandou outra mensagem na mesma conversa. @param array<string, string> $conversation @return array<string, string> */
    protected function next(array $conversation): array
    {
        return ['X-Libredesk-Message-UUID' => (string) Str::uuid()] + $conversation;
    }

    protected function sentCode(string $email): string
    {
        $mail = OutboundMessage::admin()->where('to', $email)->where('template', 'support.verification')->orderByDesc('createdAt')->orderByDesc('id')->firstOrFail();
        $this->assertSame(1, preg_match('#<strong[^>]*>(\d{6})</strong>#', (string) $mail->payload['html'], $m), 'E-mail sem código');

        return $m[1];
    }

    /** Uma conversa já ligada à pessoa pelo código. @return array<string, string> */
    protected function identified(string $email): array
    {
        $conversation = $this->conversation();
        $this->identify($conversation, $email);

        return $conversation;
    }

    /** @param array<string, string> $conversation */
    protected function identify(array $conversation, string $email): void
    {
        $this->tool('orvya_identificar_pessoa', ['email' => $email], $conversation)->assertOk()->assertJsonPath('ok', true);
        $this->tool('orvya_confirmar_codigo', ['codigo' => $this->sentCode($email)], $conversation)->assertOk()->assertJsonPath('resultado.confirmado', true);
    }

    /** Conversa de quem abriu o chat dentro do app. @return array<string, string> */
    protected function signedIn(string $userId): array
    {
        return $this->conversation('contact', ['X-Libredesk-Contact-External-Id' => AtendeIdentity::externalIdFor($userId)]);
    }

    /** @param array<string, mixed> $arguments @return array<string, mixed> */
    protected function ok(string $name, array $arguments, array $conversation): array
    {
        $answer = $this->tool($name, $arguments, $conversation)->assertOk()->json();
        $this->assertTrue($answer['ok'], "$name: ".($answer['erro'] ?? ''));

        return $answer['resultado'];
    }

    /** @param array<string, mixed> $arguments */
    protected function refused(string $name, array $arguments, array $conversation): string
    {
        $answer = $this->tool($name, $arguments, $conversation)->assertOk()->json();
        $this->assertFalse($answer['ok'], "$name deveria recusar: ".json_encode($answer, JSON_UNESCAPED_UNICODE));
        $this->assertNotEmpty($answer['orientacao']);

        return $answer['erro'];
    }

    /** Prévia, resposta da pessoa e confirmação. @param array<string, mixed> $arguments @return array<string, mixed> */
    protected function confirmed(string $name, array $arguments, array $conversation): array
    {
        $preview = $this->ok($name, $arguments, $conversation);
        $this->assertFalse($preview['feito'], $name);
        $this->assertNotEmpty($preview['previa']);
        $this->travel(AtendePreviews::MIN_SECONDS + 1)->seconds();
        $done = $this->ok('orvya_confirmar', [], $this->next($conversation));
        $this->assertTrue($done['feito'], $name);

        return $done;
    }
}
