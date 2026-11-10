<?php

namespace Tests\Feature;

use App\Core\Shared\DocumentVariables;
use App\Modules\Documents\Files;
use App\Modules\Documents\Schemas;
use App\Modules\Documents\TemplatesService;
use GuzzleHttp\Psr7\Utils;
use Illuminate\Http\Request;
use Illuminate\Support\Carbon;
use PHPUnit\Framework\Attributes\DataProvider;
use Tests\TestCase;

/** Porte de modules/documents/files.test.ts e conferência das regras de documentVariables.ts e schemas/documents.ts. */
class DocumentsFilesTest extends TestCase
{
    private const DOCX = 'application/vnd.openxmlformats-officedocument.wordprocessingml.document';

    public static function activeTypes(): array
    {
        return [['text/html'], ['TEXT/HTML; charset=utf-8'], ['image/svg+xml'], ['text/javascript'], ['application/xml'], ['application/xhtml+xml'], ["não é tipo\r\nX: 1"], [''], [null]];
    }

    #[DataProvider('activeTypes')]
    public function test_serve_tipo_ativo_ou_desconhecido_como_binario(?string $mime): void
    {
        $this->assertSame('application/octet-stream', Files::safeContentType($mime));
    }

    public function test_preserva_os_tipos_legitimos_sem_parametros(): void
    {
        $this->assertSame('application/pdf', Files::safeContentType('application/pdf'));
        $this->assertSame(self::DOCX, Files::safeContentType(self::DOCX));
        $this->assertSame('text/csv', Files::safeContentType('Text/CSV; charset=utf-8'));
        $this->assertSame('image/jpeg', Files::safeContentType('image/jpeg'));
    }

    public function test_download_de_arquivo_antigo_em_html_sai_inerte(): void
    {
        $headers = static function (?string $mime, ?string $contentType = null) {
            $response = Files::streamDownload(['body' => Utils::streamFor('x'), 'contentType' => $contentType, 'size' => 1], 'arquivo (1) ção.pdf', $mime);
            $response->prepare(Request::create('/'));

            return $response->headers;
        };
        foreach ([$headers('text/html'), $headers(null, 'text/javascript')] as $seen) {
            $this->assertSame('application/octet-stream', $seen->get('Content-Type'));
            $this->assertSame('sandbox', $seen->get('Content-Security-Policy'));
            $this->assertSame('nosniff', $seen->get('X-Content-Type-Options'));
            $this->assertStringContainsString('attachment', $seen->get('Content-Disposition'));
            $this->assertStringContainsString('no-store', $seen->get('Cache-Control'));
            $this->assertStringContainsString('private', $seen->get('Cache-Control'));
        }
        $this->assertSame('application/pdf', $headers('application/pdf')->get('Content-Type'));
        // Texto sai sem `charset`, e o nome segue o `encodeURIComponent` do original.
        $this->assertSame('text/plain', $headers('text/plain')->get('Content-Type'));
        $this->assertSame("attachment; filename*=UTF-8''arquivo%20(1)%20%C3%A7%C3%A3o.pdf", $headers('text/plain')->get('Content-Disposition'));
        $this->assertSame('1', $headers('text/plain')->get('Content-Length'));
    }

    public function test_no_upload_decide_pelos_bytes_nao_pelo_que_o_cliente_declara(): void
    {
        $html = '<script src="/api/v1/documents/1/download"></script>';
        $this->assertSame('application/octet-stream', Files::detectContentType($html, 'text/html', 'x.pdf'));
        $this->assertSame('application/octet-stream', Files::detectContentType($html, 'application/pdf', 'x.pdf'));
        $this->assertSame('application/octet-stream', Files::detectContentType($html, 'image/png', 'x.png'));
        $this->assertSame('application/pdf', Files::detectContentType("%PDF-1.7\n", 'text/html', 'x.html'));
        $this->assertSame('image/png', Files::detectContentType(hex2bin('89504e470d0a1a0a00'), 'image/svg+xml', 'x.svg'));
    }

    public function test_mantem_os_formatos_comuns_que_chegam_como_binario_ou_sem_assinatura_propria(): void
    {
        $zip = hex2bin('504b030414');
        $this->assertSame(self::DOCX, Files::detectContentType($zip, 'application/octet-stream', 'contrato.docx'));
        $this->assertSame(self::DOCX, Files::detectContentType($zip, self::DOCX, 'sem-extensao'));
        $this->assertSame('application/zip', Files::detectContentType($zip, 'application/zip', 'pacote.zip'));
        $this->assertSame('application/msword', Files::detectContentType(hex2bin('d0cf11e0a1b11ae100'), 'application/msword', 'a.doc'));
        $this->assertSame('text/csv', Files::detectContentType("a;b\n1;2", 'text/csv', 'a.csv'));
        $this->assertSame('audio/mpeg', Files::detectContentType(hex2bin('fff3'), 'audio/mpeg', 'audiencia.mp3'));
        $this->assertSame('application/octet-stream', Files::detectContentType("\x01\x02\x03", 'application/x-pkcs12', 'certificado.pfx'));
        $this->assertSame('image/jpeg', Files::detectContentType(hex2bin('ffd8ffe0'), null, 'foto'));
        $this->assertSame('image/gif', Files::detectContentType('GIF89a...', null));
        $this->assertSame('application/rtf', Files::detectContentType('{\\rtf1', 'text/plain', 'a.rtf'));
        $this->assertSame('application/octet-stream', Files::detectContentType(hex2bin('d0cf11e0a1b11ae100'), 'application/pdf', 'a.bin'));
    }

    public function test_nomes_de_arquivo(): void
    {
        // O PHP recebe o nome em UTF-8: não há conversão; só bytes que não são UTF-8 são lidos como latin1.
        $this->assertSame('Petição inicial.txt', Files::fixFileName('Petição inicial.txt'));
        $this->assertSame('Petição.txt', Files::fixFileName(mb_convert_encoding('Petição.txt', 'ISO-8859-1', 'UTF-8')));
        $this->assertSame('Peticao_inicial__1_.txt', Files::safeName('Petição inicial (1).txt'));
        $this->assertSame('arquivo', Files::safeName(''));
        $this->assertSame(120, strlen(Files::safeName(str_repeat('a', 200).'.pdf')));
        $this->assertStringEndsWith('.pdf', Files::safeName(str_repeat('a', 200).'.pdf'));
    }

    public function test_variaveis_no_nome_do_arquivo_gerado(): void
    {
        $values = ['Nome_pessoa' => 'Maria & Silva', 'Numero_processo' => ''];
        $this->assertSame('Acordo - Maria & Silva', DocumentVariables::resolveTitleVariables('Acordo - ${Nome_pessoa}', $values));
        $this->assertSame('Acordo - Maria & Silva', DocumentVariables::resolveTitleVariables('Acordo - ${ Nome_pessoa }', $values));
        // Variável sem valor some, com o separador que sobrar; espaços e quebras viram um espaço só.
        $this->assertSame('Procuração', DocumentVariables::resolveTitleVariables('Procuração - ${Numero_processo}', $values));
        $this->assertSame('Maria & Silva', DocumentVariables::resolveTitleVariables('${Numero_processo} | ${Nome_pessoa}', $values));
        $this->assertSame('A B', DocumentVariables::resolveTitleVariables("A \n\t B", $values));
        // O que não é variável de título fica como está, inclusive o logotipo e as variáveis próprias.
        $this->assertSame('X ${Outra} ${Logo_escritório}', DocumentVariables::resolveTitleVariables('X ${Outra} ${Logo_escritório}', $values));
        $this->assertTrue(DocumentVariables::hasTitleVariables('a ${x}'));
        $this->assertFalse(DocumentVariables::hasTitleVariables('a {x}'));
        $this->assertSame('${Nome_pessoa}', DocumentVariables::variableToken('Nome_pessoa'));
    }

    public function test_variaveis_invalidas_no_nome_e_mensagens(): void
    {
        $this->assertSame([], DocumentVariables::invalidTitleVariables('Acordo - ${Nome_pessoa} ${CPF/CNPJ_pessoa}'));
        $one = DocumentVariables::invalidTitleVariables('${Nome_cliente} ${Nome_cliente}');
        $this->assertSame(['${Nome_cliente}'], $one);
        $this->assertSame('A variável ${Nome_cliente} não existe.', DocumentVariables::invalidTitleVariablesMessage($one));
        $many = DocumentVariables::invalidTitleVariables('${A} ${B} ${ Logo_escritório }');
        $this->assertSame('As variáveis ${A}, ${B} não existem. O logotipo não pode ir no nome do arquivo.', DocumentVariables::invalidTitleVariablesMessage($many));
        $this->assertSame('O logotipo não pode ir no nome do arquivo.', DocumentVariables::invalidTitleVariablesMessage(['${Logo_escritório}']));
    }

    public function test_variaveis_proprias_do_modelo(): void
    {
        $this->assertTrue(DocumentVariables::isCustomVariableName('Valor_acordado'));
        $this->assertTrue(DocumentVariables::isCustomVariableName('Ação/2'));
        $this->assertFalse(DocumentVariables::isCustomVariableName(''));
        $this->assertFalse(DocumentVariables::isCustomVariableName('Nome_pessoa'));
        $this->assertFalse(DocumentVariables::isCustomVariableName('a{b'));
        $this->assertFalse(DocumentVariables::isCustomVariableName("a\nb"));
        $this->assertTrue(DocumentVariables::isCustomVariableName(str_repeat('a', 60)));
        $this->assertFalse(DocumentVariables::isCustomVariableName(str_repeat('a', 61)));
        $this->assertSame([['name' => 'x', 'label' => 'X']], DocumentVariables::readCustomVariables([['name' => 'x', 'label' => 'X', 'extra' => 1], ['name' => 1, 'label' => 'n'], null, 'texto']));
        $this->assertSame([], DocumentVariables::readCustomVariables(null));
        $this->assertSame([], DocumentVariables::readCustomVariables(['name' => 'x', 'label' => 'X']));
        $names = DocumentVariables::documentVariableNames();
        $this->assertCount(65, $names);
        $this->assertArrayHasKey('CPF/CNPJ_escritório', $names);
        $this->assertCount(7, DocumentVariables::DOCUMENT_VARIABLE_GROUPS);
    }

    public function test_endereco_e_data_de_hoje(): void
    {
        $this->assertSame('Av. Paulista, 1000, Sala 2, Bela Vista, São Paulo/SP, CEP 01310-100', TemplatesService::formatAddress(['street' => 'Av. Paulista', 'number' => '1000', 'complement' => 'Sala 2', 'district' => 'Bela Vista', 'city' => 'São Paulo', 'state' => 'SP', 'zipCode' => '01310-100']));
        $this->assertSame('Rua A, Recife', TemplatesService::formatAddress(['street' => 'Rua A', 'city' => 'Recife', 'complement' => '  ']));
        $this->assertSame('', TemplatesService::formatAddress(null));
        $this->assertSame('', TemplatesService::formatAddress('texto'));
        // 01:30 UTC ainda é o dia anterior em São Paulo.
        $this->assertSame(['short' => '30/09/2026', 'long' => '30 de setembro de 2026'], TemplatesService::todayParts(Carbon::parse('2026-10-01T01:30:00Z')));
        $this->assertSame(['short' => '05/03/2026', 'long' => '5 de março de 2026'], TemplatesService::todayParts(Carbon::parse('2026-03-05T15:00:00Z')));
    }

    public function test_esquemas_de_link_atualizacao_e_lista(): void
    {
        $link = static fn (string $url) => Schemas::documentLink()->safeParse(['url' => $url, 'description' => 'd']);
        $this->assertSame('https://exemplo.com.br/doc', $link('  exemplo.com.br/doc ')['data']['url']);
        $this->assertSame('http://exemplo.com.br:8080/a?b=1#c', $link('http://exemplo.com.br:8080/a?b=1#c')['data']['url']);
        foreach (['javascript:alert(1)', 'ftp://exemplo.com/a', 'https://usuario@exemplo.com', 'https://', 'https://exem plo.com', 'https://exemplo.com:99999', 'mailto:a@b.com'] as $invalid) {
            $this->assertFalse($link($invalid)['success'], $invalid);
        }
        $this->assertSame('Link muito longo', $link('https://a.test/'.str_repeat('a', 2000))['error']->fieldErrors()[0]['message']);

        // Atualização: ausente não altera (chave omitida); '' ou null desvincula.
        $update = Schemas::documentUpdate()->parse(['matterId' => '', 'contactId' => null, 'consultationId' => 'abc', 'shareWithClient' => 'on']);
        $this->assertSame(['matterId' => null, 'consultationId' => 'abc', 'contactId' => null, 'shareWithClient' => true], $update);
        $this->assertSame([], Schemas::documentUpdate()->parse([]));
        $this->assertFalse(Schemas::documentUpdate()->parse(['shareWithClient' => '0'])['shareWithClient']);
        $this->assertFalse(Schemas::documentUpdate()->safeParse(['shareWithClient' => 'sim'])['success']);

        $query = Schemas::documentListQuery()->parse(['kind' => ['FILE', 'LINK, STANDARD'], 'responsibleId' => 'a, b,,']);
        $this->assertSame(['FILE', 'LINK', 'STANDARD'], $query['kind']);
        $this->assertSame(['a', 'b'], $query['responsibleId']);
        $this->assertSame(25, $query['limit']);
        $this->assertArrayNotHasKey('origin', $query);

        $batch = Schemas::documentBatch()->safeParse(['ids' => ['a'], 'action' => 'RESPONSIBLE']);
        $this->assertSame([['path' => 'responsibleId', 'message' => 'Escolha o responsável']], $batch['error']->fieldErrors());
        $generated = Schemas::generatedDocument()->safeParse(['templateId' => '', 'title' => 't', 'responsibleId' => '']);
        $this->assertSame(['Escolha o modelo', 'Escolha o responsável'], array_column($generated['error']->fieldErrors(), 'message'));
        $this->assertSame('DOCX', Schemas::generatedDocument()->parse(['templateId' => 't', 'title' => 't', 'responsibleId' => 'u'])['format']);
    }
}
