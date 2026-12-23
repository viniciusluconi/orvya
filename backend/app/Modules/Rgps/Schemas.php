<?php

namespace App\Modules\Rgps;

use App\Core\Shared\Schemas\Common;
use App\Core\Validation\Schema;
use App\Core\Validation\Z;

/**
 * Validação do módulo de cálculos previdenciários. O envelope (tipo, descrição, vínculos, opções) é validado aqui; a
 * entrada do cálculo segue o contrato da Fábrica de Cálculos, conferida em RgpsInput antes de gastar a cota, e por
 * completo pela própria Fábrica.
 */
final class Schemas
{
    private const COMPETENCE = '/^\d{4}-(0[1-9]|1[0-2])$/D';

    public static function calculation(): Schema
    {
        return Z::object([
            'kind' => Z::enum(RgpsCatalog::KINDS, 'Tipo de cálculo inválido.'),
            'description' => Z::string()->max(400, 'A descrição pode ter até 400 caracteres.')->default(''),
            'matterId' => Z::string()->min(1)->max(64)->nullish(),
            'contactId' => Z::string()->min(1)->max(64)->nullish(),
            'input' => Z::record(Z::string(), Z::unknown(), 'Informe os dados do cálculo.'),
            'options' => Z::object([
                'calcularRmi' => Z::boolean()->optional(),
                'porGrupos' => Z::boolean()->optional(),
                'acessoriosSeparados' => Z::boolean()->optional(),
            ])->default([]),
            'expectedUpdatedAt' => Z::string()->datetime()->optional(),
        ]);
    }

    public static function listQuery(): Schema
    {
        return Z::object([
            'q' => Z::string()->max(400)->optional(),
            'kind' => Z::enum(RgpsCatalog::KINDS)->optional(),
            'status' => Z::enum(RgpsCatalog::STATUSES)->optional(),
            'matterId' => Common::optId(),
            'contactId' => Common::optId(),
            'offset' => Z::coerceNumber()->int()->min(0)->default(0),
            'limit' => Z::coerceNumber()->int()->min(1)->max(100)->default(30),
        ]);
    }

    /** Meus cálculos: atualização judicial (DEBT) e previdenciários juntos. */
    public static function libraryQuery(): Schema
    {
        return Z::object([
            'q' => Z::string()->max(400)->optional(),
            'type' => Z::enum(['DEBT', ...RgpsCatalog::KINDS])->optional(),
            'matterId' => Common::optId(),
            'contactId' => Common::optId(),
            'offset' => Z::coerceNumber()->int()->min(0)->default(0),
            'limit' => Z::coerceNumber()->int()->min(1)->max(100)->default(30),
        ]);
    }

    public static function pdfPart(): Schema
    {
        return Z::enum(RgpsCatalog::PDF_PARTS, 'Demonstrativo inválido.');
    }

    public static function readingType(): Schema
    {
        return Z::enum(array_keys(RgpsCatalog::READINGS), 'Tipo de documento inválido.');
    }

    public static function specialTime(): Schema
    {
        $list = static fn (array $allowed) => Z::preprocess(
            static fn ($v) => is_string($v) ? array_values(array_filter(array_map('trim', explode(',', $v)), static fn ($s) => $s !== '')) : $v,
            Z::array(Z::enum($allowed))->max(count($allowed)),
        )->optional();

        return Z::object([
            'termo' => Z::string()->max(200, 'A pesquisa pode ter até 200 caracteres.')->optional(),
            'decretos' => $list(RgpsCatalog::DECRETOS),
            'tipos' => $list(RgpsCatalog::SPECIAL_TIME_TYPES),
            'page' => Z::coerceNumber()->int()->min(1)->max(1000)->default(1),
            'size' => Z::coerceNumber()->int()->min(1)->max(50)->default(20),
        ]);
    }

    public static function table(): Schema
    {
        return Z::enum(array_keys(RgpsCatalog::TABLES), 'Tabela inválida.');
    }

    public static function tableQuery(): Schema
    {
        return Z::object([
            'competenciaInicial' => Z::string()->regex(self::COMPETENCE, 'Competência inicial inválida (AAAA-MM).')->optional(),
            'competenciaFinal' => Z::string()->regex(self::COMPETENCE, 'Competência final inválida (AAAA-MM).')->optional(),
        ]);
    }

    /** Intervalos do segmentador de PDF: "1-3, 4, 5-12". */
    public static function pdfSplit(): Schema
    {
        return Z::object([
            'ranges' => Z::string()->min(1, 'Informe os intervalos de páginas.')->max(2000)
                ->regex('/^\s*\d+(\s*-\s*\d+)?(\s*[,;]\s*\d+(\s*-\s*\d+)?)*\s*[,;]?\s*$/D', 'Use intervalos como 1-3, 4, 5-12.'),
        ]);
    }

    public static function apiKey(): Schema
    {
        return Z::object([
            'apiKey' => Z::string()->min(1, 'Informe a chave de API.')->max(600),
        ]);
    }

    public static function enabled(): Schema
    {
        return Z::object(['enabled' => Z::boolean()]);
    }
}
