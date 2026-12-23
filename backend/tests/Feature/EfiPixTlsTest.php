<?php

namespace Tests\Feature;

use App\Core\Errors\AppError;
use App\Modules\Efi\EfiPixClient;
use App\Modules\Efi\EfiUpstreamError;
use Illuminate\Http\Client\ConnectionException;
use Illuminate\Http\Client\Factory;
use Illuminate\Support\Facades\Http;
use Tests\TestCase;

/**
 * API Pix contra um servidor TLS local que exige o certificado do cliente. O `Http::fake` responde antes de o Guzzle
 * montar a conexão, então uma opção de cURL recusada por ele só aparece aqui.
 */
class EfiPixTlsTest extends TestCase
{
    private const CREDENTIALS = ['clientId' => 'Client_Id_teste', 'clientSecret' => 'Client_Secret_teste'];

    /** @var list<string> */
    private array $files = [];

    /** @var resource|null */
    private $server = null;

    protected function setUp(): void
    {
        parent::setUp();
        EfiPixClient::reset();
        // O servidor de teste é autoassinado; o que se confere é a apresentação do certificado da conta.
        Http::globalOptions(['verify' => false]);
    }

    protected function tearDown(): void
    {
        if (is_resource($this->server)) {
            proc_terminate($this->server);
            proc_close($this->server);
        }
        foreach ($this->files as $f) {
            @unlink($f);
        }
        parent::tearDown();
    }

    /** @return array{pem: string, key: string, p12: string} */
    private static function certificate(string $cn): array
    {
        $config = ['private_key_bits' => 2048, 'private_key_type' => OPENSSL_KEYTYPE_RSA];
        $key = openssl_pkey_new($config);
        $x509 = openssl_csr_sign(openssl_csr_new(['commonName' => $cn], $key, $config), null, $key, 30, $config);
        openssl_x509_export($x509, $pem);
        openssl_pkey_export($key, $keyPem);
        openssl_pkcs12_export($x509, $p12, $key, '');

        return ['pem' => $pem, 'key' => $keyPem, 'p12' => $p12];
    }

    private function file(string $content): string
    {
        $path = tempnam(sys_get_temp_dir(), 'tls');
        file_put_contents($path, $content);

        return $this->files[] = $path;
    }

    /** Servidor que só conversa com quem apresenta `$clientPem` e devolve o nome do certificado recebido. */
    private function serve(string $clientPem): string
    {
        $own = self::certificate('servidor-local');
        $script = $this->file(<<<'PHP'
            <?php
            $ssl = ['local_cert' => $argv[1], 'cafile' => $argv[2], 'verify_peer' => true, 'verify_peer_name' => false, 'allow_self_signed' => false, 'capture_peer_cert' => true];
            $socket = stream_socket_server('tls://127.0.0.1:0', $no, $msg, STREAM_SERVER_BIND | STREAM_SERVER_LISTEN, stream_context_create(['ssl' => $ssl]));
            echo substr(strrchr(stream_socket_get_name($socket, false), ':'), 1), "\n";
            while (true) {
                $c = @stream_socket_accept($socket, 60);
                if ($c === false) {
                    continue;
                }
                $head = '';
                while (! str_contains($head, "\r\n\r\n") && ($chunk = fread($c, 8192)) !== false && $chunk !== '') {
                    $head .= $chunk;
                }
                $cert = openssl_x509_parse(stream_context_get_options($c)['ssl']['peer_certificate']);
                $body = str_starts_with($head, 'POST /oauth/token') ? '{"access_token":"t","expires_in":3600}' : json_encode(['cn' => $cert['subject']['CN'], 'protocol' => stream_get_meta_data($c)['crypto']['protocol']]);
                fwrite($c, "HTTP/1.1 200 OK\r\nContent-Type: application/json\r\nContent-Length: ".strlen($body)."\r\nConnection: close\r\n\r\n$body");
                fclose($c);
            }
            PHP);
        $this->server = proc_open([PHP_BINARY, $script, $this->file($own['pem'].$own['key']), $this->file($clientPem)], [1 => ['pipe', 'w'], 2 => ['file', '/dev/null', 'w']], $pipes);
        $port = (int) fgets($pipes[1]);
        self::assertGreaterThan(0, $port, 'o servidor local não subiu');

        return "https://127.0.0.1:$port";
    }

    private function refusal(EfiPixClient $client): AppError
    {
        try {
            $client->token(true);
        } catch (AppError $e) {
            return $e;
        }
        self::fail('Era esperada uma recusa');
    }

    public function test_chamada_chega_com_o_certificado_da_conta(): void
    {
        $mine = self::certificate('conta-do-escritorio');
        $r = (new EfiPixClient(self::CREDENTIALS, $mine['p12'], $this->serve($mine['pem'])))->request('GET', '/v2/gn/saldo/');
        self::assertSame('conta-do-escritorio', $r['cn']);
        self::assertContains($r['protocol'], ['TLSv1.2', 'TLSv1.3']);
    }

    public function test_certificado_recusado_no_handshake_orienta_a_conferir_o_ambiente(): void
    {
        $url = $this->serve(self::certificate('conta-do-escritorio')['pem']);
        $e = $this->refusal(new EfiPixClient(self::CREDENTIALS, self::certificate('outro-ambiente')['p12'], $url));
        self::assertSame('EFI_PIX_TLS', $e->errorCode);
        self::assertStringContainsString('mesmo ambiente', $e->getMessage());
    }

    /** No TLS 1.3 a recusa chega depois do handshake, e o cURL conta a mesma recusa de mais de uma forma. */
    public function test_conexao_encerrada_depois_do_certificado_orienta_a_conferir_e_a_tentar_de_novo(): void
    {
        foreach ([
            'cURL error 55: getpeername() failed with errno 107: Transport endpoint is not connected',
            'cURL error 56: OpenSSL SSL_read: OpenSSL/3.0.13: error:0A000418:SSL routines::tlsv1 alert unknown ca, errno 0',
            'cURL error 56: Recv failure: Connection reset by peer',
            'cURL error 52: Empty reply from server',
        ] as $message) {
            $e = $this->refusalWhen($message);
            self::assertSame('EFI_PIX_TLS', $e->errorCode, $message);
            self::assertStringContainsString('mesmo ambiente', $e->getMessage());
            self::assertStringContainsString('tente novamente', $e->getMessage());
        }
    }

    public function test_falha_antes_da_conexao_nao_culpa_o_certificado(): void
    {
        foreach (['cURL error 28: SSL connection timeout', 'cURL error 6: Could not resolve host', 'cURL error 60: SSL certificate problem: unable to get local issuer certificate'] as $message) {
            self::assertSame('UPSTREAM_ERROR', $this->refusalWhen($message)->errorCode, $message);
        }
    }

    private function refusalWhen(string $curl): AppError
    {
        Http::swap(new Factory);
        Http::fake(fn () => throw new ConnectionException($curl));

        return $this->refusal(new EfiPixClient(self::CREDENTIALS, self::certificate('conta')['p12'], 'https://api-pix.teste'));
    }

    public function test_servidor_fora_nao_culpa_o_certificado(): void
    {
        $socket = stream_socket_server('tcp://127.0.0.1:0');
        $url = 'https://'.stream_socket_get_name($socket, false);
        fclose($socket);
        $e = $this->refusal(new EfiPixClient(self::CREDENTIALS, self::certificate('conta')['p12'], $url));
        self::assertInstanceOf(EfiUpstreamError::class, $e);
        self::assertTrue($e->network);
        self::assertSame(502, $e->status);
        self::assertStringNotContainsString('certificado', $e->getMessage());
    }
}
