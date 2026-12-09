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
 * Celular: opcional no cadastro desde 12/2026 (`phone` em signup, googleSignup e no cadastro pela Apple), sem
 * confirmação por SMS. O campo sempre foi opcional aqui, para manter o contrato dos schemas originais
 * (tests/Fixtures/zod-parity); a exigência que existia no AuthService/GoogleAuthService/AppleAuthService saiu. Quem
 * envia o campo continua tendo o formato de celular validado.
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

    public static function forgotPassword(): Schema
    {
        return Z::object(['email' => Common::email()]);
    }

    /** Recuperação pela tela: o token do pedido (devolvido por forgot-password) e o código do e-mail. */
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

    /** Celular da conta em Meu perfil. */
    public static function phoneUpdate(): Schema
    {
        return Z::object(['phone' => self::mobilePhone()]);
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

    /** "Qual é o tamanho da sua carteira de processos?", no cadastro (packages/shared, SIGNUP_PROCESS_VOLUME_LABELS). */
    public const SIGNUP_PROCESS_VOLUMES = ['UP_TO_50', 'FROM_51_TO_150', 'FROM_151_TO_400', 'FROM_401_TO_1500', 'OVER_1500', 'ADVISORY', 'STUDENT', 'OUTSIDE_LAW'];

    public const SIGNUP_PROCESS_VOLUME_LABELS = [
        'UP_TO_50' => 'Até 50 processos', 'FROM_51_TO_150' => 'De 51 a 150 processos', 'FROM_151_TO_400' => 'De 151 a 400 processos',
        'FROM_401_TO_1500' => 'De 401 a 1.500 processos', 'OVER_1500' => 'Mais de 1.500 processos', 'ADVISORY' => 'Só faço consultoria, sem processos',
        'STUDENT' => 'Ainda estou na faculdade de Direito', 'OUTSIDE_LAW' => 'Não trabalho com Direito',
    ];

    /** Objetivo escolhido na configuração inicial (packages/shared, SIGNUP_GOAL_LABELS). */
    public const SIGNUP_GOALS = ['PUBLICATIONS', 'MATTERS', 'FINANCIAL', 'TASKS'];

    /** Resposta opcional: o cadastro de uma tela antiga, sem a pergunta, continua aceito. */
    public static function signupProcessVolume(): Schema
    {
        return Z::enum(self::SIGNUP_PROCESS_VOLUMES, 'Escolha uma das opções.')->optional();
    }

    /** `PUT /me/signup-goal`. */
    public static function signupGoal(): Schema
    {
        return Z::object(['goal' => Z::enum(self::SIGNUP_GOALS, 'Escolha um dos objetivos.')]);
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
        return self::signupDetails()->extend(['attribution' => self::signupAttribution()->optional(), 'origin' => self::signupOrigin(), 'processVolume' => self::signupProcessVolume()]);
    }

    public static function signupChallenge(): Schema
    {
        return Z::object(['token' => Z::string()->min(32)->max(128)]);
    }

    /** `remember`: só o app do iPhone envia, para a sessão longa ("Lembrar de mim"); sem valor padrão, como no zod. */
    public static function signupVerify(): Schema
    {
        return self::signupChallenge()->extend(['code' => Z::string()->regex('/^\d{6}$/D', 'Informe o código de seis dígitos.'), 'remember' => Z::boolean()->optional()]);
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
            // Android: o retorno vai para `orvya://auth/google` com um código de uso único (PKCE do próprio app).
            'app' => Z::enum(['android'])->optional(),
            'challenge' => Z::string()->max(128)->optional(),
        ]);
    }

    /** Troca de código PKCE no retorno da Custom Tab do Android. */
    public static function googleAppExchange(): Schema
    {
        return Z::object([
            'code' => Z::string()->min(1)->max(128),
            'verifier' => Z::string()->min(43)->max(128),
        ]);
    }

    /** App do iPhone: ID token emitido pelo Google para o cliente iOS. */
    public static function googleAppToken(): Schema
    {
        return Z::object(['idToken' => Z::string()->min(1)->max(8192)]);
    }

    /** Iniciar sessão com a Apple (app do iPhone): identity token emitido para o bundle do app. */
    public static function appleToken(): Schema
    {
        return Z::object(['identityToken' => Z::string()->min(1)->max(8192)]);
    }

    /** Iniciar sessão com a Apple no navegador: identity token do Services ID e a caixa "Manter conectado". */
    public static function appleWebToken(): Schema
    {
        return Z::object([
            'identityToken' => Z::string()->min(1)->max(8192),
            'remember' => Z::boolean()->default(false),
        ]);
    }

    /** Cadastrar com a Apple no navegador: identity token do Services ID e o nome que a Apple entrega só na primeira vez. */
    public static function appleSignupStart(): Schema
    {
        return Z::object([
            'identityToken' => Z::string()->min(1)->max(8192),
            'name' => Z::string()->trim()->max(120)->optional(),
        ]);
    }

    /** Conectar o ID Apple em Meu perfil: identity token, authorization code (revogação) e a senha atual. */
    public static function appleLink(): Schema
    {
        return Z::object([
            'identityToken' => Z::string()->min(1)->max(8192),
            'authorizationCode' => Z::string()->max(2048)->optional(),
            'password' => Z::string()->min(1, 'Informe sua senha atual.')->max(200),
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
        return self::googleSignupDetails()->extend(['attribution' => self::signupAttribution()->optional(), 'origin' => self::signupOrigin(), 'processVolume' => self::signupProcessVolume()]);
    }

    /**
     * Última etapa do cadastro pelo Google ou pela Apple no app do iPhone: os campos do web e a identidade cifrada que o
     * app recebeu no início (`signupToken`), no lugar do cookie.
     */
    public static function appProviderSignup(): Schema
    {
        return self::googleSignup()->extend(['signupToken' => Z::string()->min(1)->max(4096)]);
    }
}
