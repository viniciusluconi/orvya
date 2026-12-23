<?php

namespace App\Core\Shared\Schemas;

use App\Core\Shared\Enums;
use App\Core\Shared\Validators;
use App\Core\Support\Js;
use App\Core\Validation\Schema;
use App\Core\Validation\Z;
use DateTimeZone;

/** Administração do escritório e Meu perfil (packages/shared/src/schemas/office.ts). */
class Office
{
    public const NOTIFICATION_CHANNEL_OPTIONS = ['EMAIL_AND_ALERTS', 'ALERTS_ONLY', 'NONE'];

    /** Fusos exibidos no seletor da aba Agenda (Meu perfil). */
    public const TIMEZONE_OPTIONS = [
        ['value' => 'America/Sao_Paulo', 'label' => 'São Paulo, Sul e Sudeste do Brasil (BA, GO, DF, MG, ES)'],
        ['value' => 'America/Fortaleza', 'label' => 'Fortaleza, Nordeste do Brasil (MA, PI, CE, RN, PB)'],
        ['value' => 'America/Recife', 'label' => 'Recife (PE)'],
        ['value' => 'America/Maceio', 'label' => 'Maceió (AL, SE)'],
        ['value' => 'America/Belem', 'label' => 'Belém (PA, AP)'],
        ['value' => 'America/Araguaina', 'label' => 'Araguaína (TO)'],
        ['value' => 'America/Cuiaba', 'label' => 'Cuiabá (MT)'],
        ['value' => 'America/Campo_Grande', 'label' => 'Campo Grande (MS)'],
        ['value' => 'America/Manaus', 'label' => 'Manaus (AM)'],
        ['value' => 'America/Porto_Velho', 'label' => 'Porto Velho (RO)'],
        ['value' => 'America/Boa_Vista', 'label' => 'Boa Vista (RR)'],
        ['value' => 'America/Rio_Branco', 'label' => 'Rio Branco (AC)'],
        ['value' => 'America/Noronha', 'label' => 'Fernando de Noronha'],
    ];

    private static function required(): Schema
    {
        return Z::string()->trim()->min(1, 'Obrigatório');
    }

    public static function address(): Schema
    {
        return Z::object([
            'type' => Z::string()->default('BUSINESS'),
            'zipCode' => self::required(),
            'street' => self::required(),
            'number' => self::required(),
            'district' => self::required(),
            'complement' => Common::optStr(),
            'city' => self::required(),
            'state' => self::required(),
            'country' => Z::string()->trim()->min(1, 'Obrigatório')->default('Brasil'),
        ]);
    }

    public static function office(): Schema
    {
        return Z::object([
            'name' => Z::string('Obrigatório')->trim()->min(2, 'Obrigatório'),
            'document' => Common::cpfCnpj(),
            'oabNumber' => Common::optStr(),
            'ccm' => Common::optStr(),
            'email' => Z::string()->trim()->toLowerCase()->email('E-mail inválido.')->optional()->nullable()->or(Z::literal('')->transform(static fn () => null)),
            'phone' => Common::optStr(),
            'website' => Common::optStr(),
            'address' => self::address()->nullable()->optional(),
            'practiceAreas' => Z::array(Z::string()->trim()->min(1))->max(30)->default([]),
            // Suspensão de 20/12 a 20/01 (CPC, art. 220) nas sugestões de prazo; ausente, fica como está.
            'deadlineRecessSuspension' => Z::boolean()->optional(),
            // Dias "Aguardando o cliente" no atendimento até avisar o responsável; ausente, fica como está.
            'consultationWaitDays' => Z::coerceNumber()->int('Informe um número inteiro')->min(1, 'Mínimo de 1 dia')->max(90, 'Máximo de 90 dias')->optional(),
        ]);
    }

    /** Configurações › Escritório › Peças e assinaturas: os dados que a base jurídica do Assistente usa nas peças. */
    public static function officeLegal(): Schema
    {
        return Z::object([
            'legalName' => Common::optStr(),
            'piecesCity' => Common::optStr(),
            'legalProfile' => self::legalProfile(),
        ]);
    }

    /** Signatários, regra de assinatura, preposto padrão e conta para alvará (bloco 0.1 da base jurídica do Assistente). */
    public static function legalProfile(): Schema
    {
        $text = static fn (int $max) => Z::string()->trim()->max($max, 'Texto muito longo')->default('');

        return Z::object([
            'signers' => Z::array(Z::object([
                'name' => Z::string('Obrigatório')->trim()->min(2, 'Informe o nome')->max(200, 'Texto muito longo'),
                'oab' => $text(60),
                'signs' => Z::enum(['ALL', 'WHEN_INDICATED'])->default('ALL'),
            ]))->max(10, 'No máximo 10 signatários')->default([]),
            'signatureRule' => $text(300),
            'proxyLetterSigner' => $text(200),
            'defaultProxy' => Z::object(['name' => $text(200), 'cpf' => Z::string()->trim()->default('')
                ->refine(static fn ($v) => $v === '' || Validators::isValidCpfCnpj($v), 'CPF inválido.')])->default([]),
            'payoutAccount' => Z::object([
                'bank' => $text(120), 'agency' => $text(30), 'account' => $text(40), 'beneficiary' => $text(200),
                'document' => Z::string()->trim()->default('')->refine(static fn ($v) => $v === '' || Validators::isValidCpfCnpj($v), 'CPF/CNPJ inválido.'),
            ])->default([]),
        ]);
    }

    public static function taxRule(): Schema
    {
        // Campo em branco viraria 0 no coerce; o imposto de 0% tem de ser digitado.
        $filled = static fn (Schema $number) => Z::preprocess(static fn ($v) => $v === null || (is_string($v) && Js::trim($v) === '') ? Z::undefined() : $v, $number);

        return Z::object([
            'name' => self::required(),
            'pct' => $filled(Z::coerceNumber('Obrigatório')->min(0, 'Valor inválido')->max(100, 'Valor inválido')),
            'minRetention' => $filled(Z::coerceNumber('Obrigatório')->min(0, 'Valor inválido')),
        ]);
    }

    public static function billingSettings(): Schema
    {
        return Z::object([
            'nextInvoiceNumber' => Z::coerceNumber('Obrigatório')->int('Número inválido')->min(1, 'Número inválido')->max(2147483646, 'Informe um número de até 2.147.483.646'),
            'serviceType' => Common::optStr(),
            'notes' => Z::string()->trim()->max(2000, 'Máximo de 2000 caracteres')->optional()->nullable()->transform(static fn ($v) => Js::truthy($v) ? $v : null),
            'taxes' => Z::array(self::taxRule())->max(10)->default([]),
            'simplesNacional' => Z::boolean()->default(false),
        ]);
    }

    public static function memberFlags(): Schema
    {
        return Z::object([
            'isAdmin' => Z::boolean()->default(false),
            'canAccessFinancial' => Z::boolean()->default(false),
            'canAccessHonoraries' => Z::boolean()->default(false),
        ]);
    }

    public static function inviteMember(): Schema
    {
        return self::memberFlags()
            ->extend([
                'name' => Z::string('Obrigatório')->trim()->min(2, 'Informe o nome.'),
                'email' => Common::email(),
                'profile' => Z::enum(Enums::ACCESS_PROFILES, 'Selecione o perfil de acesso'),
            ])
            ->refine(static fn ($v) => ! ($v['profile'] === 'COLLABORATOR' && $v['isAdmin']), ['path' => ['isAdmin'], 'message' => 'O perfil Colaborador não pode ser administrador.']);
    }

    public static function updateMember(): Schema
    {
        return Z::object([
            'profile' => Z::enum(Enums::ACCESS_PROFILES)->optional(),
            'isAdmin' => Z::boolean()->optional(),
            'canAccessFinancial' => Z::boolean()->optional(),
            'canAccessHonoraries' => Z::boolean()->optional(),
            'status' => Z::enum(['ACTIVE', 'INACTIVE'])->optional(),
            // Com `status` INACTIVE: a pessoa que recebe as atividades em aberto de quem é desativado.
            'transferTo' => Z::string()->optional(),
        ]);
    }

    public static function membersQuery(): Schema
    {
        return Z::object([
            'q' => Z::string()->optional(),
            'activeOnly' => Z::union([Z::boolean(), Z::string()])->optional()->transform(static fn ($v) => $v === true || $v === 'true' || $v === '1'),
        ]);
    }

    public static function portalClient(): Schema
    {
        return Z::object([
            'contactId' => Z::string('Obrigatório')->min(1, 'Obrigatório'),
            'email' => Common::email(),
        ]);
    }

    public static function portalClientUpdate(): Schema
    {
        return Z::object(['status' => Z::enum(['ACTIVE', 'INACTIVE'])]);
    }

    public static function team(): Schema
    {
        return Z::object([
            'name' => Z::string('Obrigatório')->trim()->min(1, 'Obrigatório')->max(80, 'Máximo de 80 caracteres'),
            'memberIds' => Z::array(Z::string()->min(1))->min(1, 'Adicione pelo menos uma pessoa'),
        ]);
    }

    public static function maintenanceConfirm(): Schema
    {
        return Z::object([
            'confirm' => Z::string('Digite o nome do escritório para confirmar')->trim()->min(1, 'Digite o nome do escritório para confirmar'),
        ]);
    }

    public static function profile(): Schema
    {
        return Z::object([
            'name' => Z::string('Obrigatório')->trim()->min(2, 'Informe seu nome.')->max(120),
            'nickname' => Z::string()->trim()->max(60, 'Máximo de 60 caracteres')->optional()->nullable()->transform(static fn ($v) => Js::truthy($v) ? $v : null),
        ]);
    }

    /** Nomes aceitos por `Intl.DateTimeFormat`: identificadores IANA, sem diferenciar maiúsculas. */
    public static function isValidTimeZone(string $tz): bool
    {
        // `Intl.DateTimeFormat` do Node 22 também aceita deslocamentos ±HH, ±HHMM e ±HH:MM (REV-013).
        if (preg_match('/^[+-](?:[01]\d|2[0-3])(?::?[0-5]\d)?$/D', $tz)) {
            return true;
        }
        static $names = null;
        $names ??= array_flip(array_map('strtolower', DateTimeZone::listIdentifiers(DateTimeZone::ALL_WITH_BC)));

        return isset($names[strtolower($tz)]);
    }

    /** Meu perfil › Identificação: oposição ao uso dos próprios dados na medição de anúncios. */
    public static function privacy(): Schema
    {
        return Z::object(['adMeasurementOptOut' => Z::boolean()]);
    }

    /** Aparelho do app do iPhone para as notificações push (POST /me/devices). */
    public static function pushDevice(): Schema
    {
        $ios = Z::object([
            'token' => Z::string()->trim()->regex('/^[0-9a-fA-F]{64,200}$/', 'Token do aparelho inválido')->toLowerCase(),
            'environment' => Z::enum(['production', 'sandbox']),
            'platform' => Z::literal('IOS'),
            'appVersion' => Z::string()->trim()->max(40)->nullish(),
        ]);

        $android = Z::object([
            'platform' => Z::literal('ANDROID'),
            'environment' => Z::literal('production'),
            'token' => Z::string()->trim()->regex('/^(?![a-f0-9]{64,200}$)[A-Za-z0-9:_-]{32,4096}$/iD', 'Token do aparelho inválido'),
            'appVersion' => Z::string()->trim()->max(40)->nullish(),
        ]);

        return Z::discriminatedUnion('platform', [$ios, $android]);
    }

    public static function preferences(): Schema
    {
        return Z::object([
            'timezone' => Z::string()->min(3)->refine(self::isValidTimeZone(...), 'Fuso horário inválido')->optional(),
            'notificationPrefs' => Z::record(Z::string(), Z::unknown())->optional(),
            'widgetsConfig' => Z::record(Z::string(), Z::boolean())->optional(),
        ]);
    }
}
