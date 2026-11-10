<?php

namespace App\Modules\Tenants;

/**
 * Modelos de documento de exemplo (texto original do Orvya; variáveis {{...}}).
 * Escritórios novos começam sem modelos; estes textos alimentam só o seed de demonstração e os testes.
 */
final class TemplatesSeed
{
    public const DOCUMENT_TEMPLATES_SEED = [
        [
            'title' => 'Contrato de Honorários PF',
            'html' => <<<'HTML'
<h2 style="text-align:center">CONTRATO DE PRESTAÇÃO DE SERVIÇOS ADVOCATÍCIOS</h2>
<p><strong>CONTRATANTE:</strong> {{cliente.nome}}, inscrito(a) no CPF sob o nº {{cliente.cpf}}, residente em {{cliente.endereco}}.</p>
<p><strong>CONTRATADO:</strong> {{escritorio.nome}}, inscrito sob o nº {{escritorio.documento}}, OAB {{escritorio.oab}}.</p>
<p><strong>Cláusula 1ª — Objeto.</strong> O CONTRATADO prestará serviços jurídicos relativos a: {{processo.titulo}} ({{processo.numero}}).</p>
<p><strong>Cláusula 2ª — Honorários.</strong> Pelos serviços, o CONTRATANTE pagará o valor ajustado entre as partes, nas datas acordadas.</p>
<p><strong>Cláusula 3ª — Despesas.</strong> Custas, emolumentos e despesas processuais correm por conta do CONTRATANTE.</p>
<p><strong>Cláusula 4ª — Foro.</strong> Fica eleito o foro da comarca do domicílio do CONTRATANTE.</p>
<p>{{escritorio.cidade}}, {{data.hoje_extenso}}.</p>
<p><br>_______________________________<br>{{cliente.nome}}</p><p><br>_______________________________<br>{{escritorio.nome}}</p>
HTML,
        ],
        [
            'title' => 'Contrato de Honorários PJ',
            'html' => <<<'HTML'
<h2 style="text-align:center">CONTRATO DE PRESTAÇÃO DE SERVIÇOS ADVOCATÍCIOS</h2>
<p><strong>CONTRATANTE:</strong> {{cliente.nome}}, pessoa jurídica inscrita no CNPJ sob o nº {{cliente.cnpj}}, com sede em {{cliente.endereco}}.</p>
<p><strong>CONTRATADO:</strong> {{escritorio.nome}}, inscrito sob o nº {{escritorio.documento}}, OAB {{escritorio.oab}}.</p>
<p><strong>Cláusula 1ª — Objeto.</strong> Assessoria e acompanhamento jurídico em: {{processo.titulo}} ({{processo.numero}}).</p>
<p><strong>Cláusula 2ª — Honorários.</strong> Os honorários serão pagos conforme proposta comercial aceita pela CONTRATANTE.</p>
<p><strong>Cláusula 3ª — Vigência.</strong> Este contrato vigora a partir de {{data.hoje}} por prazo indeterminado.</p>
<p>{{escritorio.cidade}}, {{data.hoje_extenso}}.</p>
<p><br>_______________________________<br>{{cliente.nome}}</p><p><br>_______________________________<br>{{escritorio.nome}}</p>
HTML,
        ],
        [
            'title' => 'Procuração PF',
            'html' => <<<'HTML'
<h2 style="text-align:center">PROCURAÇÃO AD JUDICIA ET EXTRA</h2>
<p><strong>OUTORGANTE:</strong> {{cliente.nome}}, {{cliente.nacionalidade}}, {{cliente.estado_civil}}, {{cliente.profissao}}, CPF nº {{cliente.cpf}}, residente em {{cliente.endereco}}.</p>
<p><strong>OUTORGADO:</strong> {{escritorio.nome}}, OAB {{escritorio.oab}}, com endereço profissional em {{escritorio.endereco}}.</p>
<p><strong>PODERES:</strong> pelo presente instrumento, o(a) outorgante confere ao outorgado amplos poderes para o foro em geral, com a cláusula ad judicia et extra, podendo propor ações, contestar, recorrer, transigir, desistir, receber e dar quitação, especialmente para atuar em {{processo.titulo}}.</p>
<p>{{escritorio.cidade}}, {{data.hoje_extenso}}.</p><p><br>_______________________________<br>{{cliente.nome}}</p>
HTML,
        ],
        [
            'title' => 'Procuração PJ',
            'html' => <<<'HTML'
<h2 style="text-align:center">PROCURAÇÃO AD JUDICIA ET EXTRA</h2>
<p><strong>OUTORGANTE:</strong> {{cliente.nome}}, pessoa jurídica de direito privado, CNPJ nº {{cliente.cnpj}}, com sede em {{cliente.endereco}}, neste ato representada por seu representante legal.</p>
<p><strong>OUTORGADO:</strong> {{escritorio.nome}}, OAB {{escritorio.oab}}, com endereço profissional em {{escritorio.endereco}}.</p>
<p><strong>PODERES:</strong> amplos poderes para o foro em geral, com a cláusula ad judicia et extra, para defender os interesses da outorgante, especialmente em {{processo.titulo}}.</p>
<p>{{escritorio.cidade}}, {{data.hoje_extenso}}.</p><p><br>_______________________________<br>{{cliente.nome}}</p>
HTML,
        ],
    ];
}
