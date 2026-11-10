<?php

namespace App\Modules\Install;

use App\Core\Shared\Password;
use App\Core\Shared\Schemas\Auth;
use App\Core\Shared\Validators;
use App\Core\Support\Js;
use App\Core\Validation\Schema;
use App\Core\Validation\Z;

/** Validação do assistente de instalação (install.service.ts e install.controller.ts). */
final class Schemas
{
    public static function step1(): Schema
    {
        return Z::object([
            'gender' => Auth::userGender(),
            'name' => Z::string()->trim()->min(2, 'Informe seu nome.')->max(120),
            'email' => Z::string()->trim()->toLowerCase()->email('E-mail inválido.'),
            'password' => Z::string(),
            'passwordConfirm' => Z::string(),
        ])->superRefine(static function ($v, $ctx) {
            $problem = Password::passwordProblem($v['password'], $v['email']);
            if ($problem) {
                $ctx->addIssue(['code' => 'custom', 'path' => ['password'], 'message' => $problem]);
            }
            if ($v['password'] !== $v['passwordConfirm']) {
                $ctx->addIssue(['code' => 'custom', 'path' => ['passwordConfirm'], 'message' => 'As senhas não conferem.']);
            }
        });
    }

    public static function step2(): Schema
    {
        return Z::object([
            'name' => Z::string()->trim()->min(2, 'Informe o nome do escritório.')->max(120),
            'document' => Z::string()->optional()->nullable()->refine(static fn ($v) => ! Js::truthy($v) || Validators::isValidCpfCnpj($v), 'CPF/CNPJ inválido.'),
            'planCode' => Z::string()->min(1, 'Selecione um plano.'),
            'cycle' => Z::enum(['MONTHLY', 'YEARLY'])->default('MONTHLY'),
            'complimentary' => Z::boolean()->default(true),
        ]);
    }

    public static function step3(): Schema
    {
        return Z::object([
            'canAccessFinancial' => Z::boolean()->default(true),
            'canAccessHonoraries' => Z::boolean()->default(true),
        ]);
    }

    public static function smtp(): Schema
    {
        return Z::object([
            'skip' => Z::boolean()->default(false),
            'host' => Z::string()->optional(),
            'port' => Z::coerceNumber()->int()->min(1)->max(65535)->default(587),
            'security' => Z::enum(['STARTTLS', 'TLS', 'NONE'])->default('STARTTLS'),
            'user' => Z::string()->optional(),
            'password' => Z::string()->optional(),
            'fromName' => Z::string()->default('Orvya'),
            'fromEmail' => Z::string()->optional(),
        ]);
    }

    public static function step4(): Schema
    {
        return Z::object([
            'appUrl' => Z::string()->url('URL inválida.'),
            'smtp' => self::smtp(),
            'asaas' => Z::object([
                'environment' => Z::enum(['NONE', 'SANDBOX', 'PRODUCTION'])->default('NONE'),
                'apiKey' => Z::string()->optional(),
                'registerWebhook' => Z::boolean()->default(true),
            ]),
        ])->superRefine(static function ($v, $ctx) {
            $parts = parse_url($v['appUrl']);
            if (! is_array($parts) || ! isset($parts['scheme'])) {
                $ctx->addIssue(['code' => 'custom', 'path' => ['appUrl'], 'message' => 'URL inválida.']);
            } else {
                $scheme = strtolower((string) $parts['scheme']);
                $host = strtolower((string) ($parts['host'] ?? ''));
                if ($scheme !== 'https' && ! ($scheme === 'http' && in_array($host, ['localhost', '127.0.0.1'], true))) {
                    $ctx->addIssue(['code' => 'custom', 'path' => ['appUrl'], 'message' => 'Use https (exceto localhost).']);
                }
            }
            if (! $v['smtp']['skip'] && ! config('orvya.smtp.host')) {
                if (! Js::truthy($v['smtp']['host'] ?? null)) {
                    $ctx->addIssue(['code' => 'custom', 'path' => ['smtp', 'host'], 'message' => 'Informe o servidor SMTP.']);
                }
                if (! Js::truthy($v['smtp']['fromEmail'] ?? null) || ! preg_match('/^[^@\s]+@[^@\s]+$/uD', $v['smtp']['fromEmail'])) {
                    $ctx->addIssue(['code' => 'custom', 'path' => ['smtp', 'fromEmail'], 'message' => 'E-mail do remetente inválido.']);
                }
            }
            if ($v['asaas']['environment'] !== 'NONE' && ! config('orvya.asaas.api_key') && ! Js::truthy($v['asaas']['apiKey'] ?? null)) {
                $ctx->addIssue(['code' => 'custom', 'path' => ['asaas', 'apiKey'], 'message' => 'Informe a chave de API.']);
            }
        });
    }

    public static function install(): Schema
    {
        return Z::object(['admin' => self::step1(), 'tenant' => self::step2(), 'membership' => self::step3(), 'settings' => self::step4()]);
    }

    public static function forStep(int|float $step): ?Schema
    {
        return match ($step) {
            1 => self::step1(),
            2 => self::step2(),
            3 => self::step3(),
            4 => self::step4(),
            default => null,
        };
    }

    public static function verifyToken(): Schema
    {
        return Z::object(['token' => Z::string()->min(1, 'Informe o token.')]);
    }

    public static function validate(): Schema
    {
        return Z::object(['step' => Z::number()->int(), 'data' => Z::unknown()]);
    }

    public static function smtpTest(): Schema
    {
        return Z::object(['smtp' => Z::unknown(), 'to' => Z::string()->email('E-mail inválido.')]);
    }

    public static function asaasTest(): Schema
    {
        return Z::object(['environment' => Z::enum(['SANDBOX', 'PRODUCTION']), 'apiKey' => Z::string()->optional()]);
    }
}
