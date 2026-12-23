<?php

namespace Tests\Feature;

use App\Core\Database\Db;
use Illuminate\Support\Facades\Http;
use ReflectionProperty;
use Symfony\Component\Process\Process;
use Tests\ApiClient;
use Tests\PortaLivre;
use Throwable;
use ZipArchive;

/**
 * Servidor HTTP real (`php -S`) para o que o cliente de teste em memória não exercita: corpo multipart interpretado pelo
 * PHP e requisições simultâneas com bloqueio de linha no Postgres (como `database-barrier.ts` da suíte original).
 */
trait DocumentsHttpHarness
{
    private ?Process $server = null;

    private int $port = 0;

    private int $lockedPid = 0;

    private function startServer(): void
    {
        $this->port = PortaLivre::escolhe();
        $env = ['APP_ENV' => 'testing', 'APP_DEBUG' => 'true', 'DB_DATABASE' => 'orvya_test', 'REDIS_DB' => '15', 'REDIS_CACHE_DB' => '14', 'REDIS_PREFIX' => 'orvya_test:', 'S3_BUCKET' => 'orvya-test-files', 'CACHE_STORE' => 'array', 'QUEUE_CONNECTION' => 'redis', 'LOG_LEVEL' => 'error', 'PHP_CLI_SERVER_WORKERS' => '3'];
        $this->server = new Process(['php', '-S', "127.0.0.1:{$this->port}", '-t', 'public', 'public/index.php'], base_path(), $env);
        $this->server->setTimeout(null);
        $this->server->start();
        $deadline = microtime(true) + 15;
        do {
            $socket = @fsockopen('127.0.0.1', $this->port, $errno, $error, 0.2);
            if ($socket) {
                fclose($socket);

                return;
            }
            usleep(100000);
        } while (microtime(true) < $deadline);
        $this->fail('Servidor de teste não iniciou: '.$this->server->getErrorOutput());
    }

    private function stopServer(): void
    {
        $this->server?->stop(0);
        $this->server = null;
    }

    /** O serviço Node só entra nos cenários que não podem usar `Http::fake` (outro processo) ou que conferem o arquivo real. */
    private function engineAvailable(): bool
    {
        try {
            return Http::connectTimeout(3)->timeout(5)->get(config('orvya.engine.url').'/health')->successful();
        } catch (Throwable) {
            return false;
        }
    }

    /** Pacote Word mínimo e válido com um parágrafo. */
    private static function docx(string $text): string
    {
        $path = tempnam(sys_get_temp_dir(), 'docx');
        $zip = new ZipArchive;
        $zip->open($path, ZipArchive::OVERWRITE);
        $zip->addFromString('[Content_Types].xml', '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/></Types>');
        $zip->addFromString('_rels/.rels', '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/></Relationships>');
        $zip->addFromString('word/document.xml', '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body><w:p><w:r><w:t xml:space="preserve">'.htmlspecialchars($text, ENT_XML1).'</w:t></w:r></w:p></w:body></w:document>');
        $zip->close();
        $bytes = (string) file_get_contents($path);
        unlink($path);

        return $bytes;
    }

    private static function docxXml(string $bytes): string
    {
        $path = tempnam(sys_get_temp_dir(), 'docx');
        file_put_contents($path, $bytes);
        $zip = new ZipArchive;
        $opened = $zip->open($path);
        $xml = $opened === true ? (string) $zip->getFromName('word/document.xml') : '';
        if ($opened === true) {
            $zip->close();
        }
        unlink($path);

        return $xml;
    }

    /**
     * Corpo multipart montado à mão, para repetir nomes de campo como o navegador faz.
     *
     * @param  list<array{0: string, 1: string, 2?: string, 3?: string}>  $parts  nome e valor; ou nome, bytes, nome do arquivo e tipo
     * @return array{0: string, 1: string} corpo e Content-Type
     */
    private static function multipartBody(array $parts): array
    {
        $boundary = '----orvya'.bin2hex(random_bytes(8));
        $body = '';
        foreach ($parts as $part) {
            $body .= "--$boundary\r\nContent-Disposition: form-data; name=\"{$part[0]}\"";
            if (isset($part[2])) {
                $body .= "; filename=\"{$part[2]}\"\r\nContent-Type: ".($part[3] ?? 'application/octet-stream');
            }
            $body .= "\r\n\r\n{$part[1]}\r\n";
        }

        return [$body."--$boundary--\r\n", "multipart/form-data; boundary=$boundary"];
    }

    private function curlRaw(ApiClient $client, string $method, string $path, string $body, string $contentType): \CurlHandle
    {
        $token = (new ReflectionProperty(ApiClient::class, 'sessionToken'))->getValue($client);
        $ch = curl_init("http://127.0.0.1:{$this->port}/api/v1$path");
        curl_setopt_array($ch, [
            CURLOPT_CUSTOMREQUEST => $method,
            CURLOPT_RETURNTRANSFER => true,
            CURLOPT_TIMEOUT => 60,
            CURLOPT_POSTFIELDS => $body,
            CURLOPT_HTTPHEADER => ['Accept: application/json', "Content-Type: $contentType", 'X-CSRF-Token: teste-csrf-token', "Cookie: orvya_sid=$token; orvya_csrf=teste-csrf-token", 'Expect:'],
        ]);

        return $ch;
    }

    private function curlJson(ApiClient $client, string $method, string $path, array $body = []): \CurlHandle
    {
        return $this->curlRaw($client, $method, $path, $body === [] ? '{}' : json_encode($body), 'application/json');
    }

    /** @return array{status: int, body: array, raw: string} */
    private function send(\CurlHandle $handle): array
    {
        $raw = (string) curl_exec($handle);

        return ['status' => curl_getinfo($handle, CURLINFO_HTTP_CODE), 'body' => (array) json_decode($raw, true), 'raw' => $raw];
    }

    /** Trava as linhas da consulta em uma transação administrativa, até `runBlocked` liberar. */
    private function holdRows(string $sql, array $bindings): void
    {
        Db::admin()->beginTransaction();
        $this->lockedPid = (int) Db::admin()->selectOne('SELECT pg_backend_pid() AS pid')->pid;
        Db::admin()->select($sql, $bindings);
    }

    private function blockedCount(): int
    {
        return Db::owner()->selectOne('WITH RECURSIVE waiting(pid) AS (SELECT ?::int UNION SELECT a.pid FROM pg_stat_activity a JOIN waiting b ON b.pid = ANY(pg_blocking_pids(a.pid)) WHERE a.datname = current_database()) SELECT (count(*) - 1)::int AS count FROM waiting', [$this->lockedPid])->count;
    }

    /**
     * Executa as requisições em paralelo e só libera a trava depois de todas ficarem bloqueadas no banco.
     * Entram uma a uma, na ordem dada: a primeira é a primeira da fila do bloqueio.
     *
     * @param  list<\CurlHandle>  $handles
     * @return list<array{status: int, body: array}>
     */
    private function runBlocked(array $handles): array
    {
        $multi = curl_multi_init();
        $pump = static function () use ($multi) {
            curl_multi_exec($multi, $running);
            curl_multi_select($multi, 0.02);

            return $running;
        };
        try {
            foreach ($handles as $index => $handle) {
                curl_multi_add_handle($multi, $handle);
                $deadline = microtime(true) + 30;
                do {
                    $pump();
                    $reached = $this->blockedCount() >= $index + 1;
                } while (! $reached && microtime(true) < $deadline);
                $this->assertTrue($reached, 'As requisições não chegaram ao bloqueio: '.json_encode(array_map(static fn ($h) => [curl_getinfo($h, CURLINFO_HTTP_CODE), curl_error($h), mb_substr((string) curl_multi_getcontent($h), 0, 300)], $handles)));
            }
        } finally {
            Db::admin()->commit();
        }
        do {
            $running = $pump();
        } while ($running > 0);
        $out = [];
        foreach ($handles as $handle) {
            $out[] = ['status' => curl_getinfo($handle, CURLINFO_HTTP_CODE), 'body' => (array) json_decode((string) curl_multi_getcontent($handle), true)];
            curl_multi_remove_handle($multi, $handle);
        }
        curl_multi_close($multi);

        return $out;
    }
}
