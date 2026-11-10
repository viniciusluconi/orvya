<?php

namespace App\Modules\Superadmin;

use App\Core\Shared\Permissions;
use App\Core\Shared\Schemas\Common;
use App\Core\Support\Js;
use App\Core\Validation\Schema;
use App\Core\Validation\Z;

/** packages/shared/src/schemas/superadmin.ts e database.ts (planos ficam no módulo Plans). */
final class Schemas
{
    public const SLUG_RE = '/^[a-z0-9](?:[a-z0-9-]{1,46}[a-z0-9])$/D';

    public const PLATFORM_ROLE_LABEL = ['NONE' => '—', 'SUPPORT' => 'Suporte', 'SUPER_ADMIN' => 'Super Admin'];

    public const SUSPEND_REASONS = ['DELINQUENCY', 'ABUSE', 'CUSTOMER_REQUEST', 'OTHER'];

    public const LIMIT_KEYS = ['maxUsers', 'storageBytes', 'monitoredLawsuits', 'publicationNames'];

    public const LIMIT_LABEL = ['maxUsers' => 'Usuários', 'storageBytes' => 'Armazenamento', 'monitoredLawsuits' => 'Processos monitorados', 'publicationNames' => 'Nomes de publicação'];

    private const PROFILES = ['COLLABORATOR', 'SUPERVISED_LAWYER', 'AUTONOMOUS_LAWYER', 'COORDINATOR'];

    private static function optText(int $max): Schema
    {
        return Z::string()->trim()->max($max, "Máximo de $max caracteres.")->optional()->nullable()->transform(static fn ($v) => Js::truthy($v) ? $v : null);
    }

    private static function blankToNull(): Schema
    {
        return Z::literal('')->transform(static fn () => null);
    }

    public static function tenantCreate(): Schema
    {
        return Z::object([
            'name' => Z::string()->trim()->min(2, 'Informe o nome (mín. 2 caracteres).')->max(120),
            'slug' => Z::string()->trim()->regex(self::SLUG_RE, 'Use letras minúsculas, números e hífen (3 a 48 caracteres).')->optional()->nullable()->or(self::blankToNull()),
            'document' => Common::cpfCnpj(),
            'email' => Common::email()->optional()->nullable()->or(self::blankToNull()),
            'phone' => self::optText(20),
            'planCode' => Z::string()->min(1, 'Selecione um plano.'),
            'cycle' => Z::enum(['MONTHLY', 'YEARLY'])->default('MONTHLY'),
            'initialState' => Z::object([
                'mode' => Z::enum(['TRIAL', 'COMPLIMENTARY', 'PAID'])->default('TRIAL'),
                'trialDays' => Z::coerceNumber()->int()->min(1, 'Mínimo 1 dia.')->max(365, 'Máximo 365 dias.')->optional()->nullable(),
            ]),
            'owner' => Z::object([
                'mode' => Z::enum(['EXISTING', 'INVITE']),
                'userId' => Z::string()->optional()->nullable(),
                'email' => Z::string()->trim()->toLowerCase()->optional()->nullable(),
                'name' => Z::string()->trim()->optional()->nullable(),
            ]),
            'internalNotes' => self::optText(2000),
        ])->superRefine(static function ($v, $ctx) {
            if ($v['initialState']['mode'] === 'PAID' && ! Js::truthy($v['document'] ?? null)) {
                $ctx->addIssue(['path' => ['document'], 'message' => 'Informe o CPF/CNPJ para emitir a cobrança.']);
            }
            $owner = $v['owner'];
            if ($owner['mode'] === 'EXISTING' && ! Js::truthy($owner['userId'] ?? null) && ! Js::truthy($owner['email'] ?? null)) {
                $ctx->addIssue(['path' => ['owner', 'email'], 'message' => 'Selecione o titular.']);
            }
            if ($owner['mode'] === 'INVITE') {
                if (! Js::truthy($owner['name'] ?? null) || Js::length($owner['name']) < 2) { // `.length` do JS (UTF-16)
                    $ctx->addIssue(['path' => ['owner', 'name'], 'message' => 'Informe o nome do titular.']);
                }
                if (! Js::truthy($owner['email'] ?? null) || ! preg_match('/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/D', $owner['email'])) {
                    $ctx->addIssue(['path' => ['owner', 'email'], 'message' => 'E-mail inválido.']);
                }
            }
        });
    }

    public static function tenantUpdate(): Schema
    {
        $address = Z::object([
            'type' => self::optText(30), 'postalCode' => self::optText(9), 'street' => self::optText(200), 'number' => self::optText(20),
            'complement' => self::optText(100), 'district' => self::optText(100), 'city' => self::optText(100), 'state' => self::optText(2), 'country' => self::optText(60),
        ])->partial();

        return Z::object([
            'name' => Z::string()->trim()->min(2, 'Informe o nome (mín. 2 caracteres).')->max(120)->optional(),
            'slug' => Z::string()->trim()->regex(self::SLUG_RE, 'Use letras minúsculas, números e hífen (3 a 48 caracteres).')->optional(),
            'document' => Common::cpfCnpj(),
            'oabNumber' => self::optText(40),
            'ccm' => self::optText(40),
            'email' => Common::email()->optional()->nullable()->or(self::blankToNull()),
            'phone' => self::optText(40),
            'website' => self::optText(200),
            'address' => $address->optional()->nullable(),
            'timezone' => Z::string()->optional(),
            'internalNotes' => self::optText(2000),
        ]);
    }

    public static function suspend(): Schema
    {
        return Z::object(['reason' => Z::enum(self::SUSPEND_REASONS), 'detail' => self::optText(1000), 'notify' => Z::boolean()->default(true)]);
    }

    public static function reactivate(): Schema
    {
        return Z::object([
            'graceDays' => Z::coerceNumber()->int()->min(0)->max(60)->optional()->nullable(),
            'planCode' => Z::string()->optional()->nullable(),
            'cycle' => Z::enum(['MONTHLY', 'YEARLY'])->optional()->nullable(),
        ]);
    }

    public static function trialEnd(): Schema
    {
        return Z::object(['reason' => Z::string()->max(500)->optional()->nullable()]);
    }

    public static function trialExtension(): Schema
    {
        return Z::object(['days' => Z::coerceNumber()->int()->min(1, 'Mínimo 1 dia.')->max(90, 'Máximo 90 dias.'), 'reason' => self::optText(500)]);
    }

    public static function tenantLimits(): Schema
    {
        $shape = [];
        foreach (self::LIMIT_KEYS as $key) {
            $shape[$key] = Z::object(['value' => Z::coerceNumber()->min(0), 'expiresAt' => Common::optIsoDate()])->nullable()->optional();
        }

        return Z::object(['limits' => Z::object($shape), 'reason' => self::optText(500)]);
    }

    public static function transferOwnership(): Schema
    {
        return Z::object(['newOwnerUserId' => Z::string()->min(1, 'Selecione o novo titular.')]);
    }

    public static function memberAdd(): Schema
    {
        return Z::object([
            'email' => Common::email(),
            'name' => self::optText(120),
            'profile' => Z::enum(self::PROFILES)->default('COLLABORATOR'),
            'isAdmin' => Z::boolean()->default(false),
            'canAccessFinancial' => Z::boolean()->default(false),
            'canAccessHonoraries' => Z::boolean()->default(false),
            'exceedLimit' => Z::boolean()->default(false),
        ]);
    }

    public static function memberUpdate(): Schema
    {
        return Z::object([
            'profile' => Z::enum(self::PROFILES)->optional(),
            'isAdmin' => Z::boolean()->optional(),
            'canAccessFinancial' => Z::boolean()->optional(),
            'canAccessHonoraries' => Z::boolean()->optional(),
            'status' => Z::enum(['ACTIVE', 'INACTIVE'])->optional(),
        ]);
    }

    public static function tenantDelete(): Schema
    {
        return Z::object([
            'confirmName' => Z::string()->min(1, 'Digite o nome do escritório.'),
            'reason' => Z::string()->trim()->min(10, 'Informe o motivo (mín. 10 caracteres).')->max(500),
            'skipExport' => Z::boolean()->default(false),
        ]);
    }

    public static function impersonate(): Schema
    {
        return Z::object([
            'mode' => Z::enum(['READ_WRITE', 'READ_ONLY'])->default('READ_WRITE'),
            'reason' => Z::string()->trim()->min(10, 'Informe o motivo (mín. 10 caracteres).')->max(500),
            'minutes' => Z::coerceNumber()->int()->min(5)->max(120)->default(60),
            'targetUserId' => Z::string()->optional()->nullable(),
        ]);
    }

    public static function exportRequest(): Schema
    {
        return Z::object(['includeFiles' => Z::boolean()->default(true)]);
    }

    public static function userUpdate(): Schema
    {
        return Z::object([
            'name' => Z::string()->trim()->min(2, 'Informe o nome.')->max(120)->optional(),
            'email' => Common::email()->optional(),
            'isActive' => Z::boolean()->optional(),
        ]);
    }

    public static function passwordResetDelivery(): Schema
    {
        return Z::object(['delivery' => Z::enum(['EMAIL', 'LINK'])->default('EMAIL')]);
    }

    public static function revokeSessions(): Schema
    {
        return Z::object(['sessionId' => Z::string()->optional()->nullable()]);
    }

    private static function platformAreas(): Schema
    {
        return Z::array(Z::enum(Permissions::PLATFORM_AREAS))
            ->min(1, 'Selecione ao menos uma área.')->max(count(Permissions::PLATFORM_AREAS))
            ->refine(static fn ($a) => count(array_unique($a)) === count($a), 'Não repita áreas de acesso.');
    }

    public static function adminGrant(): Schema
    {
        return Z::object([
            'email' => Common::email(), 'name' => self::optText(120),
            'role' => Z::enum(['SUPER_ADMIN', 'SUPPORT'])->default('SUPER_ADMIN'),
            'platformAreas' => self::platformAreas()->default(Permissions::PLATFORM_AREAS),
        ]);
    }

    public static function adminRole(): Schema
    {
        return Z::object(['role' => Z::enum(['SUPER_ADMIN', 'SUPPORT']), 'platformAreas' => self::platformAreas()->optional()]);
    }

    public static function featureFlagCreate(): Schema
    {
        return Z::object([
            'key' => Z::string()->trim()->regex('/^[a-zA-Z0-9]+(\.[a-zA-Z0-9_]+)*$/D', 'Chave inválida (ex.: modulo.recurso).'),
            'description' => self::optText(200),
            'enabledGlobal' => Z::boolean()->default(false),
        ]);
    }

    public static function featureFlagUpdate(): Schema
    {
        return Z::object(['description' => self::optText(200), 'enabledGlobal' => Z::boolean()->optional()]);
    }

    public static function featureFlagOverride(): Schema
    {
        return Z::object(['enabled' => Z::boolean()->nullable()]);
    }

    public static function settingValue(): Schema
    {
        return Z::object(['value' => Z::any()]);
    }

    public static function smtpSettings(): Schema
    {
        return Z::object([
            'host' => Z::string()->trim()->min(1, 'Informe o servidor SMTP.'),
            'port' => Z::coerceNumber()->int()->min(1)->max(65535)->default(587),
            'security' => Z::enum(['STARTTLS', 'TLS', 'NONE'])->default('STARTTLS'),
            'user' => self::optText(200),
            'password' => self::optText(300),
            'fromName' => Z::string()->trim()->min(1)->default('Orvya'),
            'fromEmail' => Common::email(),
        ]);
    }

    public static function smtpTest(): Schema
    {
        return Z::object(['to' => Common::email()]);
    }

    public static function storageS3Settings(): Schema
    {
        return Z::object([
            'endpoint' => Z::string()->trim()->max(300)->optional()->nullable()
                ->transform(static fn ($v) => Js::truthy($v) ? preg_replace('#/+$#D', '', $v) : null)
                ->refine(static fn ($v) => ! Js::truthy($v) || preg_match('#^https?://[^\s/]+(/\S*)?$#iD', $v), 'URL inválida (ex.: https://s3.sa-east-1.amazonaws.com).'),
            'region' => Z::string()->trim()->min(1, 'Informe a região.')->max(50)->regex('/^[a-z0-9-]+$/D', 'Região inválida (ex.: sa-east-1).'),
            'bucket' => Z::string()->trim()->min(3, 'Informe o bucket.')->max(63)->regex('/^[a-z0-9][a-z0-9.-]*[a-z0-9]$/D', 'Nome de bucket inválido.'),
            'accessKeyId' => Z::string()->trim()->min(3, 'Informe o Access Key ID.')->max(128),
            'secretAccessKey' => Z::string()->trim()->max(256)->optional()->nullable(),
            'forcePathStyle' => Z::boolean()->default(false),
            'copyExisting' => Z::boolean()->default(true),
        ]);
    }

    public static function googleLoginSettings(): Schema
    {
        return Z::object([
            'enabled' => Z::boolean(),
            'clientId' => Z::string()->trim()->max(300)->regex('/^[\w.-]+\.apps\.googleusercontent\.com$/D', 'O Client ID termina em .apps.googleusercontent.com.'),
            'clientSecret' => Z::string()->trim()->max(300)->optional()->nullable(),
        ]);
    }

    public static function googleMapsSettings(): Schema
    {
        return Z::object([
            'enabled' => Z::boolean(),
            'apiKey' => Z::string()->trim()->max(200)->optional()->nullable(),
            'geocoding' => Z::boolean()->default(true),
            'staticMaps' => Z::boolean()->default(true),
        ])->refine(static fn ($v) => ! $v['enabled'] || $v['geocoding'] || $v['staticMaps'], ['path' => ['geocoding'], 'message' => 'Ligue ao menos um recurso.']);
    }

    public static function asaasPlatform(): Schema
    {
        return Z::object([
            'environment' => Z::enum(['SANDBOX', 'PRODUCTION']),
            'apiKey' => Z::string()->trim()->min(10, 'Informe a chave de API.')->max(300)->optional()->or(Z::literal('')),
            'webhookToken' => Z::string()->trim()->min(32, 'Mínimo 32 caracteres.')->max(255)
                ->refine(static fn ($v) => ! preg_match('/\s/', $v), 'Sem espaços.')
                ->optional()->nullable()->or(self::blankToNull()),
        ]);
    }

    /** core/app-version.ts */
    public static function appVersion(): Schema
    {
        return Z::object(['version' => Z::string()->trim()->min(1, 'Informe a versão.')->max(32, 'Use no máximo 32 caracteres.')->regex('/^[0-9A-Za-z][0-9A-Za-z.-]*$/D', 'Use apenas letras, números, ponto ou hífen (compatíveis com tags de imagem).')]);
    }

    // ---------------- database.ts
    private static function login(): Schema
    {
        return Z::string()->trim()->min(1)->max(63)->regex('/^[a-zA-Z_][a-zA-Z0-9_]*$/D', 'Use letras, números e sublinhado.');
    }

    public static function databaseConnection(): Schema
    {
        return Z::object([
            'name' => Z::string()->trim()->min(2)->max(80),
            'engine' => Z::enum(['RDS_POSTGRES', 'AURORA_POSTGRES', 'POSTGRES']),
            'host' => Z::string()->trim()->min(1)->max(253)->toLowerCase()->refine(static fn ($v) => preg_match('/^[a-z0-9](?:[a-z0-9.-]*[a-z0-9])?$/D', $v) === 1, 'Informe apenas o endereço do servidor, sem https:// ou portas.'),
            'port' => Z::coerceNumber()->int()->min(1)->max(65535)->default(5432),
            'database' => Z::string()->trim()->min(1)->max(63)->regex('/^[a-zA-Z_][a-zA-Z0-9_-]*$/D', 'Nome de banco inválido.'),
            'sslMode' => Z::enum(['verify-full', 'require', 'disable'])->default('verify-full'),
            'caCertificate' => Z::string()->max(300000)->optional(),
            'appUser' => self::login()->default('orvya_app'),
            'appPassword' => Z::string()->max(1024)->optional(),
            'adminUser' => self::login()->default('orvya_admin'),
            'adminPassword' => Z::string()->max(1024)->optional(),
            'ownerUser' => self::login()->optional()->or(Z::literal('')),
            'ownerPassword' => Z::string()->max(1024)->optional(),
        ])->strict()->superRefine(static function ($v, $ctx) {
            if ($v['engine'] !== 'POSTGRES' && ! preg_match('/\.rds\.amazonaws\.com(?:\.cn)?$/D', $v['host'])) {
                $ctx->addIssue(['path' => ['host'], 'message' => 'Informe o endpoint do Amazon RDS ou Aurora.']);
            }
            if ($v['engine'] !== 'POSTGRES' && $v['sslMode'] === 'disable') {
                $ctx->addIssue(['path' => ['sslMode'], 'message' => 'Conexões Amazon RDS e Aurora exigem TLS.']);
            }
            if ($v['appUser'] === $v['adminUser']) {
                $ctx->addIssue(['path' => ['adminUser'], 'message' => 'Use usuários diferentes para a aplicação e a administração.']);
            }
            if (Js::truthy($v['caCertificate'] ?? null) && ! preg_match('#^(?:\s*-----BEGIN CERTIFICATE-----[A-Za-z0-9+/=\r\n]+-----END CERTIFICATE-----\s*)+$#D', $v['caCertificate'])) {
                $ctx->addIssue(['path' => ['caCertificate'], 'message' => 'Informe os certificados de autoridade no formato PEM.']);
            }
        });
    }

    public static function databaseCredentialRemoval(): Schema
    {
        return Z::object(['credentials' => Z::array(Z::enum(['app', 'admin', 'owner']))->min(1)])->strict();
    }

    public static function databaseTransfer(): Schema
    {
        return Z::object(['mode' => Z::enum(['COPY_AND_SWITCH', 'SWITCH']), 'confirmName' => Z::string()->min(1)->max(80), 'backupConfirmed' => Z::literal(true)])->strict();
    }
}
