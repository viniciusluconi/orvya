<?php

namespace App\Modules\PublicTools;

use App\Core\Validation\Schema;
use App\Core\Validation\Z;

final class Schemas
{
    /** Pedido da busca pela OAB: número, UF e a solução do desafio (prova de trabalho). */
    public static function oabPreview(): Schema
    {
        return Z::object([
            'oab' => Z::string()->trim()->regex('/^\d{1,7}$/', 'Informe só os números da OAB.'),
            'uf' => Z::string()->trim()->toUpperCase()->regex('/^(AC|AL|AP|AM|BA|CE|DF|ES|GO|MA|MT|MS|MG|PA|PB|PR|PE|PI|RJ|RN|RS|RO|RR|SC|SP|SE|TO)$/', 'Escolha a UF da OAB.'),
            'altcha' => Z::string()->min(10)->max(2000),
        ]);
    }
}
