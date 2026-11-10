<?php

namespace Tests;

use Illuminate\Http\UploadedFile;
use Illuminate\Testing\TestResponse;

/** Cliente HTTP autenticado (cookie de sessão + CSRF), com o prefixo /api/v1, como o `Client` da suíte original. */
class ApiClient
{
    private const CSRF = 'teste-csrf-token';

    public function __construct(
        private TestCase $test,
        private ?string $sessionToken,
        public string $userId,
        public string $tenantId,
    ) {}

    private function cookies(): array
    {
        return array_filter(['orvya_sid' => $this->sessionToken, 'orvya_csrf' => self::CSRF]);
    }

    private function send(string $method, string $path, mixed $body = null, array $headers = []): TestResponse
    {
        $server = ['HTTP_ACCEPT' => 'application/json', 'HTTP_X_CSRF_TOKEN' => self::CSRF];
        foreach ($headers as $name => $value) {
            $server['HTTP_'.strtoupper(str_replace('-', '_', $name))] = $value;
        }
        $content = null;
        if ($body !== null) {
            $server['CONTENT_TYPE'] = 'application/json';
            $content = json_encode($body);
        }
        $query = parse_url($path, PHP_URL_QUERY) ?? '';
        $server['QUERY_STRING'] = $query;

        return $this->test->call($method, '/api/v1'.$path, [], $this->cookies(), [], $server, $content);
    }

    public function get(string $path, array $headers = []): TestResponse
    {
        return $this->send('GET', $path, null, $headers);
    }

    public function post(string $path, mixed $body = [], array $headers = []): TestResponse
    {
        return $this->send('POST', $path, $body === [] ? new \stdClass : $body, $headers);
    }

    public function put(string $path, mixed $body = [], array $headers = []): TestResponse
    {
        return $this->send('PUT', $path, $body === [] ? new \stdClass : $body, $headers);
    }

    public function patch(string $path, mixed $body = [], array $headers = []): TestResponse
    {
        return $this->send('PATCH', $path, $body === [] ? new \stdClass : $body, $headers);
    }

    public function del(string $path, mixed $body = null): TestResponse
    {
        return $this->send('DELETE', $path, $body);
    }

    /** Corpo bruto, como chega do navegador (ex.: multipart montado à mão). */
    public function raw(string $method, string $path, string $content, string $contentType): TestResponse
    {
        $server = ['HTTP_ACCEPT' => 'application/json', 'HTTP_X_CSRF_TOKEN' => self::CSRF, 'CONTENT_TYPE' => $contentType, 'QUERY_STRING' => parse_url($path, PHP_URL_QUERY) ?? ''];

        return $this->test->call($method, '/api/v1'.$path, [], $this->cookies(), [], $server, $content);
    }

    /** @param array<string, string> $fields */
    public function upload(string $path, string $field, string $buffer, string $filename, array $fields = []): TestResponse
    {
        $tmp = tempnam(sys_get_temp_dir(), 'up');
        file_put_contents($tmp, $buffer);
        $file = new UploadedFile($tmp, $filename, null, null, true);
        $server = ['HTTP_ACCEPT' => 'application/json', 'HTTP_X_CSRF_TOKEN' => self::CSRF, 'CONTENT_TYPE' => 'multipart/form-data; boundary=x'];

        return $this->test->call('POST', '/api/v1'.$path, $fields, $this->cookies(), [$field => $file], $server);
    }
}
