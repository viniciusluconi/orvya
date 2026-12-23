<?php

namespace App\Modules\Contacts;

use App\Core\Shared\Schemas\Common;
use App\Core\Shared\Validators;
use App\Core\Support\Js;
use App\Core\Validation\Schema;
use App\Core\Validation\Z;

/** Validação do módulo de contatos (packages/shared/src/schemas/contacts.ts). */
final class Schemas
{
    public const CONTACT_NOTIFICATION_TYPES = ['MOVEMENTS', 'HEARINGS', 'BILLS'];

    public const CONTACT_PHONE_TYPE_LABEL = [
        'MOBILE_BUSINESS' => 'Celular comercial', 'PHONE_BUSINESS' => 'Telefone comercial', 'FAX' => 'Fax',
        'MOBILE_PERSONAL' => 'Celular pessoal', 'PHONE_PERSONAL' => 'Telefone pessoal', 'WHATSAPP' => 'WhatsApp', 'OTHER' => 'Outro',
    ];

    /** Tratamento por extenso (CONTACT_TREATMENT_LABEL de packages/shared/src/schemas/contacts.ts), usado nos modelos. */
    public const CONTACT_TREATMENT_LABEL = ['SR' => 'Sr.', 'SRA' => 'Sra.', 'DR' => 'Dr.', 'DRA' => 'Dra.', 'EXMO' => 'Exmo.', 'EXMA' => 'Exma.', 'MM' => 'MM.'];

    private static function required(): Schema
    {
        return Z::string()->trim()->min(1, 'Obrigatório');
    }

    private static function optDigits(): Schema
    {
        // `onlyDigits(v) || null` do original: "0" é verdadeiro em JS e precisa chegar à validação de CPF/CNPJ.
        return Z::string()->optional()->nullable()->transform(static fn ($v) => Js::truthy($v) ? (($d = Validators::onlyDigits($v)) !== '' ? $d : null) : null);
    }

    private static function optCnpj(): Schema
    {
        return Z::string()->optional()->nullable()->transform(static fn ($v) => Js::truthy($v) ? (($d = Validators::cleanCpfCnpj($v)) !== '' ? $d : null) : null);
    }

    /** @param array<string, Schema> $shape */
    private static function sub(array $shape): Schema
    {
        return Z::object($shape)->partial()->optional()->nullable();
    }

    private static function documents(): Schema
    {
        $str = Common::optStr();
        $date = Common::optIsoDate();

        return Z::object([
            'cpf' => self::optDigits()->refine(static fn ($v) => ! Js::truthy($v) || Validators::isValidCpf($v), 'CPF inválido.'),
            'cnpj' => self::optCnpj()->refine(static fn ($v) => ! Js::truthy($v) || Validators::isValidCnpj($v), 'CNPJ inválido.'),
            'rg' => self::sub(['number' => $str, 'issuedAt' => $date, 'issuer' => $str]),
            'ctps' => self::sub(['number' => $str, 'series' => $str, 'issuedAt' => $date, 'uf' => $str]),
            'pis' => $str,
            'voter' => self::sub(['number' => $str, 'zone' => $str, 'section' => $str]),
            'cnh' => self::sub(['number' => $str, 'category' => $str, 'expiresAt' => $date]),
            'passport' => self::sub(['number' => $str, 'type' => $str, 'issuer' => $str, 'authority' => $str, 'expiresAt' => $date]),
            'reservist' => self::sub(['number' => $str, 'kind' => $str, 'category' => $str]),
            // Inscrição estadual da pessoa jurídica (variável ${IE_pessoa} dos modelos).
            'stateRegistration' => $str,
        ])->partial()->default([]);
    }

    private static function bankAccount(): Schema
    {
        $str = Common::optStr();

        return Z::object([
            'type' => Z::enum(['CHECKING', 'SAVINGS'])->optional()->nullable(),
            'bank' => $str, 'agency' => $str, 'account' => $str, 'pix' => $str,
        ])->partial();
    }

    public static function contact(): Schema
    {
        $str = Common::optStr();
        $date = Common::optIsoDate();

        return Z::object([
            'kind' => Z::enum(['PERSON', 'COMPANY'])->default('PERSON'),
            'isClient' => Z::boolean()->default(false),
            'name' => Z::string('Obrigatório')->trim()->min(1, 'Obrigatório')->max(200, 'Máximo de 200 caracteres'),
            'nickname' => $str,
            'code' => $str,
            'origin' => $str,
            'treatment' => $str,
            'birthDate' => $date,
            'deathDate' => $date,
            'isDeceased' => Z::boolean()->default(false),
            'gender' => $str,
            'maritalStatus' => $str,
            'profession' => $str,
            'company' => $str,
            'economicActivity' => $str,
            'fatherName' => $str,
            'motherName' => $str,
            'birthplaceCity' => $str,
            'birthplaceCountry' => $str,
            'nationality' => $str,
            'contactPerson' => $str,
            'contactRole' => $str,
            'simplesNacional' => Z::boolean()->default(false),
            'comments' => Z::string()->max(5000, 'Máximo de 5000 caracteres')->optional()->nullable()->transform(static fn ($v) => Js::truthy($v) ? $v : null),
            'phones' => Z::array(Z::object([
                'type' => Z::string()->default('MOBILE_BUSINESS'),
                'number' => self::required(),
                'operator' => $str,
            ]))->max(20)->default([]),
            'emails' => Z::array(Z::object([
                'type' => Z::string()->default('BUSINESS'),
                'address' => Z::string()->trim()->toLowerCase()->min(1, 'Obrigatório')->email('E-mail inválido.'),
            ]))->max(20)->default([]),
            'websites' => Z::array(Z::object(['url' => self::required()]))->max(10)->default([]),
            'addresses' => Z::array(Z::object([
                'type' => Z::string()->default('BUSINESS'),
                'zipCode' => self::required(),
                'street' => self::required(),
                'number' => self::required(),
                'district' => self::required(),
                'complement' => $str,
                'city' => self::required(),
                'state' => self::required(),
                'country' => self::required(),
            ]))->max(10)->default([]),
            'documents' => self::documents(),
            'bankAccount' => self::bankAccount()->nullable()->optional(),
        ])->transform(static fn ($v) => array_merge($v, ['deathDate' => $v['isDeceased'] ? ($v['deathDate'] ?? null) : null]));
    }

    public static function batch(): Schema
    {
        return Z::object([
            'ids' => Z::array(Z::string()->min(1))->min(1)->max(100),
            'action' => Z::enum(['DELETE', 'SET_CLIENT', 'SET_CONTACT']),
        ]);
    }

    public static function query(): Schema
    {
        $boolish = Z::union([Z::boolean(), Z::string()])->optional()
            ->transform(static fn ($v) => ($v === null || $v === '' || $v === 'all') ? Z::undefined() : ($v === true || $v === 'true' || $v === '1'));
        $strArray = Z::union([Z::string(), Z::array(Z::string())])->optional()->transform(static function ($v) {
            if ($v === null) {
                return [];
            }
            $list = is_array($v) ? $v : explode(',', $v);

            return array_values(array_filter(array_map([Js::class, 'trim'], $list), static fn ($s) => $s !== ''));
        });

        return Z::object([
            'limit' => Z::coerceNumber()->int()->min(1)->max(200)->default(25),
            'cursor' => Z::string()->optional(),
            'q' => Z::string()->optional(),
            'search' => Z::string()->optional(),
            'letter' => Z::string()->optional()->transform(static fn ($v) => $v !== null && preg_match('/^[a-zA-Z]$/D', $v) ? strtoupper($v) : Z::undefined()),
            'isClient' => $boolish,
            'notifications' => Z::enum(['ALL', 'WITH', 'WITHOUT'])->optional(),
            'notificationType' => Z::string()->optional(),
            'ids' => $strArray,
            'tagIds' => $strArray,
            // Aba "Meus" das visões: contatos cadastrados por quem consulta.
            'mine' => $boolish,
        ]);
    }

    /** Listas das abas: sem `limit`, a lista de antes; com ele, página. `kind` separa adiantamentos e despesas. */
    public static function related(): Schema
    {
        return Z::object([
            'limit' => Z::coerceNumber()->int()->min(1)->max(100)->optional(),
            'cursor' => Z::string()->optional(),
            'kind' => Z::enum(['ADVANCE', 'CLIENT_EXPENSE'])->optional(),
        ]);
    }

    public static function duplicates(): Schema
    {
        return Z::object([
            'document' => Z::string()->max(30)->optional(),
            'email' => Z::string()->max(200)->optional(),
            'phone' => Z::string()->max(40)->optional(),
            'excludeId' => Z::string()->max(40)->optional(),
        ]);
    }

    public static function merge(): Schema
    {
        return Z::object([
            'keepId' => Z::string()->min(1, 'Obrigatório'),
            'mergeIds' => Z::array(Z::string()->min(1))->min(1, 'Selecione ao menos 2 contatos'),
            'fieldChoices' => Z::record(Z::string(), Z::string())->default([]),
        ]);
    }

    public static function notification(): Schema
    {
        return Z::object([
            'type' => Z::enum(self::CONTACT_NOTIFICATION_TYPES, 'Selecione o tipo'),
            'email' => Z::string()->trim()->toLowerCase()->email('E-mail inválido.'),
        ]);
    }
}
