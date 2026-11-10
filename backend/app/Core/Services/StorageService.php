<?php

namespace App\Core\Services;

use Aws\S3\Exception\S3Exception;
use Aws\S3\S3Client;
use Illuminate\Support\Facades\Log;
use Illuminate\Support\Str;
use Psr\Http\Message\StreamInterface;
use Throwable;

/**
 * Armazenamento S3: MinIO do `.env` por padrão, ou a conexão salva em Super Admin › Integrações.
 * Chaves sempre prefixadas por tenants/{tenantId}/…; downloads são servidos pela API após checar permissão.
 */
class StorageService
{
    public const STORAGE_SETTING_KEY = 'storage.s3';

    /** @var array{client: S3Client, bucket: string, source: string}|null */
    private ?array $localTarget = null;

    /** @var array{fingerprint: string, target: array{client: S3Client, bucket: string, source: string}}|null */
    private ?array $configured = null;

    public function __construct(private SettingsService $settings) {}

    /** @param array{endpoint: ?string, region: string, accessKeyId: string, secretAccessKey: string, forcePathStyle: bool} $s */
    public static function clientFor(array $s): S3Client
    {
        return new S3Client(array_filter([
            'version' => 'latest',
            'region' => $s['region'],
            'endpoint' => $s['endpoint'] ?: null,
            'use_path_style_endpoint' => $s['forcePathStyle'],
            'credentials' => ['key' => $s['accessKeyId'], 'secret' => $s['secretAccessKey']],
            'http' => ['connect_timeout' => 5, 'timeout' => 120],
        ], static fn ($v) => $v !== null));
    }

    /** MinIO da instalação (variáveis S3_*). @return array{client: S3Client, bucket: string, source: string} */
    public function local(): array
    {
        return $this->localTarget ??= [
            'client' => self::clientFor(['endpoint' => config('orvya.s3.endpoint'), 'region' => config('orvya.s3.region'), 'accessKeyId' => config('orvya.s3.key'), 'secretAccessKey' => config('orvya.s3.secret'), 'forcePathStyle' => true]),
            'bucket' => (string) config('orvya.s3.bucket'),
            'source' => 'env',
        ];
    }

    /** Destino atual dos arquivos. @return array{client: S3Client, bucket: string, source: string} */
    public function target(): array
    {
        $s = $this->settings->get(self::STORAGE_SETTING_KEY);
        if (! is_array($s) || empty($s['bucket'])) {
            return $this->local();
        }
        $fingerprint = json_encode($s);
        if (($this->configured['fingerprint'] ?? null) !== $fingerprint) {
            $this->configured = ['fingerprint' => $fingerprint, 'target' => [
                'client' => self::clientFor([
                    'endpoint' => $s['endpoint'] ?? null, 'region' => $s['region'], 'accessKeyId' => $s['accessKeyId'],
                    'secretAccessKey' => $this->settings->dec($s['secretAccessKeyEnc']), 'forcePathStyle' => (bool) ($s['forcePathStyle'] ?? false),
                ]),
                'bucket' => $s['bucket'],
                'source' => 'settings',
            ]];
        }

        return $this->configured['target'];
    }

    public function ensureBucket(): void
    {
        $target = $this->target();
        if ($target['source'] === 'settings') {
            return;
        }
        try {
            $target['client']->headBucket(['Bucket' => $target['bucket']]);
        } catch (Throwable) {
            try {
                $target['client']->createBucket(['Bucket' => $target['bucket']]);
            } catch (Throwable $e) {
                Log::warning('S3 indisponível: '.$e->getMessage());
            }
        }
    }

    public function key(?string $tenantId, string $entity, string $fileName = ''): string
    {
        $position = strrpos($fileName, '.');
        $extension = $position === false ? '' : (preg_replace('/[^.\w]/', '', strtolower(substr($fileName, $position))) ?? '');

        return ($tenantId ? "tenants/$tenantId" : 'platform')."/$entity/".Str::uuid().$extension;
    }

    /** @return array{key: string, size: int} */
    public function put(string $key, string $body, string $contentType = 'application/octet-stream', ?array $to = null): array
    {
        $t = $to ?? $this->target();
        $t['client']->putObject(['Bucket' => $t['bucket'], 'Key' => $key, 'Body' => $body, 'ContentType' => $contentType]);

        return ['key' => $key, 'size' => strlen($body)];
    }

    /** @return array{body: StreamInterface, contentType: ?string, size: ?int} */
    public function get(string $key, ?array $from = null): array
    {
        $t = $from ?? $this->target();
        $r = $t['client']->getObject(['Bucket' => $t['bucket'], 'Key' => $key]);

        return ['body' => $r['Body'], 'contentType' => $r['ContentType'] ?? null, 'size' => isset($r['ContentLength']) ? (int) $r['ContentLength'] : null];
    }

    public function getBuffer(string $key, ?array $from = null): string
    {
        return (string) $this->get($key, $from)['body'];
    }

    /** Tamanho do objeto, ou null quando ele não existe. */
    public function size(string $key, ?array $at = null): ?int
    {
        $t = $at ?? $this->target();
        try {
            return (int) ($t['client']->headObject(['Bucket' => $t['bucket'], 'Key' => $key])['ContentLength'] ?? 0);
        } catch (S3Exception $e) {
            if ($e->getStatusCode() === 404) {
                return null;
            }
            throw $e;
        }
    }

    /** Uma página da listagem por prefixo (até 1000 chaves). @return array{items: list<array{key: string, size: int}>, next: ?string} */
    public function list(string $prefix, ?string $token = null, ?array $at = null): array
    {
        $t = $at ?? $this->target();
        $r = $t['client']->listObjectsV2(array_filter(['Bucket' => $t['bucket'], 'Prefix' => $prefix, 'ContinuationToken' => $token]));
        $items = array_map(static fn ($o) => ['key' => $o['Key'], 'size' => (int) ($o['Size'] ?? 0)], $r['Contents'] ?? []);

        return ['items' => $items, 'next' => ! empty($r['IsTruncated']) ? ($r['NextContinuationToken'] ?? null) : null];
    }

    public function remove(string $key, ?array $at = null): void
    {
        $t = $at ?? $this->target();
        $t['client']->deleteObject(['Bucket' => $t['bucket'], 'Key' => $key]);
    }

    public function ping(): bool
    {
        try {
            $t = $this->target();
            $t['client']->headBucket(['Bucket' => $t['bucket']]);

            return true;
        } catch (Throwable) {
            return false;
        }
    }
}
