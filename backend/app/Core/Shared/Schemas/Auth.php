<?php

namespace App\Core\Shared\Schemas;

use App\Core\Shared\Enums;
use App\Core\Support\Js;
use App\Core\Support\Phone;
use App\Core\Validation\Schema;
use App\Core\Validation\Z;

/**
 * Validação de autenticação, cadastro e Login com Google (packages/shared/src/schemas/auth.ts).
 * O gênero do usuário foi removido (11/2026): o `gender` que um cliente antigo ainda envie é descartado como qualquer
 * chave desconhecida (objetos sem `strict()`), sem recusar o pedido.
 *
 * Celular (SMS+, 11/2026): obrigatório no cadastro (`phone` em signup e googleSignup). Aqui o campo é opcional para
 * manter o contrato dos schemas originais (tests/Fixtures/zod-parity) e a exigência fica no AuthService/GoogleAuthService;
 * o schema da SPA já o exige. `forgotPassword.channel` também é opcional (sem ele, e-mail).
 */
class Auth
{
    public const SIGNUP_SOURCE_LABELS = [
        'GOOGLE' => 'Pesquisa no Google',
        'INSTAGRAM' => 'Instagram',
        'FACEBOOK' => 'Facebook',
        'YOUTUBE' => 'YouTube',
        'LINKEDIN' => 'LinkedIn',
        'REFERRAL' => 'Indicação de amigos ou colegas',
        'WHATSAPP' => 'WhatsApp',
        'ADS' => 'Anúncios na internet',
        'EVENTS' => 'Eventos jurídicos',
        'OTHER' => 'Outros',
    ];

    /** Número da OAB (schemas/lawsuit-search.ts), usado pelas boas-vindas. */
    public static function oabNumber(): Schema
    {
        return Z::string('Obrigatório')->trim()
            ->transform(static fn ($v) => mb_strtoupper((string) preg_replace('/[.\s\/-]/u', '', (string) $v), 'UTF-8'))
            ->pipe(Z::string()->regex('/^\d{2,8}[A-Z]?$/D', 'Informe o número da OAB (ex.: 123456 ou 123456A).'));
    }

    public static function login(): Schema
    {
        return Z::object([
            'email' => Common::email(),
            'password' => Z::string()->min(1, 'Informe a senha'),
            'remember' => Z::boolean()->default(false),
        ]);
    }

    public static function loginCodeRequest(): Schema
    {
        return Z::object(['email' => Common::email()]);
    }

    public static function loginCodeVerify(): Schema
    {
        return Z::object([
            'token' => Z::string()->min(32)->max(128),
            'code' => Z::string()->regex('/^\d{6}$/D', 'Informe o código de seis dígitos.'),
            'remember' => Z::boolean()->default(false),
        ]);
    }

    public static function loginLinkVerify(): Schema
    {
        return Z::object([
            'token' => Z::string()->min(32)->max(128),
            'secret' => Z::string()->regex('/^[A-Za-z0-9_-]{43}$/D'),
            'remember' => Z::boolean()->default(false),
        ]);
    }

    public static function forgotPassword(): Schema
    {
        return Z::object(['email' => Common::email(), 'channel' => Z::enum(['EMAIL', 'SMS'])->optional()]);
    }

    /** Recuperação pela tela: o token do pedido (devolvido por forgot-password) e o código do e-mail ou do SMS. */
    public static function resetPasswordCode(): Schema
    {
        return Z::object([
            'token' => Z::string()->min(32)->max(128),
            'code' => Z::string()->regex('/^\d{6}$/D', 'Informe o código de seis dígitos.'),
            'password' => Z::string()->min(6, 'A senha deve ter pelo menos 6 caracteres.'),
        ]);
    }

    /** Celular com DDD, com ou sem máscara, +55 ou zero de operadora; sai só com os 11 dígitos. */
    public static function mobilePhone(): Schema
    {
        return Z::string('Informe seu celular.')->trim()->min(1, 'Informe seu celular.')
            ->transform(static fn ($v) => Phone::digits((string) $v))
            ->pipe(Z::string()->regex(Phone::MOBILE_PATTERN, 'Informe um celular válido com DDD, como (45) 99999-9999.'));
    }

    /** Confirmar ou trocar o celular logado; trocar um celular já confirmado pede a senha atual. */
    public static function phoneCode(): Schema
    {
        return Z::object(['phone' => self::mobilePhone(), 'password' => Z::string()->max(200)->optional()]);
    }

    public static function phoneVerify(): Schema
    {
        return Z::object(['code' => Z::string()->regex('/^\d{6}$/D', 'Informe o código de seis dígitos.')]);
    }

    public static function resetPassword(): Schema
    {
        return Z::object([
            'token' => Z::string()->min(10),
            'password' => Z::string()->min(6, 'A senha deve ter pelo menos 6 caracteres.'),
        ]);
    }

    public static function acceptInvite(): Schema
    {
        return Z::object([
            'token' => Z::string()->min(10),
            'name' => Z::string()->trim()->min(2, 'Informe seu nome.'),
            'password' => Z::string()->min(6, 'A senha deve ter pelo menos 6 caracteres.'),
        ]);
    }

    public static function changePassword(): Schema
    {
        return Z::object([
            'currentPassword' => Z::string()->min(1, 'Informe a senha atual'),
            'newPassword' => Z::string()->min(6, 'A senha deve ter pelo menos 6 caracteres.'),
            'confirm' => Z::string(),
        ])->refine(static fn ($v) => $v['newPassword'] === $v['confirm'], ['path' => ['confirm'], 'message' => 'As senhas não conferem.']);
    }

    public static function switchTenant(): Schema
    {
        return Z::object(['tenantId' => Z::string()->min(1)]);
    }

    public static function signupAttribution(): Schema
    {
        return Z::object([
            'sources' => Z::array(Z::enum(array_keys(self::SIGNUP_SOURCE_LABELS)))
                ->min(1, 'Selecione ao menos uma opção.')->max(10)
                ->transform(static fn ($sources) => array_values(array_unique($sources))),
            'other' => Z::string()->trim()->max(300, 'Use até 300 caracteres.')->default(''),
        ])->refine(static fn ($v) => ! in_array('OTHER', $v['sources'], true) || Js::length($v['other']) >= 2, ['path' => ['other'], 'message' => 'Conte como conheceu o Orvya.']);
    }

    public static function signupDetails(): Schema
    {
        return Z::object([
            'officeName' => Z::string()->trim()->max(120)->optional(),
            'name' => Z::string()->trim()->min(2, 'Informe seu nome.')->max(120),
            'email' => Common::email(),
            'phone' => self::mobilePhone()->optional(),
            'password' => Z::string()->min(6, 'A senha deve ter pelo menos 6 caracteres.')->max(200),
        ]);
    }

    /** Origem do acesso que chegou pela URL (App\Core\Shared\Origin saneia; valor inválido some, sem recusar). */
    public static function signupOrigin(): Schema
    {
        return Z::record(Z::string(), Z::any())->optional();
    }

    public static function signup(): Schema
    {
        return self::signupDetails()->extend(['attribution' => self::signupAttribution()->optional(), 'origin' => self::signupOrigin()]);
    }

    public static function signupChallenge(): Schema
    {
        return Z::object(['token' => Z::string()->min(32)->max(128)]);
    }

    public static function signupVerify(): Schema
    {
        return self::signupChallenge()->extend(['code' => Z::string()->regex('/^\d{6}$/D', 'Informe o código de seis dígitos.')]);
    }

    public static function signupResend(): Schema
    {
        return self::signupChallenge()->extend(['email' => Common::email()->optional(), 'phone' => self::mobilePhone()->optional()]);
    }

    public static function welcomeOab(): Schema
    {
        return Z::object([
            'oabNumber' => self::oabNumber(),
            'oabUf' => Z::enum(Enums::UFS, 'Selecione o estado.'),
        ]);
    }

    /** Início dos fluxos públicos (`GET /auth/google/start`). */
    public static function googleStart(): Schema
    {
        return Z::object([
            'purpose' => Z::enum(['LOGIN', 'SIGNUP', 'INVITE'])->default('LOGIN'),
            'next' => Z::string()->max(512)->optional(),
            'remember' => Z::string()->max(5)->optional(),
            'invite' => Z::string()->max(200)->optional(),
        ]);
    }

    /** Conectar ou desconectar a conta Google em Meu perfil exige a senha atual. */
    public static function googlePassword(): Schema
    {
        return Z::object(['password' => Z::string()->min(1, 'Informe sua senha atual.')->max(200)]);
    }

    /** Popup/One Tap do Google Identity Services: estado vinculado ao navegador e credencial assinada. */
    public static function googleIdentityStart(): Schema
    {
        return Z::object([
            'next' => Z::string()->max(512)->optional(),
            'remember' => Z::boolean()->default(false),
        ]);
    }

    public static function googleIdentityCredential(): Schema
    {
        return Z::object(['credential' => Z::string()->min(1)->max(16384)]);
    }

    public static function googleSignupDetails(): Schema
    {
        return Z::object([
            'officeName' => Z::string()->trim()->max(120)->optional(),
            'name' => Z::string()->trim()->min(2, 'Informe seu nome.')->max(120),
            'phone' => self::mobilePhone()->optional(),
        ]);
    }

    public static function googleSignup(): Schema
    {
        return self::googleSignupDetails()->extend(['attribution' => self::signupAttribution()->optional(), 'origin' => self::signupOrigin()]);
    }
}
