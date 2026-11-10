<?php

namespace Tests\Feature;

use App\Core\Services\StorageService;
use App\Models\User;
use Tests\ApiClient;
use Tests\TestCase;

/**
 * `PUT /me/photo` com o corpo multipart montado à mão, como o navegador envia, por um SAPI de verdade (o servidor
 * `php -S` do trait ConcorrenciaReal, com o mesmo php.ini do PHP-FPM). Com `enable_post_data_reading = Off`
 * (infra/php/php.ini) o PHP não interpreta o corpo de nenhum método: quem o lê é o ParseRequest, com Multipart, igual
 * em POST e PUT. O `request_parse_body` do MeController fica como alternativa para uma instalação com a leitura ligada.
 */
class MeFotoPutTest extends TestCase
{
    use ConcorrenciaReal;

    protected function setUp(): void
    {
        parent::setUp();
        $this->startServer(2);
    }

    protected function tearDown(): void
    {
        $this->stopServer();
        parent::tearDown();
    }

    private static function png(int $size = 8): string
    {
        $image = imagecreatetruecolor($size, $size);
        imagefill($image, 0, 0, imagecolorallocate($image, 20, 120, 200));
        ob_start();
        imagepng($image);

        return (string) ob_get_clean();
    }

    /** @param list<array{0: string, 1: string, 2?: string, 3?: string}> $parts [campo, conteúdo, arquivo, tipo] */
    private static function multipart(string $boundary, array $parts): string
    {
        $out = '';
        foreach ($parts as $part) {
            $out .= "--$boundary\r\n";
            $out .= isset($part[2])
                ? "Content-Disposition: form-data; name=\"{$part[0]}\"; filename=\"{$part[2]}\"\r\nContent-Type: ".($part[3] ?? 'application/octet-stream')."\r\n\r\n"
                : "Content-Disposition: form-data; name=\"{$part[0]}\"\r\n\r\n";
            $out .= $part[1]."\r\n";
        }

        return $out."--$boundary--\r\n";
    }

    /** @return array{status: int, body: string, type: string} */
    private function send(ApiClient $client, string $method, string $path, ?string $body = null, ?string $contentType = null): array
    {
        $ch = $this->request($client, $method, $path, null, $contentType ? ["Content-Type: $contentType"] : []);
        if ($body !== null) {
            curl_setopt($ch, CURLOPT_POSTFIELDS, $body);
        }
        $raw = (string) curl_exec($ch);

        return ['status' => curl_getinfo($ch, CURLINFO_HTTP_CODE), 'body' => $raw, 'type' => (string) curl_getinfo($ch, CURLINFO_CONTENT_TYPE)];
    }

    public function test_put_multipart_pelo_servidor_grava_troca_e_recusa_como_o_post(): void
    {
        ['user' => $user, 'tenant' => $tenant] = $this->createTenantWithOwner();
        $client = $this->clientFor($user->id, $tenant->id);
        $png = self::png();
        $boundary = '----orvya'.self::uid();

        $put = $this->send($client, 'PUT', '/me/photo', self::multipart($boundary, [['outro', 'campo de texto'], ['file', $png, 'foto.png', 'image/png']]), "multipart/form-data; boundary=$boundary");
        $this->assertSame(200, $put['status'], $put['body']);
        $this->assertTrue(json_decode($put['body'], true)['hasPhoto']);
        $first = User::admin()->findOrFail($user->id)->photoKey;
        $this->assertStringStartsWith("platform/avatars/{$user->id}/", (string) $first);
        $get = $this->send($client, 'GET', '/me/photo');
        $this->assertSame([200, $png], [$get['status'], $get['body']]);
        $this->assertStringContainsString('image/png', $get['type']);

        // Trocar pela mesma rota remove o objeto anterior.
        $other = self::png(12);
        $this->assertSame(200, $this->send($client, 'PUT', '/me/photo', self::multipart($boundary, [['file', $other, 'outra.png', 'image/png']]), "multipart/form-data; boundary=$boundary")['status']);
        $this->assertNull(app(StorageService::class)->size($first));
        $this->assertSame($other, $this->send($client, 'GET', '/me/photo')['body']);

        // As mesmas recusas do POST: sem arquivo, formato inválido e acima de 5 MB.
        $missing = $this->send($client, 'PUT', '/me/photo', self::multipart($boundary, [['outro', 'sem arquivo']]), "multipart/form-data; boundary=$boundary");
        $this->assertSame(422, $missing['status'], $missing['body']);
        $this->assertSame('Selecione uma imagem.', json_decode($missing['body'], true)['error']['details']['fieldErrors'][0]['message']);
        $text = $this->send($client, 'PUT', '/me/photo', self::multipart($boundary, [['file', 'texto', 'foto.txt', 'text/plain']]), "multipart/form-data; boundary=$boundary");
        $this->assertSame(422, $text['status'], $text['body']);
        $this->assertSame('file', json_decode($text['body'], true)['error']['details']['fieldErrors'][0]['path']);
        $big = $this->send($client, 'PUT', '/me/photo', self::multipart($boundary, [['file', str_repeat('x', 5 * 1024 * 1024 + 1), 'grande.png', 'image/png']]), "multipart/form-data; boundary=$boundary");
        $this->assertSame(413, $big['status'], $big['body']);
        $this->assertSame($other, $this->send($client, 'GET', '/me/photo')['body'], 'As recusas não mexem na foto atual.');
    }
}
