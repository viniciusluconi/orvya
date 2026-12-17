<?php

namespace App\Core\Shared\Schemas;

use App\Core\Shared\DocumentVariables;
use App\Core\Support\Js;
use App\Core\Validation\IssueCollector;
use App\Core\Validation\Schema;
use App\Core\Validation\Z;

/** Documentos, links, documentos padrão e modelos (packages/shared/src/schemas/documents.ts). */
class Documents
{
    public const DOCUMENT_KINDS = ['FILE', 'LINK', 'STANDARD'];

    public const DOCUMENT_KIND_LABEL = ['FILE' => 'Arquivo', 'LINK' => 'Link', 'STANDARD' => 'Documento padrão'];

    public const DOCUMENT_DESCRIPTION_MAX = 500;

    /** Variáveis disponíveis nos modelos de documento (`{{grupo.campo}}`). */
    public const TEMPLATE_VARIABLES = [
        ['group' => 'Cliente', 'items' => [
            ['key' => 'cliente.nome', 'label' => 'Nome do cliente'],
            ['key' => 'cliente.cpf', 'label' => 'CPF do cliente'],
            ['key' => 'cliente.cnpj', 'label' => 'CNPJ do cliente'],
            ['key' => 'cliente.endereco', 'label' => 'Endereço do cliente'],
            ['key' => 'cliente.nacionalidade', 'label' => 'Nacionalidade'],
            ['key' => 'cliente.estado_civil', 'label' => 'Estado civil'],
            ['key' => 'cliente.profissao', 'label' => 'Profissão'],
        ]],
        ['group' => 'Escritório', 'items' => [
            ['key' => 'escritorio.nome', 'label' => 'Nome do escritório'],
            ['key' => 'escritorio.documento', 'label' => 'CPF/CNPJ do escritório'],
            ['key' => 'escritorio.oab', 'label' => 'Inscrição OAB'],
            ['key' => 'escritorio.endereco', 'label' => 'Endereço do escritório'],
            ['key' => 'escritorio.cidade', 'label' => 'Cidade do escritório'],
        ]],
        ['group' => 'Processo ou caso', 'items' => [
            ['key' => 'processo.titulo', 'label' => 'Título do processo/caso'],
            ['key' => 'processo.numero', 'label' => 'Número do processo (CNJ)'],
        ]],
        ['group' => 'Datas', 'items' => [
            ['key' => 'data.hoje', 'label' => 'Data de hoje (dd/mm/aaaa)'],
            ['key' => 'data.hoje_extenso', 'label' => 'Data de hoje por extenso'],
        ]],
    ];

    private static function docCsv(): Schema
    {
        return Z::union([Z::string(), Z::array(Z::string())])->optional()->transform(static function ($v) {
            if ($v === null) {
                return Z::undefined();
            }
            $out = [];
            foreach (is_array($v) ? $v : [$v] as $part) {
                foreach (explode(',', $part) as $item) {
                    $item = Js::trim($item);
                    if ($item !== '') {
                        $out[] = $item;
                    }
                }
            }

            return $out;
        });
    }

    /** Para atualização: ausente = não altera; '' ou null = desvincula. */
    private static function docKeep(): Schema
    {
        return Z::string()->nullable()->optional()->transform(
            static fn ($v, IssueCollector $ctx) => $ctx->value === Z::undefined() ? Z::undefined() : (Js::truthy($v) ? $v : null)
        );
    }

    private static function docBool(): Schema
    {
        return Z::union([Z::boolean(), Z::enum(['true', 'false', '1', '0', 'on'])])->optional()->transform(
            static fn ($v) => $v === null ? Z::undefined() : ($v === true || $v === 'true' || $v === '1' || $v === 'on')
        );
    }

    /** O `.url()` já segue o parser WHATWG (`new URL()`); aqui só o refine do original: http(s), com host e sem credenciais. */
    private static function isHttpUrl(string $v): bool
    {
        return (bool) preg_match('/^https?:\/\/[^\/?#@]+(?:[\/?#]|$)/i', $v);
    }

    private static function documentUrl(): Schema
    {
        return Z::string('Obrigatório')->trim()->min(1, 'Obrigatório')->max(2000, 'Link muito longo')
            ->transform(static fn ($v) => preg_match('/^[a-z][a-z0-9+.-]*:/i', $v) ? $v : "https://$v")
            ->pipe(Z::string()->url('Link inválido')->refine(self::isHttpUrl(...), 'Link inválido'));
    }

    private static function description(): Schema
    {
        return Z::string('Obrigatório')->trim()->min(1, 'Obrigatório')->max(self::DOCUMENT_DESCRIPTION_MAX, 'Máximo de '.self::DOCUMENT_DESCRIPTION_MAX.' caracteres');
    }

    /** Vínculos comuns: processo/caso, atendimento, cliente e responsável. */
    public static function documentLinks(): Schema
    {
        return Z::object([
            'matterId' => Common::optId(),
            'consultationId' => Common::optId(),
            'contactId' => Common::optId(),
            'responsibleId' => Common::optId(),
            'shareWithClient' => self::docBool(),
        ]);
    }

    /** Campos de texto do upload multipart (FILE). */
    public static function documentFileFields(): Schema
    {
        return self::documentLinks()->extend(['description' => self::description()]);
    }

    /** Documento HTML em revisão; não compartilha automaticamente com clientes. */
    public static function documentDraft(): Schema
    {
        // `origin` = CAPTAIN quando a minuta vem do Assistente; `blankTemplate` só quando a pessoa pediu um modelo em branco.
        return self::documentFileFields()->extend([
            'contentHtml' => Z::string()->min(1, 'Informe o conteúdo')->max(2000000),
            'origin' => Z::enum(['CAPTAIN'])->optional()->nullable(),
            'blankTemplate' => Z::boolean()->optional(),
        ]);
    }

    public static function documentLink(): Schema
    {
        return self::documentLinks()->extend(['url' => self::documentUrl(), 'description' => self::description()]);
    }

    public static function documentFromTemplate(): Schema
    {
        return Z::object([
            'templateId' => Z::string('Obrigatório')->min(1, 'Obrigatório'),
            'matterId' => Common::optId(),
            'consultationId' => Common::optId(),
            'clientId' => Z::string('Obrigatório')->min(1, 'Obrigatório'),
            'responsibleId' => Common::optId(),
            'title' => self::description(),
            // HTML já editado no passo 2 (opcional; se ausente, o modelo é renderizado no servidor).
            'contentHtml' => Z::string()->max(2000000)->optional()->nullable(),
        ]);
    }

    public static function documentRender(): Schema
    {
        return Z::object(['matterId' => Common::optId(), 'consultationId' => Common::optId(), 'clientId' => Common::optId()]);
    }

    public static function documentUpdate(): Schema
    {
        return Z::object([
            'description' => self::description()->optional(),
            'url' => self::documentUrl()->optional(),
            'matterId' => self::docKeep(),
            'consultationId' => self::docKeep(),
            'contactId' => self::docKeep(),
            'responsibleId' => self::docKeep(),
            'contentHtml' => Z::string()->max(2000000)->optional()->nullable(),
            'shareWithClient' => self::docBool(),
        ]);
    }

    public static function documentListQuery(): Schema
    {
        return Z::object([
            'limit' => Z::coerceNumber()->int()->min(1)->max(200)->default(25),
            'cursor' => Z::string()->optional(),
            'q' => Z::string()->optional(),
            'sort' => Z::enum(['UPDATED_DESC', 'UPDATED_ASC'])->optional(),
            'matterId' => Z::string()->optional(),
            'consultationId' => Z::string()->optional(),
            'contactId' => Z::string()->optional(),
            'clientId' => Z::string()->optional(),
            'responsibleId' => self::docCsv(),
            'kind' => self::docCsv(),
            'origin' => self::docCsv(),
            'createdFrom' => Common::isoDate()->optional(),
            'createdTo' => Common::isoDate()->optional(),
            'updatedFrom' => Common::isoDate()->optional(),
            'updatedTo' => Common::isoDate()->optional(),
        ]);
    }

    public static function documentExportQuery(): Schema
    {
        return Z::object(['format' => Z::enum(['pdf', 'docx'])->default('pdf')]);
    }

    public static function documentTemplate(): Schema
    {
        return Z::object([
            'title' => Z::string('Obrigatório')->trim()->min(1, 'Obrigatório')->max(200, 'Máximo de 200 caracteres'),
            'contentHtml' => Z::string('Obrigatório')->min(1, 'Obrigatório')->max(2000000),
        ]);
    }

    /** Contratos do gerador DOCX. */
    public static function docxTemplate(): Schema
    {
        return Z::object([
            'title' => Z::string()->trim()->min(1, 'Obrigatório')->max(200),
            'fileName' => Z::string()->trim()->min(1, 'Obrigatório')->max(500)->superRefine(static function ($v, IssueCollector $ctx) {
                $invalid = DocumentVariables::invalidTitleVariables($v);
                if ($invalid !== []) {
                    $ctx->addIssue(['message' => DocumentVariables::invalidTitleVariablesMessage($invalid)]);
                }
            }),
            'customVariables' => Z::array(Z::object([
                'name' => Z::string()->refine(DocumentVariables::isCustomVariableName(...), 'Variável inválida'),
                'label' => Z::string()->trim()->min(1, 'Dê um título à variável')->max(80),
            ]))->max(30)->default([]),
        ]);
    }

    public static function generatedDocument(): Schema
    {
        return Z::object([
            'templateId' => Z::string()->min(1, 'Escolha o modelo'),
            'title' => self::description(),
            'matterId' => Common::optId(),
            'consultationId' => Common::optId(),
            'contactId' => Common::optId(),
            'responsibleId' => Z::string()->min(1, 'Escolha o responsável'),
            'format' => Z::enum(['DOCX', 'PDF'])->default('DOCX'),
            'customValues' => Z::record(Z::string()->max(60), Z::string()->max(2000))->default([]),
            // Modelo em branco pedido expressamente: gera mesmo com campos a preencher.
            'blankTemplate' => Z::boolean()->default(false),
        ]);
    }

    public static function documentBatch(): Schema
    {
        return Z::object([
            'ids' => Z::array(Z::string()->min(1))->min(1)->max(100),
            'action' => Z::enum(['DELETE', 'RESPONSIBLE', 'SHARE', 'UNSHARE']),
            'responsibleId' => Z::string()->min(1)->optional(),
        ])->refine(static fn ($v) => $v['action'] !== 'RESPONSIBLE' || Js::truthy($v['responsibleId'] ?? null), ['path' => ['responsibleId'], 'message' => 'Escolha o responsável']);
    }

    /** Corpo de `POST /document-templates/order` (esquema declarado no controller original). */
    public static function documentTemplateOrder(): Schema
    {
        return Z::object(['ids' => Z::array(Z::string())->max(1000)]);
    }
}
