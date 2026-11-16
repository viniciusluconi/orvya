<?php

namespace App\Modules\Odsign;

use App\Core\Shared\Schemas\Common;
use App\Core\Support\Js;
use App\Core\Validation\Schema;
use App\Core\Validation\Z;

/** Validação do módulo ODSign: as mesmas regras da API deles, conferidas antes de chamar o ODSign. */
final class Schemas
{
    /** Pastas da lista, como no menu de envelopes do app do ODSign (`deleted` é a Eliminados de lá). */
    public const FOLDERS = ['all', 'action', 'drafts', 'progress', 'completed', 'expiring', 'closed', 'deleted'];

    /** Período da última alteração (filtro de data do app; o padrão é "Últimos 6 meses"). */
    public const PERIODS = ['1d', '7d', '30d', '6m', '12m', 'all'];

    /**
     * O celular só segue para o ODSign quando é usado: envio por WhatsApp ou SMS, token pelo celular ou código para abrir.
     * Com `phone`, o ODSign também manda o convite e os lembretes pelo WhatsApp da plataforma, e isso conta na cota.
     *
     * @param  array<string, mixed>  $r
     */
    public static function phoneNeeded(array $r): bool
    {
        $signs = in_array($r['type'] ?? 'signer', OdsignCatalog::SIGNER_TYPES, true);

        return ($r['channel'] ?? 'email') !== 'email'
            || ($signs && (in_array($r['authMethod'] ?? null, OdsignCatalog::PHONE_AUTH_METHODS, true) || ! empty($r['whatsappAuth']) || ! empty($r['smsAuth'])));
    }

    /** Celular com DDD (`11987654321`) ou com `+` e o código do país. */
    public static function phoneValid(string $phone): bool
    {
        $phone = trim($phone);
        $digits = preg_replace('/\D+/', '', $phone) ?? '';

        return str_starts_with($phone, '+') ? strlen($digits) >= 8 && strlen($digits) <= 15 : (strlen($digits) === 10 || strlen($digits) === 11 || (strlen($digits) >= 12 && strlen($digits) <= 13 && str_starts_with($digits, '55')));
    }

    public static function connection(): Schema
    {
        return Z::object([
            'apiToken' => Z::string()->trim()->optional()->nullable()->transform(static fn ($v) => Js::truthy($v) ? $v : null)
                ->refine(static fn ($v) => $v === null || (bool) preg_match('/^ods_[A-Za-z0-9_\-]{16,}$/D', $v), 'O token do ODSign começa com "ods_". Copie o valor completo em Configurações › API, aba Tokens.'),
            'webhookSecret' => Z::string()->trim()->optional()->nullable()->transform(static fn ($v) => Js::truthy($v) ? $v : null)
                ->refine(static fn ($v) => $v === null || (bool) preg_match('/^whsec_[A-Za-z0-9_\-]{8,}$/D', $v), 'O segredo do webhook começa com "whsec_". Copie o valor completo exibido ao criar o webhook no ODSign.'),
            'clearWebhookSecret' => Z::boolean()->optional(),
            'autoArchive' => Z::boolean()->optional(),
        ]);
    }

    public static function listQuery(): Schema
    {
        return Z::object([
            'folder' => Z::enum(self::FOLDERS)->default('all'),
            'q' => Common::optStr(),
            'status' => Z::preprocess(
                static fn ($v) => is_string($v) ? array_values(array_filter(array_map('trim', explode(',', $v)), static fn ($s) => $s !== '')) : $v,
                Z::array(Z::enum(OdsignCatalog::STATUSES))->max(8),
            )->optional(),
            'period' => Z::enum(self::PERIODS)->default('6m'),
            'sender' => Z::enum(['all', 'mine'])->default('all'),
            'contactId' => Common::optId(),
            'matterId' => Common::optId(),
            'sort' => Z::enum(['subject', 'status', 'updated'])->default('updated'),
            'dir' => Z::enum(['asc', 'desc'])->default('desc'),
            'limit' => Z::coerceNumber()->int()->gte(1)->lte(100)->default(30),
            'offset' => Z::coerceNumber()->int()->gte(0)->default(0),
            'cursor' => Common::optStr(),
        ]);
    }

    private static function recipient(): Schema
    {
        return Z::object([
            'name' => Z::string('Informe o nome.')->trim()->min(1, 'Informe o nome.')->max(150, 'Use até 150 caracteres.'),
            // Obrigatório só com envio por e-mail (conferido no envelope). Com WhatsApp ou SMS, vazio vira `null` e não segue para o ODSign.
            'email' => Z::string('Informe um e-mail válido.')->trim()->toLowerCase()->optional()->nullable()
                ->transform(static fn ($v) => Js::truthy($v) ? $v : null)
                ->pipe(Z::string()->email('Informe um e-mail válido.')->nullable()),
            'type' => Z::enum(OdsignCatalog::RECIPIENT_TYPES, 'Escolha o que a pessoa faz no envelope.')->default('signer'),
            'routingOrder' => Z::coerceNumber()->int()->gte(1, 'A ordem começa em 1.')->lte(50)->optional()->nullable(),
            'channel' => Z::enum(OdsignCatalog::CHANNELS, 'Escolha a forma de envio.')->default('email'),
            'phone' => Z::string()->trim()->max(30)->optional()->nullable()->transform(static fn ($v) => Js::truthy($v) ? $v : null),
            'authMethod' => Z::enum(OdsignCatalog::AUTH_METHODS, 'Escolha a forma de autenticação.')->optional()->nullable(),
            'requireTaxId' => Z::boolean()->default(false),
            'whatsappAuth' => Z::boolean()->default(false),
            'smsAuth' => Z::boolean()->default(false),
            'contactId' => Common::optId(),
        ]);
    }

    private static function field(): Schema
    {
        return Z::object([
            'recipientIndex' => Z::coerceNumber()->int()->gte(0),
            'documentIndex' => Z::coerceNumber()->int()->gte(0)->default(0),
            'type' => Z::enum(OdsignCatalog::FIELD_TYPES, 'Escolha o tipo do campo.'),
            'page' => Z::coerceNumber()->int()->gte(1, 'A página começa em 1.'),
            'x' => Z::coerceNumber()->gte(0, 'Use 0 ou mais.'),
            'y' => Z::coerceNumber()->gte(0, 'Use 0 ou mais.'),
            'width' => Z::coerceNumber()->gte(8, 'Mínimo de 8 pontos.')->optional()->nullable(),
            'height' => Z::coerceNumber()->gte(8, 'Mínimo de 8 pontos.')->optional()->nullable(),
            'required' => Z::boolean()->default(true),
        ]);
    }

    /** Envelope montado no Orvya: assunto, mensagem, destinatários, campos opcionais, vínculos e envio. */
    public static function envelope(): Schema
    {
        return Z::object([
            'subject' => Z::string('Informe o assunto.')->trim()->min(1, 'Informe o assunto.')->max(100, 'Use até 100 caracteres.'),
            'message' => Z::string()->max(10000, 'Use até 10.000 caracteres.')->optional()->nullable()->transform(static fn ($v) => Js::truthy($v) && trim((string) $v) !== '' ? $v : null),
            'signingOrder' => Z::boolean()->default(false),
            'send' => Z::boolean()->default(true),
            'recipients' => Z::array(self::recipient())->min(1, 'Adicione pelo menos um destinatário.')->max(OdsignCatalog::RECIPIENTS_MAX, 'Um envelope aceita até 50 destinatários.'),
            'fields' => Z::array(self::field())->max(500)->default([]),
            // Ordem dos arquivos no envelope: `upload:<n>` (arquivo enviado agora, na ordem de `files[]`) ou
            // `document:<id>` (documento já guardado no Orvya) ou `odsign:<id>` (documento original de um envelope concluído,
            // ao copiar). Vazio: os arquivos enviados, na ordem recebida.
            'documents' => Z::array(Z::string()->regex('/^(upload:\d{1,2}|document:[A-Za-z0-9_-]{1,64}|odsign:[A-Za-z0-9_-]{1,64})$/D', 'Documento inválido.'))
                ->max(OdsignCatalog::FILES_MAX, 'Um envelope aceita até 10 documentos.')->default([]),
            'contactId' => Common::optId(),
            'matterId' => Common::optId(),
            'autoArchive' => Z::boolean()->optional()->nullable(),
        ])->superRefine(static function ($v, $ctx) {
            foreach ($v['recipients'] as $i => $r) {
                $signs = in_array($r['type'], OdsignCatalog::SIGNER_TYPES, true);
                if ($r['channel'] === 'email' && ($r['email'] ?? null) === null) {
                    $ctx->addIssue(['path' => ['recipients', $i, 'email'], 'message' => 'Informe um e-mail válido.']);
                }
                $phone = self::phoneNeeded($r) ? ($r['phone'] ?? null) : null;
                if ($phone !== null && ! self::phoneValid($phone)) {
                    $ctx->addIssue(['path' => ['recipients', $i, 'phone'], 'message' => 'Informe um celular válido com DDD.']);
                }
                if ($r['channel'] !== 'email' && $phone === null) {
                    $ctx->addIssue(['path' => ['recipients', $i, 'phone'], 'message' => 'Informe o celular com DDD.']);
                }
                if (! $signs) {
                    continue;
                }
                $method = $r['authMethod'] ?? null;
                $hasSignatureField = (bool) array_filter($v['fields'], static fn ($f) => $f['recipientIndex'] === $i && $f['type'] === 'signature');
                if ($method === null && ! $hasSignatureField) {
                    $ctx->addIssue(['path' => ['recipients', $i, 'authMethod'], 'message' => 'Escolha a forma de autenticação.']);
                }
                if ($method === 'email' && $r['channel'] !== 'email') {
                    $ctx->addIssue(['path' => ['recipients', $i, 'authMethod'], 'message' => 'O token por e-mail exige o e-mail como forma de envio.']);
                }
                if (in_array($method, OdsignCatalog::PHONE_AUTH_METHODS, true) && $phone === null) {
                    $ctx->addIssue(['path' => ['recipients', $i, 'phone'], 'message' => 'Informe o celular que recebe o token.']);
                }
                if (($r['whatsappAuth'] || $r['smsAuth']) && $phone === null) {
                    $ctx->addIssue(['path' => ['recipients', $i, 'phone'], 'message' => 'Informe o celular que recebe o código para abrir o documento.']);
                }
            }
            foreach ($v['fields'] as $i => $f) {
                if ($f['recipientIndex'] >= count($v['recipients'])) {
                    $ctx->addIssue(['path' => ['fields', $i, 'recipientIndex'], 'message' => 'Destinatário inexistente.']);
                }
            }
        });
    }

    public static function voidBody(): Schema
    {
        return Z::object([
            'reason' => Z::string('Informe o motivo da anulação.')->trim()->min(1, 'Informe o motivo da anulação.')->max(200, 'Use até 200 caracteres.'),
        ]);
    }

    /** Exclusão do Orvya: o envelope em curso é anulado antes, com o motivo (o mesmo da anulação, mostrado aos destinatários). */
    public static function deleteBody(): Schema
    {
        return Z::object([
            'reason' => Z::string()->trim()->max(200, 'Use até 200 caracteres.')->optional()->nullable()->transform(static fn ($v) => Js::truthy($v) ? $v : null),
        ]);
    }

    /** Vínculos do envelope no Orvya; campo ausente fica como está e `null` desvincula. */
    public static function linkBody(): Schema
    {
        return Z::object([
            'contactId' => Z::string()->min(1)->optional()->nullable(),
            'matterId' => Z::string()->min(1)->optional()->nullable(),
            'autoArchive' => Z::boolean()->optional()->nullable(),
        ]);
    }

    public static function archiveBody(): Schema
    {
        return Z::object([
            'kind' => Z::enum(['signed', 'package'])->default('signed'),
            'description' => Z::string()->trim()->max(200)->optional()->nullable()->transform(static fn ($v) => Js::truthy($v) ? $v : null),
        ]);
    }

    public static function documentKind(): Schema
    {
        return Z::enum(OdsignCatalog::DOCUMENT_KINDS, 'Tipo de documento inválido.');
    }
}
