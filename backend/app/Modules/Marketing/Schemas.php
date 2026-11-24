<?php

namespace App\Modules\Marketing;

use App\Core\Shared\Origin;
use App\Core\Validation\Schema;
use App\Core\Validation\Z;

final class Schemas
{
    /** Dimensões do relatório de aquisição. */
    public const DIMENSIONS = ['source', 'medium', 'campaign', 'landingPage', 'referrerDomain', 'clickType', 'partner', 'channel'];

    /** Canais do gasto mensal (custo por cliente). */
    public const CHANNELS = ['GOOGLE_ADS', 'MICROSOFT_ADS', 'META_ADS', 'PARTNERS', 'OTHER'];

    /**
     * Uma visita (`view`) ou um clique num botão de chamada (`cta`) do site. A origem vem da URL da página; o que não
     * passar nas regras some, sem recusar a contagem.
     */
    public static function hit(): Schema
    {
        return Z::object([
            'kind' => Z::enum(['view', 'cta']),
            'path' => Z::string()->trim()->regex('#^/[A-Za-z0-9/_.~%-]{0,299}$#', 'Caminho inválido.'),
            'button' => Z::string()->trim()->regex('/^[a-z0-9][a-z0-9_.-]{0,59}$/', 'Botão inválido.')->optional(),
            'utm_source' => Z::string()->max(200)->optional(),
            'utm_medium' => Z::string()->max(200)->optional(),
            'utm_campaign' => Z::string()->max(200)->optional(),
            'click' => Z::enum(Origin::CLICK_KEYS)->optional(),
            'ref' => Z::string()->max(300)->optional(),
        ]);
    }

    public static function reportQuery(): Schema
    {
        return Z::object([
            'from' => Z::string()->regex('/^\d{4}-\d{2}-\d{2}$/', 'Data inválida.')->optional(),
            'to' => Z::string()->regex('/^\d{4}-\d{2}-\d{2}$/', 'Data inválida.')->optional(),
            'dimension' => Z::enum(self::DIMENSIONS)->default('source'),
        ]);
    }

    public static function spendQuery(): Schema
    {
        return Z::object([
            'from' => Z::string()->regex('/^\d{4}-\d{2}$/', 'Mês inválido.')->optional(),
            'to' => Z::string()->regex('/^\d{4}-\d{2}$/', 'Mês inválido.')->optional(),
        ]);
    }

    public static function spend(): Schema
    {
        return Z::object([
            'month' => Z::string()->regex('/^\d{4}-(0[1-9]|1[0-2])$/', 'Informe o mês (AAAA-MM).'),
            'channel' => Z::enum(self::CHANNELS),
            'amount' => Z::coerceNumber('Informe o valor.')->min(0, 'O valor não pode ser negativo.')->max(10000000, 'Valor alto demais.'),
            'notes' => Z::string()->trim()->max(300)->optional()->nullable(),
        ]);
    }

    /** Fila de conversões do Super Admin: todas, só as falhas ou só as pendências. */
    public static function conversionsQuery(): Schema
    {
        return Z::object(['filter' => Z::enum(['errors', 'pending'])->optional()]);
    }

    public static function conversionSettings(): Schema
    {
        $events = array_keys(ConversionSettings::DEFAULT_NAMES);
        $names = Z::object(array_fill_keys($events, Z::string()->trim()->max(100)->optional()))->optional();
        $list = Z::array(Z::enum($events))->max(count($events))->optional();
        $fields = [
            'enabled' => Z::boolean()->default(false),
            'names' => $names,
            'events' => $list,
            'fileUser' => Z::string()->trim()->max(60)->regex('/^[A-Za-z0-9_.-]*$/', 'Use letras, números, ponto, hífen ou sublinhado.')->optional(),
            'filePassword' => Z::string()->max(200)->refine(static fn ($v) => $v === '' || strlen($v) >= 16, 'Use ao menos 16 caracteres.')->optional(),
        ];
        $customer = static fn (string $message) => Z::string()->trim()->max(20)->transform(static fn ($v) => (string) preg_replace('/[\s-]+/', '', (string) $v))
            ->refine(static fn ($v) => $v === '' || preg_match('/^\d{10}$/', (string) $v) === 1, $message)->optional();
        $action = Z::string()->trim()->max(120)->refine(static fn ($v) => $v === '' || ConversionSettings::actionId($v) !== null, 'Use customers/<conta>/conversionActions/<ID> ou só os números do ID.')->optional();
        // Google Ads: arquivo ou Data Manager API (conta, credencial, ações de conversão, e-mail e celular com hash).
        $google = Z::object($fields + [
            'mode' => Z::enum(ConversionSettings::GOOGLE_MODES)->optional(),
            'customerId' => $customer('Use os 10 números do ID de cliente do Google Ads (ex.: 404-317-3603).'),
            'loginCustomerId' => $customer('Use os 10 números da conta de administrador (MCC) ou deixe em branco.'),
            'authType' => Z::enum(ConversionSettings::GOOGLE_AUTH)->optional(),
            'serviceAccountJson' => Z::string()->max(20000)->optional(),
            'oauthClientId' => Z::string()->trim()->max(200)->regex('/^[A-Za-z0-9._-]*$/', 'ID do cliente OAuth inválido.')->optional(),
            'oauthClientSecret' => Z::string()->max(500)->optional(),
            'oauthRefreshToken' => Z::string()->max(2000)->optional(),
            'actions' => Z::object(array_fill_keys($events, $action))->optional(),
            'userData' => Z::boolean()->optional(),
            'consent' => Z::enum(['', 'GRANTED', 'DENIED'])->optional(),
        ])->optional();
        $file = Z::object($fields)->optional();

        return Z::object([
            'policyPublishedAt' => Z::string()->regex('/^\d{4}-\d{2}-\d{2}$/', 'Data inválida.')->optional()->nullable(),
            'google' => $google,
            'microsoft' => $file,
            'meta' => Z::object([
                'enabled' => Z::boolean()->default(false),
                'names' => $names,
                'events' => $list,
                'datasetId' => Z::string()->trim()->regex('/^\d{0,30}$/', 'Use só os números do conjunto de dados.')->optional(),
                'token' => Z::string()->max(1000)->optional(),
                'testEventCode' => Z::string()->trim()->max(60)->optional(),
                'onlyAdClicks' => Z::boolean()->optional(),
            ])->optional(),
        ]);
    }

    public static function partner(): Schema
    {
        $opt = static fn (int $max) => Z::string()->trim()->max($max)->optional()->nullable()->transform(static fn ($v) => $v ?? '');

        return Z::object([
            'code' => Z::string()->trim()->toUpperCase()->regex('/^[A-Z0-9][A-Z0-9_-]{2,29}$/', 'Use de 3 a 30 letras, números, hífen ou sublinhado.'),
            'name' => Z::string()->trim()->min(2, 'Informe o nome do convênio.')->max(120),
            'kind' => Z::enum(['CAA', 'SUBSECAO', 'OUTRO']),
            'couponCode' => Z::string()->trim()->toUpperCase()->max(30)->optional()->nullable()->transform(static fn ($v) => $v ?? ''),
            'contactName' => $opt(120),
            'contactEmail' => $opt(160),
            'contactPhone' => $opt(30),
            'conditions' => $opt(2000),
            'isActive' => Z::boolean()->default(true),
        ]);
    }
}
