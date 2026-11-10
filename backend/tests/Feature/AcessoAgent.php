<?php

namespace Tests\Feature;

use Illuminate\Http\UploadedFile;
use Illuminate\Testing\TestResponse;
use Tests\TestCase;

/** Navegador simulado: guarda os cookies de cada resposta, como o `request.agent` do supertest. */
final class AcessoAgent
{
    /** @var array<string, string> */
    public array $cookies = [];

    public string $csrf = '';

    public ?string $ip = null;

    public function __construct(private TestCase $test) {}

    public static function guest(TestCase $test): self
    {
        $agent = new self($test);
        $agent->csrf = (string) $agent->get('/auth/csrf')->json('csrfToken');

        return $agent;
    }

    private function send(string $method, string $path, mixed $body = null, array $headers = [], bool $withCsrf = true): TestResponse
    {
        $server = ['HTTP_ACCEPT' => 'application/json'];
        if ($withCsrf && $this->csrf !== '') {
            $server['HTTP_X_CSRF_TOKEN'] = $this->csrf;
        }
        if ($this->ip !== null) {
            $server['REMOTE_ADDR'] = $this->ip;
        }
        foreach ($headers as $name => $value) {
            $server['HTTP_'.strtoupper(str_replace('-', '_', $name))] = $value;
        }
        $content = null;
        if ($body !== null) {
            $server['CONTENT_TYPE'] = 'application/json';
            $content = json_encode($body);
        }
        $response = $this->test->call($method, '/api/v1'.$path, [], $this->cookies, [], $server, $content);
        $this->absorb($response);

        return $response;
    }

    private function absorb(TestResponse $response): void
    {
        foreach ($response->headers->getCookies() as $cookie) {
            if ($cookie->isCleared() || $cookie->getValue() === '') {
                unset($this->cookies[$cookie->getName()]);
            } else {
                $this->cookies[$cookie->getName()] = $cookie->getValue();
            }
        }
    }

    public function get(string $path, array $headers = []): TestResponse
    {
        return $this->send('GET', $path, null, $headers);
    }

    public function post(string $path, mixed $body = [], array $headers = [], bool $withCsrf = true): TestResponse
    {
        return $this->send('POST', $path, $body === [] ? new \stdClass : $body, $headers, $withCsrf);
    }

    public function put(string $path, mixed $body = []): TestResponse
    {
        return $this->send('PUT', $path, $body === [] ? new \stdClass : $body);
    }

    public function patch(string $path, mixed $body = []): TestResponse
    {
        return $this->send('PATCH', $path, $body === [] ? new \stdClass : $body);
    }

    public function del(string $path, mixed $body = null): TestResponse
    {
        return $this->send('DELETE', $path, $body);
    }

    /** Envio multipart com o tipo do arquivo, como o `attach` do supertest. @param array<string, string> $fields */
    public function upload(string $path, string $field, string $buffer, string $filename, string $mime, array $fields = []): TestResponse
    {
        $tmp = tempnam(sys_get_temp_dir(), 'up');
        file_put_contents($tmp, $buffer);
        $file = new UploadedFile($tmp, $filename, $mime, null, true);
        $server = ['HTTP_ACCEPT' => 'application/json', 'HTTP_X_CSRF_TOKEN' => $this->csrf, 'CONTENT_TYPE' => 'multipart/form-data; boundary=x'];
        $response = $this->test->call('POST', '/api/v1'.$path, $fields, $this->cookies, [$field => $file], $server);
        $this->absorb($response);

        return $response;
    }

    /** Login real pelo endpoint, com os cookies e o CSRF desta sessão. */
    public function login(string $email, string $password = TestCase::PASSWORD, bool $remember = false): TestResponse
    {
        return $this->post('/auth/login', ['email' => $email, 'password' => $password, 'remember' => $remember]);
    }
}
