<?php

namespace Tests\Feature;

use App\Core\Services\StorageService;
use App\Models\Document;
use App\Models\DocumentTemplate;
use App\Models\Tenant;
use Tests\TestCase;

/**
 * Documentos por HTTP real: o corpo multipart interpretado pelo PHP (nomes UTF-8, vários arquivos) e a troca simultânea do
 * arquivo de um modelo Word (documents-docx.api.test.ts, "modelos Word sob concorrência").
 */
class DocumentsHttpTest extends TestCase
{
    use DocumentsHttpHarness;

    private const FIELDS = ['title' => 'Acordo Word', 'fileName' => 'Acordo - ${Nome_pessoa}', 'customVariables' => '[{"name":"Valor_acordado","label":"Valor do acordo"}]'];

    protected function setUp(): void
    {
        parent::setUp();
        $this->startServer();
    }

    protected function tearDown(): void
    {
        $this->stopServer();
        parent::tearDown();
    }

    public function test_multipart_real_nome_utf8_chega_correto_e_varios_arquivos_em_files_colchetes(): void
    {
        ['client' => $c, 'tenant' => $tenant] = $this->createTenantWithOwner();
        [$body, $type] = self::multipartBody([
            ['description', 'Petições do caso'],
            ['shareWithClient', 'true'],
            ['files[]', 'conteúdo do arquivo A', 'Petição inicial.txt', 'text/plain'],
            ['files[]', '%PDF-1.7 arquivo B', 'procuração.pdf', 'application/pdf'],
        ]);
        $res = $this->send($this->curlRaw($c, 'POST', '/documents', $body, $type));
        $this->assertSame(201, $res['status'], $res['raw']);
        $this->assertSame(['Petição inicial.txt', 'procuração.pdf'], array_column($res['body'], 'fileName'));
        $this->assertSame(['text/plain', 'application/pdf'], array_column($res['body'], 'mimeType'));
        $this->assertSame([true, true], array_column($res['body'], 'shareWithClient'));
        $this->assertSame('Petições do caso', $res['body'][0]['description']);
        $stored = Document::admin()->find($res['body'][0]['id']);
        $this->assertSame('conteúdo do arquivo A', app(StorageService::class)->getBuffer($stored->storageKey));
        $this->assertSame(strlen('conteúdo do arquivo A') + strlen('%PDF-1.7 arquivo B'), (int) Tenant::admin()->where('id', $tenant->id)->value('storageUsedBytes'));

        // Um arquivo no campo `files` (sem colchetes) ou `file` segue aceito, como no original.
        foreach (['files', 'file'] as $field) {
            [$single, $singleType] = self::multipartBody([['description', "Campo $field"], [$field, 'um', 'único.txt', 'text/plain']]);
            $one = $this->send($this->curlRaw($c, 'POST', '/documents', $single, $singleType));
            $this->assertSame(201, $one['status'], $one['raw']);
            $this->assertSame(['único.txt'], array_column($one['body'], 'fileName'));
        }
    }

    /**
     * Partes repetidas com o mesmo nome (`files`, `files`) chegam todas, como no multer (REV-003: o corpo multipart é
     * interpretado por `App\Core\Http\Multipart` com `enable_post_data_reading = Off`; o parser nativo guardava só a última).
     */
    public function test_partes_repetidas_com_o_mesmo_nome_sem_colchetes_chegam_todas(): void
    {
        ['client' => $c] = $this->createTenantWithOwner();
        [$body, $type] = self::multipartBody([
            ['description', 'Repetidos'],
            ['files', 'primeiro', 'a.txt', 'text/plain'],
            ['files', 'segundo', 'b.txt', 'text/plain'],
        ]);
        $res = $this->send($this->curlRaw($c, 'POST', '/documents', $body, $type));
        $this->assertSame(201, $res['status'], $res['raw']);
        $this->assertSame(['a.txt', 'b.txt'], array_column($res['body'], 'fileName'));
    }

    public function test_salvar_dados_e_trocar_o_arquivo_do_modelo_ao_mesmo_tempo_nao_deixa_arquivo_removido(): void
    {
        if (! $this->engineAvailable()) {
            $this->markTestSkipped('Serviço Node (services/engine) fora do ar: o servidor de teste não usa Http::fake.');
        }
        ['client' => $c, 'tenant' => $tenant] = $this->createTenantWithOwner();
        $text = 'Eu, ${Nome_pessoa}, concordo com ${Valor_acordado}.';
        [$body, $type] = self::multipartBody([...array_map(static fn (string $k) => [$k, self::FIELDS[$k]], array_keys(self::FIELDS)), ['file', self::docx($text), 'acordo.docx', 'application/octet-stream']]);
        $created = $this->send($this->curlRaw($c, 'POST', '/document-templates/docx', $body, $type));
        $this->assertSame(201, $created['status'], $created['raw']);
        $id = $created['body']['id'];

        $replacement = self::docx('Versão nova: ${Nome_pessoa} aceita ${Valor_acordado}. Texto adicional.');
        [$upload, $uploadType] = self::multipartBody([...array_map(static fn (string $k) => [$k, self::FIELDS[$k]], array_keys(self::FIELDS)), ['file', $replacement, 'acordo-v2.docx', 'application/octet-stream']]);
        $this->holdRows('SELECT id FROM "DocumentTemplate" WHERE id = ? FOR UPDATE', [$id]);
        // B envia outro arquivo e remove o anterior ao gravar; A já releu esse arquivo anterior para renomear o modelo.
        $responses = $this->runBlocked([
            $this->curlRaw($c, 'POST', "/document-templates/$id/docx", $upload, $uploadType),
            $this->curlJson($c, 'POST', "/document-templates/$id/docx", ['title' => 'Acordo renomeado'] + self::FIELDS),
        ]);
        // A troca do arquivo sempre grava; a renomeação que leu o arquivo antigo perde (409) quando grava depois dela.
        $this->assertSame(201, $responses[0]['status'], json_encode($responses));
        $this->assertContains($responses[1]['status'], [201, 409], json_encode($responses));
        if ($responses[1]['status'] === 409) {
            $this->assertSame('TEMPLATE_CHANGED', $responses[1]['body']['error']['code']);
        }

        $saved = DocumentTemplate::admin()->findOrFail($id);
        $this->assertSame('acordo-v2.docx', $saved->sourceName);
        $this->assertSame('Acordo Word', $saved->title);
        $bytes = app(StorageService::class)->getBuffer($saved->storageKey);
        $this->assertSame($replacement, $bytes);
        $this->assertSame($saved->sizeBytes, strlen($bytes));
        $this->assertNull(app(StorageService::class)->size($created['body']['storageKey']));
        $this->assertSame($saved->sizeBytes, (int) Tenant::admin()->where('id', $tenant->id)->value('storageUsedBytes'));
        $download = $this->send($this->curlRaw($c, 'GET', "/document-templates/$id/download", '', 'application/json'));
        $this->assertSame(200, $download['status']);
        $this->assertSame($replacement, $download['raw']);
    }
}
