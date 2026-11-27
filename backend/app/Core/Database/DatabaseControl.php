<?php

namespace App\Core\Database;

use App\Core\Errors\Errors;
use App\Core\Jobs\JobsService;
use App\Core\Support\Crypto;
use Closure;
use Illuminate\Contracts\Config\Repository;
use Illuminate\Support\Facades\Redis;
use Illuminate\Support\Str;
use Throwable;

/**
 * Cadastro cifrado de conexões e seleção do banco ativo (core/database-control.ts).
 * Mesmo arquivo `connections.enc` em DATABASE_CONTROL_DIR, com o formato v1 do CryptoService original.
 */
final class DatabaseControl
{
    private static string $loadedRevision = 'environment';

    /** @var array{pgsql: array<string, mixed>, admin: array<string, mixed>, owner: array<string, mixed>}|null */
    private static ?array $baseline = null;

    /** @var \WeakReference<Repository>|null */
    private static ?\WeakReference $baselineConfig = null;

    /** @var array<string, true> cadastros já vistos por este processo */
    private static array $observed = [];

    /** @var array{path: string, signature: string, state: array<string, mixed>}|null */
    private static ?array $cachedFile = null;

    public static function revision(): string
    {
        return self::$loadedRevision;
    }

    public static function dir(): string
    {
        return config('orvya.database_control_dir') ?: base_path('.data/database');
    }

    private static function file(): string
    {
        return self::dir().'/connections.enc';
    }

    /** @return array<string, mixed> */
    public static function read(): array
    {
        $path = self::file();
        clearstatcache(true, $path);
        if (! is_file($path)) {
            clearstatcache(true, self::dir().'/initialized');
            if (! isset(self::$observed[$path]) && ! file_exists(self::dir().'/initialized')) {
                return ['version' => 1, 'connections' => []];
            }
            throw Errors::conflict('DATABASE_CONTROL_UNAVAILABLE', 'O cadastro de bancos está indisponível. Verifique o volume persistente da instalação.');
        }
        self::$observed[$path] = true;
        $stat = @stat($path);
        if ($stat === false) {
            throw Errors::conflict('DATABASE_CONTROL_UNAVAILABLE', 'O cadastro de bancos está indisponível. Verifique o volume persistente da instalação.');
        }
        // Chamado antes de cada consulta: com a assinatura igual, o estado em memória dispensa ler o arquivo.
        // Se o arquivo mudar entre o stat e a leitura, a assinatura seguinte difere e força nova leitura.
        $signature = "{$stat['ino']}:{$stat['mtime']}:{$stat['ctime']}:{$stat['size']}";
        if ((self::$cachedFile['path'] ?? null) === $path && self::$cachedFile['signature'] === $signature) {
            return self::$cachedFile['state'];
        }
        $data = @file_get_contents($path);
        if ($data === false) {
            throw Errors::conflict('DATABASE_CONTROL_UNAVAILABLE', 'O cadastro de bancos está indisponível. Verifique o volume persistente da instalação.');
        }
        try {
            if (strlen($data) > 5_000_000) {
                throw new \RuntimeException;
            }
            $state = json_decode(Crypto::decrypt($data), true, 512, JSON_THROW_ON_ERROR);
            if (($state['version'] ?? null) !== 1 || ! is_array($state['connections'] ?? null)) {
                throw new \RuntimeException;
            }
            $selection = $state['selection'] ?? null;
            if ($selection !== null && (! is_array($selection['connection'] ?? null) || ! is_string($selection['revision'] ?? null)
                || $selection['revision'] === '' || $selection['revision'] === 'environment')) {
                throw new \RuntimeException;
            }
        } catch (Throwable) {
            throw Errors::conflict('DATABASE_CONTROL_INVALID', 'Não foi possível abrir o cadastro de bancos. Confira a chave de criptografia e o volume persistente.');
        }
        self::$cachedFile = ['path' => $path, 'signature' => $signature, 'state' => $state];

        return $state;
    }

    /**
     * Atualização atômica com exclusão entre processos; não mantém o lock durante cópias.
     * O callback recebe o estado por referência e o devolvido é o resultado.
     *
     * @template T
     *
     * @param  Closure(array<string, mixed>&): T  $fn
     * @return T
     */
    public static function update(Closure $fn): mixed
    {
        $dir = self::dir();
        if (! is_dir($dir)) {
            @mkdir($dir, 0700, true);
        }
        $lock = $dir.'/.lock';
        $deadline = microtime(true) + 5;
        while (! @mkdir($lock, 0700)) {
            clearstatcache(true, $lock);
            if (! is_dir($lock)) {
                throw Errors::conflict('DATABASE_CONTROL_UNAVAILABLE', 'O cadastro de bancos está indisponível. Verifique o volume persistente da instalação.');
            }
            $mtime = @filemtime($lock);
            if ($mtime && time() - $mtime > 120) {
                @rmdir($lock);
            }
            if (microtime(true) >= $deadline) {
                throw Errors::conflict('DATABASE_BUSY', 'Outra alteração está em andamento. Tente novamente.');
            }
            usleep(50_000);
        }
        $tmp = $dir.'/.connections-'.Str::uuid().'.tmp';
        try {
            $state = self::read();
            $result = $fn($state);
            $serialized = json_encode($state, JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES | JSON_THROW_ON_ERROR);
            if (strlen($serialized) > 3_500_000) {
                throw Errors::rule('DATABASE_CONTROL_SIZE', 'O cadastro atingiu o tamanho máximo. Remova conexões ou certificados repetidos antes de continuar.');
            }
            $handle = fopen($tmp, 'x');
            chmod($tmp, 0600);
            try {
                fwrite($handle, Crypto::encrypt($serialized));
                fflush($handle);
                fsync($handle);
            } finally {
                fclose($handle);
            }
            rename($tmp, self::file());
            self::$cachedFile = null;
            if (! file_exists($dir.'/initialized')) {
                touch($dir.'/initialized');
                @chmod($dir.'/initialized', 0600);
            }

            return $result;
        } finally {
            if (is_file($tmp)) {
                @unlink($tmp);
            }
            @rmdir($lock);
        }
    }

    /**
     * Configuração de conexão Laravel equivalente à `connectionUrl` do original.
     *
     * @param  array<string, mixed>  $c
     * @return array<string, mixed>
     */
    public static function connectionConfig(array $c, string $role, ?string $caPath = null): array
    {
        $user = $c["{$role}User"] ?? null;
        $password = $c["{$role}Password"] ?? null;
        if (! $user || ! $password) {
            throw Errors::rule('DATABASE_CREDENTIALS_MISSING', 'Preencha as credenciais necessárias para esta conexão.');
        }
        $name = $role === 'app' ? 'pgsql' : ($role === 'admin' ? 'admin' : 'owner');
        $base = self::$baseline[$name] ?? config("database.connections.$name");

        return array_merge($base, array_filter([
            'host' => $c['host'], 'port' => (string) $c['port'], 'database' => $c['database'], 'username' => $user, 'password' => $password,
            'sslmode' => $c['sslMode'], 'sslrootcert' => $caPath,
        ], static fn ($v) => $v !== null), ['options' => [\PDO::ATTR_TIMEOUT => 8]]);
    }

    /** @param array<string, mixed> $c */
    public static function certificatePath(array $c): ?string
    {
        $pem = $c['caCertificate'] ?? null;
        if (! $pem) {
            $bundled = '/usr/local/share/orvya/rds-ca.pem';

            return ($c['engine'] ?? null) !== 'POSTGRES' && is_file($bundled) ? $bundled : null;
        }
        preg_match_all('/-----BEGIN CERTIFICATE-----[\s\S]+?-----END CERTIFICATE-----/', $pem, $m);
        if (! $m[0]) {
            throw Errors::field('caCertificate', 'O certificado de autoridade não é válido.');
        }
        foreach ($m[0] as $certificate) {
            if (@openssl_x509_read($certificate) === false) {
                throw Errors::field('caCertificate', 'O certificado de autoridade não é válido.');
            }
        }
        $dir = self::dir();
        if (! is_dir($dir)) {
            @mkdir($dir, 0700, true);
        }
        // Nomes pelo conteúdo evitam substituir um certificado em uso por outro processo.
        $path = $dir.'/ca-'.Crypto::sha256($pem).'.pem';
        if (! is_file($path)) {
            file_put_contents($path, $pem, LOCK_EX);
            @chmod($path, 0600);
        }

        return $path;
    }

    /** Aplica a seleção salva às conexões. Roda antes de qualquer acesso ao banco, em cada processo. */
    public static function loadSelection(): void
    {
        $config = config();
        if (self::$baselineConfig?->get() !== $config) {
            self::$baseline = ['pgsql' => config('database.connections.pgsql'), 'admin' => config('database.connections.admin'), 'owner' => config('database.connections.owner')];
            self::$baselineConfig = \WeakReference::create($config);
        }
        $state = self::read();
        if (! is_file(self::file())) {
            self::assertVolumePresent();
        }
        if (! empty($state['selection'])) {
            $c = $state['selection']['connection'];
            $ca = self::certificatePath($c);
            config([
                'database.connections.pgsql' => self::connectionConfig($c, 'app', $ca),
                'database.connections.admin' => self::connectionConfig($c, 'admin', $ca),
                // Sem credenciais de manutenção no destino, nunca execute comandos no banco do ambiente.
                'database.connections.owner' => ! empty($c['ownerUser']) && ! empty($c['ownerPassword']) ? self::connectionConfig($c, 'owner', $ca) : null,
            ]);
            self::$loadedRevision = (string) $state['selection']['revision'];
        } else {
            config(['database.connections.pgsql' => self::$baseline['pgsql'], 'database.connections.admin' => self::$baseline['admin'], 'database.connections.owner' => self::$baseline['owner']]);
            self::$loadedRevision = 'environment';
        }
    }

    /** Detecta a perda do volume inteiro; o Redis guarda só essa indicação. Sem Redis a API continua subindo. */
    private static function assertVolumePresent(): void
    {
        try {
            $initialized = Redis::connection()->get(JobsService::QUEUE.':database:initialized');
        } catch (Throwable) {
            return;
        }
        if ($initialized) {
            throw Errors::conflict('DATABASE_CONTROL_UNAVAILABLE', 'O volume de configuração do banco foi perdido ou não está montado. Restaure o volume antes de iniciar a instalação.');
        }
    }
}
