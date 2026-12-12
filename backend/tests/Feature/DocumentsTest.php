<?php

namespace Tests\Feature;

use App\Core\Services\SettingsService;
use App\Core\Services\StorageService;
use App\Core\Shared\Validators;
use App\Models\AuditLog;
use App\Models\Contact;
use App\Models\Document;
use App\Models\Matter;
use App\Models\Tenant;
use App\Modules\Tenants\TemplatesSeed;
use Illuminate\Http\UploadedFile;
use Illuminate\Support\Carbon;
use Illuminate\Support\Facades\Http;
use Illuminate\Testing\TestResponse;
use ReflectionProperty;
use Tests\ApiClient;
use Tests\TestCase;

/** Porte de apps/api/test/documents.api.test.ts e dos casos de documentos em list-bulk-actions, review e office-authorization. */
class DocumentsTest extends TestCase
{
    private function used(string $tenantId): int
    {
        return (int) Tenant::admin()->where('id', $tenantId)->value('storageUsedBytes');
    }

    /** @return array{contact: Contact, matter: Matter} */
    private function seedClient(array $t): array
    {
        $tenantId = $t['tenant']->id;
        $ownerId = $t['user']->id;

        return [
            'contact' => Contact::admin()->create([
                'tenantId' => $tenantId, 'kind' => 'PERSON', 'isClient' => true, 'name' => 'Maria Teste '.self::uid(), 'nationality' => 'brasileira', 'maritalStatus' => 'MARRIED', 'profession' => 'Engenheira',
                'documents' => ['cpf' => Validators::cpfFromBase('123456789')],
                'addresses' => [['zipCode' => '01310-100', 'street' => 'Av. Paulista', 'number' => '1000', 'district' => 'Bela Vista', 'city' => 'São Paulo', 'state' => 'SP']],
                'createdById' => $ownerId,
            ]),
            'matter' => Matter::admin()->create(['tenantId' => $tenantId, 'type' => 'LAWSUIT', 'title' => 'Ação de cobrança '.self::uid(), 'cnjNumber' => '00012345620268260100', 'responsibleId' => $ownerId, 'createdById' => $ownerId]),
        ];
    }

    /**
     * Vários arquivos no mesmo campo e tipo declarado, que `ApiClient::upload` não cobre.
     *
     * @param  list<array{0: string, 1: string, 2?: string}>  $files  conteúdo, nome e tipo declarado
     */
    private function multipart(ApiClient $c, string $path, array $files, array $fields = [], string $field = 'files'): TestResponse
    {
        $token = (new ReflectionProperty(ApiClient::class, 'sessionToken'))->getValue($c);
        $uploads = array_map(static function (array $f) {
            $tmp = tempnam(sys_get_temp_dir(), 'up');
            file_put_contents($tmp, $f[0]);

            return new UploadedFile($tmp, $f[1], $f[2] ?? null, null, true);
        }, $files);

        return $this->call('POST', '/api/v1'.$path, $fields, ['orvya_sid' => $token, 'orvya_csrf' => 'teste-csrf-token'], [$field => $uploads], ['HTTP_ACCEPT' => 'application/json', 'HTTP_X_CSRF_TOKEN' => 'teste-csrf-token', 'CONTENT_TYPE' => 'multipart/form-data; boundary=x']);
    }

    /** §10.7: se um arquivo do lote falha, nada do lote fica: nem documento, nem objeto no armazenamento, nem cota. */
    public function test_lote_com_falha_nao_deixa_documentos_objetos_nem_cota(): void
    {
        $t = $this->createTenantWithOwner();
        app(StorageService::class)->ensureBucket();
        $before = $this->used($t['tenant']->id);
        $storage = new class(app(SettingsService::class)) extends StorageService
        {
            /** @var list<string> */
            public array $keys = [];

            public function put(string $key, string $body, string $contentType = 'application/octet-stream', ?array $to = null): array
            {
                $this->keys[] = $key;
                if (count($this->keys) === 3) {
                    throw new \RuntimeException('Falha simulada no armazenamento');
                }

                return parent::put($key, $body, $contentType, $to);
            }
        };
        $this->app->instance(StorageService::class, $storage);

        $this->multipart($t['client'], '/documents', [['primeiro', 'a.txt'], ['segundo', 'b.txt'], ['terceiro', 'c.txt']], ['description' => 'Lote'])->assertStatus(500);

        $this->assertSame(0, Document::admin()->where('tenantId', $t['tenant']->id)->where('description', 'Lote')->count());
        $this->assertSame($before, $this->used($t['tenant']->id));
        $this->assertCount(3, $storage->keys);
        foreach (array_slice($storage->keys, 0, 2) as $key) {
            $exists = true;
            try {
                app(StorageService::class)->getBuffer($key);
            } catch (\Throwable) {
                $exists = false;
            }
            $this->assertFalse($exists, "O objeto $key deveria ter sido removido.");
        }
    }

    public function test_upload_multiplo_lista_download_e_exclusao_com_armazenamento(): void
    {
        $t = $this->createTenantWithOwner();
        $c = $t['client'];
        ['contact' => $contact, 'matter' => $matter] = $this->seedClient($t);
        $before = $this->used($t['tenant']->id);
        $a = 'conteúdo do arquivo A';
        $b = 'arquivo B';

        $res = $this->multipart($c, '/documents', [[$a, 'Petição inicial.txt', 'text/plain'], [$b, 'procuração.pdf', 'application/pdf']], ['description' => 'Petições do caso', 'matterId' => $matter->id, 'contactId' => $contact->id]);
        $res->assertStatus(201);
        $this->assertCount(2, $res->json());
        $this->assertSame('FILE', $res->json('0.kind'));
        $this->assertSame($matter->title, $res->json('0.matter.title'));
        $this->assertSame(['id' => $contact->id, 'name' => $contact->name], $res->json('0.contact'));
        $this->assertSame('Petição inicial.txt', $res->json('0.fileName'));
        $this->assertSame('procuração.pdf', $res->json('1.fileName'));
        // Texto mantém o tipo declarado; PDF declarado sem os bytes de PDF vira binário.
        $this->assertSame('text/plain', $res->json('0.mimeType'));
        $this->assertSame('application/octet-stream', $res->json('1.mimeType'));
        $this->assertSame(strlen($a), $res->json('0.sizeBytes'));
        $this->assertTrue($res->json('0.canEdit'));
        $this->assertArrayNotHasKey('contentHtml', $res->json('0'));
        $this->assertMatchesRegularExpression('/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/', $res->json('0.createdAt'));
        $this->assertSame(strlen($a) + strlen($b), $this->used($t['tenant']->id) - $before);

        $stored = Document::admin()->find($res->json('0.id'));
        $this->assertStringStartsWith("tenants/{$t['tenant']->id}/documents/", $stored->storageKey);
        $this->assertStringEndsWith('.txt', $stored->storageKey);

        $list = $c->get("/documents?matterId={$matter->id}");
        $list->assertOk();
        $this->assertSame(2, $list->json('total'));
        $this->assertCount(2, $c->get('/documents?q='.rawurlencode('petições'))->json('items'));

        $id = $res->json('0.id');
        $dl = $c->get("/documents/$id/download");
        $dl->assertOk();
        $this->assertStringContainsString('attachment', $dl->headers->get('Content-Disposition'));
        $this->assertStringContainsString("UTF-8''Peti%C3%A7%C3%A3o%20inicial.txt", $dl->headers->get('Content-Disposition'));
        $this->assertSame('text/plain', $dl->headers->get('Content-Type'));
        $this->assertSame($a, $dl->streamedContent());

        $c->del("/documents/$id")->assertStatus(204);
        $c->get("/documents/$id")->assertStatus(404);
        $this->assertSame(strlen($b), $this->used($t['tenant']->id) - $before);
    }

    public function test_campo_file_e_nomes_derivados_de_files_sao_aceitos_e_outros_campos_ignorados(): void
    {
        $t = $this->createTenantWithOwner();
        $c = $t['client'];
        $this->multipart($c, '/documents', [['um', 'a.txt']], ['description' => 'Campo file'], 'file')->assertStatus(201);
        $this->multipart($c, '/documents', [['dois', 'b.txt']], ['description' => 'Campo files_1'], 'files_1')->assertStatus(201);
        $this->multipart($c, '/documents', [['tres', 'c.txt']], ['description' => 'Outro campo'], 'anexo')->assertStatus(422)->assertJsonPath('error.details.fieldErrors.0.path', 'files');
    }

    public function test_limites_de_quantidade_e_tamanho_do_envio(): void
    {
        $t = $this->createTenantWithOwner();
        $c = $t['client'];
        $files = array_map(static fn (int $i) => ['x', "a$i.txt"], range(1, 21));
        $this->multipart($c, '/documents', $files, ['description' => 'Excesso'])->assertStatus(400);
        $this->assertSame(0, Document::admin()->where('tenantId', $t['tenant']->id)->count());

        $tmp = tempnam(sys_get_temp_dir(), 'up');
        $handle = fopen($tmp, 'r+');
        ftruncate($handle, 25 * 1024 * 1024 + 1);
        fclose($handle);
        $token = (new ReflectionProperty(ApiClient::class, 'sessionToken'))->getValue($c);
        $big = $this->call('POST', '/api/v1/documents', ['description' => 'Grande'], ['orvya_sid' => $token, 'orvya_csrf' => 'teste-csrf-token'], ['files' => [new UploadedFile($tmp, 'grande.pdf', null, null, true)]], ['HTTP_ACCEPT' => 'application/json', 'HTTP_X_CSRF_TOKEN' => 'teste-csrf-token', 'CONTENT_TYPE' => 'multipart/form-data; boundary=x']);
        $big->assertStatus(413)->assertJsonPath('error.code', 'PAYLOAD_TOO_LARGE');
    }

    public function test_nao_grava_nem_serve_conteudo_ativo_pelo_tipo_declarado(): void
    {
        $t = $this->createTenantWithOwner();
        $c = $t['client'];
        $up = $this->multipart($c, '/documents', [['<script>alert(1)</script>', 'x.pdf', 'text/html']], ['description' => 'Disfarçado']);
        $up->assertStatus(201);
        $this->assertSame('application/octet-stream', $up->json('0.mimeType'));
        $id = $up->json('0.id');
        $this->assertSame('application/octet-stream', $c->get("/documents/$id/download")->headers->get('Content-Type'));

        // Arquivo antigo: o banco ainda traz o tipo declarado na época.
        Document::admin()->where('id', $id)->update(['mimeType' => 'text/html']);
        $legacy = $c->get("/documents/$id/download");
        $this->assertSame('application/octet-stream', $legacy->headers->get('Content-Type'));
        $this->assertSame('sandbox', $legacy->headers->get('Content-Security-Policy'));
        $this->assertSame('nosniff', $legacy->headers->get('X-Content-Type-Options'));
        $this->assertStringContainsString('no-store', $legacy->headers->get('Cache-Control'));
    }

    public function test_valida_descricao_obrigatoria_e_link(): void
    {
        $t = $this->createTenantWithOwner();
        $c = $t['client'];
        $c->upload('/documents', 'files', 'x', 'a.txt', [])->assertStatus(422)->assertJsonPath('error.details.fieldErrors.0.path', 'description');
        $c->post('/documents/link', ['url' => 'https://exemplo.com.br', 'description' => str_repeat('x', 501)])->assertStatus(422)->assertJsonPath('error.details.fieldErrors.0.message', 'Máximo de 500 caracteres');
        $c->post('/documents/link', ['description' => 'Link', 'url' => 'javascript:alert(1)'])->assertStatus(422);

        $ok = $c->post('/documents/link', ['url' => 'exemplo.com.br/doc', 'description' => 'Contrato no drive']);
        $ok->assertStatus(201);
        $this->assertSame('https://exemplo.com.br/doc', $ok->json('url'));
        $this->assertSame('LINK', $ok->json('kind'));
        $dl = $c->get('/documents/'.$ok->json('id').'/download');
        $dl->assertStatus(302);
        $this->assertSame('https://exemplo.com.br/doc', $dl->headers->get('Location'));
    }

    public function test_redirecionamento_do_link_escapa_caracteres_como_o_express(): void
    {
        $t = $this->createTenantWithOwner();
        $c = $t['client'];
        $id = $c->post('/documents/link', ['url' => 'https://exemplo.com.br/ação?x=1%202', 'description' => 'Acentuado'])->json('id');
        $this->assertSame('https://exemplo.com.br/a%C3%A7%C3%A3o?x=1%202', $c->get("/documents/$id/download")->headers->get('Location'));
    }

    public function test_documento_padrao_preenche_variaveis_e_exporta_pdf_e_docx(): void
    {
        Http::fake([
            '*/v1/documents/html/pdf' => Http::response('%PDF-1.7 teste', 200, ['Content-Type' => 'application/pdf']),
            '*/v1/documents/html/docx' => Http::response('PK docx', 200, ['Content-Type' => 'application/vnd.openxmlformats-officedocument.wordprocessingml.document']),
        ]);
        $t = $this->createTenantWithOwner();
        $c = $t['client'];
        ['contact' => $contact, 'matter' => $matter] = $this->seedClient($t);
        // Escritórios novos começam sem modelos; o teste cadastra o de exemplo.
        $this->assertCount(0, $c->get('/document-templates')->json());
        $sample = collect(TemplatesSeed::DOCUMENT_TEMPLATES_SEED)->firstWhere('title', 'Procuração PF');
        $c->post('/document-templates', ['title' => $sample['title'], 'contentHtml' => $sample['html']])->assertStatus(201);
        $templates = $c->get('/document-templates');
        $templates->assertOk();
        $tpl = collect($templates->json())->firstWhere('title', 'Procuração PF');
        $this->assertSame($t['user']->name, $tpl['authorName']);
        $this->assertContains('Cliente', array_column($c->get('/document-templates/variables')->json(), 'group'));

        $preview = $c->post("/document-templates/{$tpl['id']}/render", ['clientId' => $contact->id, 'matterId' => $matter->id]);
        $preview->assertOk();
        $this->assertStringContainsString($contact->name, $preview->json('contentHtml'));

        $doc = $c->post('/documents/from-template', ['templateId' => $tpl['id'], 'clientId' => $contact->id, 'matterId' => $matter->id, 'title' => 'Procuração — Maria']);
        $doc->assertStatus(201);
        $this->assertSame('STANDARD', $doc->json('kind'));
        $this->assertSame($tpl['id'], $doc->json('template.id'));
        $html = $doc->json('contentHtml');
        $this->assertStringContainsString($contact->name, $html);
        $this->assertStringContainsString('123.456.789-09', $html);
        $this->assertStringContainsString('Av. Paulista, 1000', $html);
        $this->assertStringContainsString('casado(a)', $html);
        $this->assertStringContainsString(str_replace('&', '&amp;', $t['tenant']->name), $html);
        $this->assertStringContainsString($matter->title, $html);
        $this->assertStringNotContainsString('{{', $html);

        $id = $doc->json('id');
        $upd = $c->put("/documents/$id", ['contentHtml' => '<p>Texto <strong>editado</strong><script>alert(1)</script></p>']);
        $upd->assertOk();
        $this->assertSame('<p>Texto <strong>editado</strong></p>', $upd->json('contentHtml'));

        $pdf = $c->get("/documents/$id/export?format=pdf");
        $pdf->assertOk();
        $this->assertSame('application/pdf', $pdf->headers->get('Content-Type'));
        $this->assertStringStartsWith('%PDF', $pdf->getContent());
        $this->assertStringContainsString('filename*=UTF-8', $pdf->headers->get('Content-Disposition'));
        $docx = $c->get("/documents/$id/export?format=docx");
        $docx->assertOk();
        $this->assertStringStartsWith('PK', $docx->getContent());
        $this->assertStringContainsString('wordprocessingml', $docx->headers->get('Content-Type'));
        // O download de documento padrão sem arquivo sai como PDF.
        $this->assertSame('application/pdf', $c->get("/documents/$id/download")->headers->get('Content-Type'));
        // Sem título embutido no arquivo (documento limpo, 2.8.0): o nome vem da descrição, no Content-Disposition.
        Http::assertSent(static fn ($request) => str_ends_with($request->url(), '/v1/documents/html/pdf') && $request['title'] === '' && str_contains($request['html'], 'editado'));
    }

    public function test_variavel_sem_valor_vira_linha_e_desconhecida_fica_como_esta(): void
    {
        $t = $this->createTenantWithOwner();
        $c = $t['client'];
        $contact = Contact::admin()->create(['tenantId' => $t['tenant']->id, 'kind' => 'PERSON', 'name' => 'Ana & Bia <X>', 'createdById' => $t['user']->id]);
        $tpl = $c->post('/document-templates', ['title' => 'Mínimo', 'contentHtml' => '<p>{{ CLIENTE.NOME }} / {{cliente.profissao}} / {{outro.campo}}</p>'])->json('id');
        $body = $c->post("/document-templates/$tpl/render", ['clientId' => $contact->id]);
        $body->assertOk();
        $this->assertSame('<p>Ana &amp; Bia &lt;X&gt; / ____________________ / {{outro.campo}}</p>', $body->json('contentHtml'));
        $this->assertSame($tpl, $body->json('templateId'));
    }

    public function test_modelos_somente_administradores_e_html_sanitizado(): void
    {
        ['client' => $c, 'tenant' => $tenant] = $this->createTenantWithOwner();
        $created = $c->post('/document-templates', ['title' => 'Declaração de hipossuficiência', 'contentHtml' => '<p>Eu, {{cliente.nome}}, declaro…</p><img src=x onerror=alert(1)>']);
        $created->assertStatus(201);
        $this->assertSame('<p>Eu, {{cliente.nome}}, declaro…</p>', $created->json('contentHtml'));
        ['client' => $member] = $this->addMember($tenant->id, 'AUTONOMOUS_LAWYER');
        $member->post('/document-templates', ['title' => 'X', 'contentHtml' => '<p>x</p>'])->assertStatus(403);
        $member->get('/document-templates')->assertOk();
        $id = $created->json('id');
        $this->assertSame('Declaração', $c->put("/document-templates/$id", ['title' => 'Declaração', 'contentHtml' => '<p>ok</p>'])->json('title'));
        $c->del("/document-templates/$id")->assertStatus(204);
        $this->assertSame(1, AuditLog::admin()->where('tenantId', $tenant->id)->where('action', 'documentTemplate.delete')->where('entityId', $id)->count());
    }

    public function test_isolamento_documento_e_modelo_de_outro_escritorio(): void
    {
        ['client' => $a] = $this->createTenantWithOwner();
        ['client' => $b] = $this->createTenantWithOwner();
        $id = $a->upload('/documents', 'files', 'segredo', 'segredo.txt', ['description' => 'Sigiloso'])->json('0.id');
        $b->get("/documents/$id")->assertStatus(404);
        $b->get("/documents/$id/download")->assertStatus(404);
        $b->put("/documents/$id", ['description' => 'x'])->assertStatus(404);
        $b->del("/documents/$id")->assertStatus(404);
        $tpl = $a->post('/document-templates', ['title' => 'Modelo isolado', 'contentHtml' => '<p>{{cliente.nome}}</p>'])->json('id');
        $b->get("/document-templates/$tpl")->assertStatus(404);
        $b->post('/documents/from-template', ['templateId' => $tpl, 'clientId' => 'x', 'title' => 'x'])->assertStatus(422);
        $this->assertNotContains($id, array_column($b->get('/documents')->json('items'), 'id'));
    }

    public function test_armazenamento_ilimitado_aceita_o_envio_e_conta_o_espaco(): void
    {
        ['client' => $c, 'tenant' => $tenant] = $this->createTenantWithOwner();
        // Um limite personalizado antigo, de 10 bytes, não recusa mais nada: o armazenamento é ilimitado.
        $tenant->update(['customLimits' => ['storageBytes' => ['value' => 10]]]);
        $res = $c->upload('/documents', 'files', 'mais de dez bytes aqui', 'grande.txt', ['description' => 'Grande']);
        $res->assertStatus(201);
        $this->assertSame(strlen('mais de dez bytes aqui'), $this->used($tenant->id));
    }

    public function test_devolve_a_reserva_quando_o_armazenamento_falha(): void
    {
        ['client' => $c, 'tenant' => $tenant] = $this->createTenantWithOwner();
        $this->app->instance(StorageService::class, new class(app(SettingsService::class)) extends StorageService
        {
            public function put(string $key, string $body, string $contentType = 'application/octet-stream', ?array $to = null): array
            {
                throw new \RuntimeException('S3 indisponível');
            }
        });
        $c->upload('/documents', 'files', 'conteudo', 'a.txt', ['description' => 'Falha'])->assertStatus(500);
        $this->assertSame(0, $this->used($tenant->id));
        $this->assertSame(0, Document::admin()->where('tenantId', $tenant->id)->count());
    }

    public function test_minuta_sem_modelo_sanitiza_e_nao_compartilha(): void
    {
        Http::fake(['*/v1/documents/html/docx' => Http::response('PK docx', 200)]);
        $t = $this->createTenantWithOwner();
        $c = $t['client'];
        ['matter' => $matter] = $this->seedClient($t);
        $created = $c->post('/documents/draft', ['description' => 'Minuta revisada', 'contentHtml' => '<p>Texto revisado</p><script>alert(1)</script>', 'matterId' => $matter->id, 'shareWithClient' => true]);
        $created->assertStatus(201);
        $this->assertStringContainsString('Texto revisado', $created->json('contentHtml'));
        $this->assertStringNotContainsString('<script', $created->json('contentHtml'));
        $this->assertFalse($created->json('shareWithClient'));
        $id = $created->json('id');
        $c->get("/documents/$id")->assertOk();
        $download = $c->get("/documents/$id/export?format=docx");
        $download->assertOk();
        $this->assertStringContainsString('officedocument.wordprocessingml', $download->headers->get('Content-Type'));
        ['client' => $other] = $this->createTenantWithOwner();
        $other->get("/documents/$id")->assertStatus(404);
    }

    public function test_export_recusa_arquivo_comum_e_formato_indisponivel(): void
    {
        ['client' => $c] = $this->createTenantWithOwner();
        $id = $c->upload('/documents', 'files', 'x', 'a.txt', ['description' => 'Arquivo'])->json('0.id');
        $c->get("/documents/$id/export?format=pdf")->assertStatus(422)->assertJsonPath('error.code', 'DOCUMENT_NOT_STANDARD');
        $c->get("/documents/$id/export?format=odt")->assertStatus(422)->assertJsonPath('error.code', 'VALIDATION_ERROR');
    }

    public function test_lote_compartilha_descompartilha_e_informa_falhas(): void
    {
        ['client' => $a, 'tenant' => $tenant] = $this->createTenantWithOwner();
        ['client' => $b] = $this->createTenantWithOwner();
        $contact = $a->post('/contacts', ['name' => 'Cliente do documento'])->json();
        $doc = $a->post('/documents/link', ['description' => 'Documento do lote', 'url' => 'https://example.test/documento', 'contactId' => $contact['id']])->json();
        $foreign = $b->post('/documents/link', ['description' => 'Documento de outro escritório', 'url' => 'https://example.test/outro'])->json();
        $added = $a->post('/documents/batch', ['ids' => [$doc['id'], $foreign['id']], 'action' => 'SHARE']);
        $added->assertStatus(201);
        $this->assertSame([$doc['id']], $added->json('updated'));
        $this->assertSame([$foreign['id']], $added->json('failed'));
        $got = $a->get("/documents/{$doc['id']}")->json();
        $this->assertSame($contact['id'], $got['contactId']);
        $this->assertTrue($got['shareWithClient']);
        $a->post('/documents/batch', ['ids' => [$doc['id']], 'action' => 'UNSHARE']);
        $this->assertFalse($a->get("/documents/{$doc['id']}")->json('shareWithClient'));
        ['client' => $collaborator] = $this->addMember($tenant->id, 'COLLABORATOR');
        $this->assertSame([$doc['id']], $collaborator->post('/documents/batch', ['ids' => [$doc['id']], 'action' => 'SHARE'])->json('failed'));
        $a->post('/documents/batch', ['ids' => [$doc['id']], 'action' => 'RESPONSIBLE'])->assertStatus(422)->assertJsonPath('error.details.fieldErrors.0.path', 'responsibleId');
    }

    public function test_processo_privado_oculta_documento_e_vinculos(): void
    {
        $owner = $this->createTenantWithOwner();
        ['client' => $lawyer] = $this->addMember($owner['tenant']->id, 'AUTONOMOUS_LAWYER');
        $matter = Matter::admin()->create(['tenantId' => $owner['tenant']->id, 'type' => 'LAWSUIT', 'title' => 'Sigiloso '.self::uid(), 'visibility' => 'PRIVATE', 'responsibleId' => $owner['user']->id, 'createdById' => $owner['user']->id]);
        $doc = Document::admin()->create(['tenantId' => $owner['tenant']->id, 'matterId' => $matter->id, 'kind' => 'STANDARD', 'description' => 'Documento '.self::uid(), 'contentHtml' => '<p>Sigiloso</p>', 'responsibleId' => $owner['user']->id, 'createdById' => $owner['user']->id]);
        $list = $lawyer->get('/documents?q='.rawurlencode($doc->description));
        $list->assertOk();
        $this->assertSame(0, $list->json('total'));
        foreach (['', '/download', '/export?format=pdf'] as $suffix) {
            $lawyer->get("/documents/{$doc->id}$suffix")->assertStatus(404);
        }
        $lawyer->put("/documents/{$doc->id}", ['description' => 'Alteração'])->assertStatus(404);
        $lawyer->del("/documents/{$doc->id}")->assertStatus(404);
        $lawyer->post('/documents/link', ['description' => 'Vínculo indevido', 'url' => 'https://example.com', 'matterId' => $matter->id])->assertStatus(422)->assertJsonPath('error.details.fieldErrors.0.path', 'matterId');
        $template = $owner['client']->post('/document-templates', ['title' => 'Modelo '.self::uid(), 'contentHtml' => '<p>{{processo.titulo}}</p>'])->json('id');
        $lawyer->post("/document-templates/$template/render", ['matterId' => $matter->id])->assertStatus(422);
        $owner['client']->get("/documents/{$doc->id}")->assertOk();
    }

    public function test_documento_desvinculado_de_processo_restrito_segue_restrito(): void
    {
        $owner = $this->createTenantWithOwner();
        $creator = $this->addMember($owner['tenant']->id, 'AUTONOMOUS_LAWYER');
        $colleague = $this->addMember($owner['tenant']->id, 'AUTONOMOUS_LAWYER');
        $matter = Matter::admin()->create(['tenantId' => $owner['tenant']->id, 'type' => 'CASE', 'title' => 'Restrito', 'visibility' => 'PRIVATE', 'responsibleId' => $creator['user']->id, 'createdById' => $creator['user']->id]);
        $doc = Document::admin()->create(['tenantId' => $owner['tenant']->id, 'matterId' => null, 'restrictedMatterId' => $matter->id, 'kind' => 'LINK', 'description' => 'Peça', 'url' => 'https://example.com', 'responsibleId' => $creator['user']->id, 'createdById' => $creator['user']->id]);
        $colleague['client']->get("/documents/{$doc->id}")->assertStatus(404);
        $colleague['client']->get("/documents/{$doc->id}/download")->assertStatus(404);
        $creator['client']->get("/documents/{$doc->id}")->assertOk();
        $owner['client']->get("/documents/{$doc->id}")->assertOk();
    }

    public function test_quem_pode_editar_e_vinculos_na_atualizacao(): void
    {
        $owner = $this->createTenantWithOwner();
        ['client' => $c, 'tenant' => $tenant] = $owner;
        $lawyer = $this->addMember($tenant->id, 'AUTONOMOUS_LAWYER');
        ['matter' => $matter] = $this->seedClient($owner);
        $doc = $c->post('/documents/link', ['description' => 'Original', 'url' => 'https://a.test/1', 'matterId' => $matter->id])->json();
        $this->assertSame($owner['user']->id, $doc['responsibleId']);
        $this->assertFalse($lawyer['client']->get("/documents/{$doc['id']}")->json('canEdit'));
        $lawyer['client']->put("/documents/{$doc['id']}", ['description' => 'Tentativa'])->assertStatus(403);

        $c->put("/documents/{$doc['id']}", ['responsibleId' => 'inexistente'])->assertStatus(422)->assertJsonPath('error.details.fieldErrors.0.message', 'Responsável não encontrado');
        $c->put("/documents/{$doc['id']}", ['contactId' => 'inexistente'])->assertStatus(422)->assertJsonPath('error.details.fieldErrors.0.path', 'contactId');

        // Ausente mantém; '' ou null desvincula; o responsável só muda quando informado.
        $kept = $c->put("/documents/{$doc['id']}", ['description' => 'Novo título', 'url' => 'nova.test/2']);
        $kept->assertOk();
        $this->assertSame($matter->id, $kept->json('matterId'));
        $this->assertSame($matter->title, $kept->json('matter.title'));
        $this->assertSame('https://nova.test/2', $kept->json('url'));
        $cleared = $c->put("/documents/{$doc['id']}", ['matterId' => '', 'responsibleId' => null]);
        $cleared->assertOk();
        $this->assertNull($cleared->json('matterId'));
        $this->assertNull($cleared->json('matter'));
        $this->assertSame($owner['user']->id, $cleared->json('responsibleId'));

        // Responsável pode editar sem ser o criador.
        $c->put("/documents/{$doc['id']}", ['responsibleId' => $lawyer['user']->id])->assertOk();
        $lawyer['client']->put("/documents/{$doc['id']}", ['description' => 'Pelo responsável'])->assertOk();
    }

    public function test_atualizacao_sem_alteracao_renova_updated_at_como_o_prisma(): void
    {
        ['client' => $c] = $this->createTenantWithOwner();
        $doc = $c->post('/documents/link', ['description' => 'Fixo', 'url' => 'https://a.test/1'])->json();
        Document::admin()->where('id', $doc['id'])->update(['updatedAt' => Carbon::parse('2026-01-01T00:00:00Z')]);
        $same = $c->put("/documents/{$doc['id']}", ['description' => 'Fixo']);
        $same->assertOk();
        $this->assertNotSame('2026-01-01T00:00:00.000Z', $same->json('updatedAt'));
    }

    public function test_substituir_arquivo_atualiza_armazenamento_e_remove_o_anterior(): void
    {
        ['client' => $c, 'tenant' => $tenant] = $this->createTenantWithOwner();
        $doc = $c->upload('/documents', 'files', 'conteúdo inicial grande', 'inicial.txt', ['description' => 'Original'])->json('0');
        $previousKey = Document::admin()->find($doc['id'])->storageKey;
        $initial = $this->used($tenant->id);

        $replaced = $c->upload("/documents/{$doc['id']}/file", 'file', 'menor', 'novo.pdf', ['description' => 'Novo arquivo']);
        $replaced->assertStatus(201);
        $this->assertSame('novo.pdf', $replaced->json('fileName'));
        $this->assertSame('Novo arquivo', $replaced->json('description'));
        $this->assertNull($replaced->json('contentHtml'));
        $this->assertSame($initial + strlen('menor') - strlen('conteúdo inicial grande'), $this->used($tenant->id));
        $this->assertSame('menor', $c->get("/documents/{$doc['id']}/download")->streamedContent());
        $this->assertNull(app(StorageService::class)->size($previousKey));

        $link = $c->post('/documents/link', ['description' => 'Link', 'url' => 'https://a.test/1'])->json('id');
        $c->upload("/documents/$link/file", 'file', 'x', 'x.txt')->assertStatus(422)->assertJsonPath('error.code', 'DOCUMENT_IS_LINK');
        $this->multipart($c, "/documents/{$doc['id']}/file", [['um', 'a.txt'], ['dois', 'b.txt']])->assertStatus(400);
        $c->post("/documents/{$doc['id']}/file", ['description' => 'Sem arquivo'])->assertStatus(422)->assertJsonPath('error.details.fieldErrors.0.path', 'file');
    }

    public function test_via_assinada_preservada_segue_imutavel_e_sai_como_documento_comum(): void
    {
        $t = $this->createTenantWithOwner();
        ['client' => $c, 'tenant' => $tenant] = $t;
        $source = $c->upload('/documents', 'files', 'original', 'o.pdf', ['description' => 'Origem'])->json('0');
        // A via assinada da assinatura digital descontinuada usa o mesmo objeto do PDF final do arquivo de evidências.
        $storage = app(StorageService::class);
        $signedKey = "tenants/{$tenant->id}/signatures/".self::uid().'.pdf';
        $storage->put($signedKey, 'assinado', 'application/pdf');
        $signed = Document::admin()->create(['tenantId' => $tenant->id, 'kind' => 'FILE', 'description' => 'Via assinada', 'fileName' => 's.pdf', 'mimeType' => 'application/pdf', 'storageKey' => $signedKey, 'sizeBytes' => 8, 'responsibleId' => $t['user']->id, 'createdById' => $t['user']->id]);
        Tenant::admin()->where('id', $tenant->id)->update(['storageUsedBytes' => $this->used($tenant->id) + 8]);

        // Documento comum: sem assinatura em andamento, exclui normalmente.
        $c->del("/documents/{$source['id']}")->assertStatus(204);
        // A via assinada continua sem troca de arquivo, para não apagar o PDF final guardado.
        $c->upload("/documents/{$signed->id}/file", 'file', 'x', 'x.txt')->assertStatus(409)->assertJsonPath('error.code', 'SIGNED_DOCUMENT_IMMUTABLE');
        $this->assertSame(8, $storage->size($signedKey));
        $c->get("/documents/{$signed->id}/download")->assertOk();

        $used = $this->used($tenant->id);
        $c->del("/documents/{$signed->id}")->assertStatus(204);
        $this->assertSame($used - 8, $this->used($tenant->id));
        $this->assertSame(8, $storage->size($signedKey));
    }

    public function test_filtros_ordenacao_e_paginacao_da_lista(): void
    {
        $t = $this->createTenantWithOwner();
        ['client' => $c, 'tenant' => $tenant, 'user' => $user] = $t;
        $lawyer = $this->addMember($tenant->id, 'AUTONOMOUS_LAWYER');
        $old = Document::admin()->create(['tenantId' => $tenant->id, 'kind' => 'LINK', 'description' => 'Antigo', 'url' => 'https://a.test', 'responsibleId' => $user->id, 'createdById' => $user->id, 'createdAt' => Carbon::parse('2026-01-10T12:00:00Z'), 'updatedAt' => Carbon::parse('2026-03-01T12:00:00Z')]);
        $new = Document::admin()->create(['tenantId' => $tenant->id, 'kind' => 'STANDARD', 'description' => 'Novo', 'contentHtml' => '<p>x</p>', 'responsibleId' => $lawyer['user']->id, 'createdById' => $user->id, 'createdAt' => Carbon::parse('2026-02-10T12:00:00Z'), 'updatedAt' => Carbon::parse('2026-02-11T12:00:00Z')]);

        $this->assertSame([$new->id, $old->id], array_column($c->get('/documents')->json('items'), 'id'));
        $this->assertSame([$old->id, $new->id], array_column($c->get('/documents?sort=UPDATED_DESC')->json('items'), 'id'));
        $this->assertSame([$new->id, $old->id], array_column($c->get('/documents?sort=UPDATED_ASC')->json('items'), 'id'));
        $this->assertSame([$old->id], array_column($c->get('/documents?kind=LINK')->json('items'), 'id'));
        $this->assertSame([$new->id], array_column($c->get('/documents?origin=STANDARD')->json('items'), 'id'));
        $this->assertCount(2, $c->get('/documents?kind=LINK,STANDARD')->json('items'));
        $this->assertSame([$new->id], array_column($c->get("/documents?responsibleId={$lawyer['user']->id}")->json('items'), 'id'));
        $this->assertSame([$old->id], array_column($c->get('/documents?createdFrom=2026-01-01&createdTo=2026-01-31')->json('items'), 'id'));
        $this->assertSame([$new->id], array_column($c->get('/documents?updatedFrom=2026-02-01&updatedTo=2026-02-28')->json('items'), 'id'));
        $c->get('/documents?createdFrom=2026-02-30')->assertStatus(422);

        $first = $c->get('/documents?limit=1');
        $this->assertSame(2, $first->json('total'));
        $this->assertNotNull($first->json('nextCursor'));
        $second = $c->get('/documents?limit=1&cursor='.$first->json('nextCursor'));
        $this->assertSame([$old->id], array_column($second->json('items'), 'id'));
        $this->assertNull($second->json('nextCursor'));
    }

    public function test_exige_sessao(): void
    {
        $this->call('GET', '/api/v1/documents', [], [], [], ['HTTP_ACCEPT' => 'application/json'])->assertStatus(401);
        $this->call('GET', '/api/v1/document-templates', [], [], [], ['HTTP_ACCEPT' => 'application/json'])->assertStatus(401);
    }

    /** Regra do guia: `%` e `_` na busca são texto, não curingas do LIKE (Db::likeEscape), como em SearchTest. */
    public function test_busca_trata_porcentagem_e_sublinhado_como_texto(): void
    {
        $t = $this->createTenantWithOwner();
        $doc = fn (string $description, ?string $fileName = null) => Document::admin()->create(['tenantId' => $t['tenant']->id, 'kind' => $fileName ? 'FILE' : 'STANDARD', 'description' => $description, 'fileName' => $fileName, 'contentHtml' => $fileName ? null : '<p>x</p>', 'responsibleId' => $t['user']->id, 'createdById' => $t['user']->id]);
        $doc('Acordo 100% quitado');
        $doc('Acordo 1000 parcelas');
        $doc('Contrato social', 'contrato_social_v2.pdf');
        $doc('Contrato social antigo', 'contratoXsocial.pdf');
        $doc('Barra \\ invertida');
        $search = fn (string $term) => array_column($t['client']->get('/documents?q='.rawurlencode($term))->assertOk()->json('items'), 'description');

        $this->assertSame(['Acordo 100% quitado'], $search('100%'));
        $this->assertSame([], $search('%%'));
        $this->assertSame([], $search('1_0%'));
        $this->assertSame(['Contrato social'], $search('o_s'));
        $this->assertSame(['Contrato social'], $search('_social_'));
        $this->assertSame(['Barra \\ invertida'], $search('\\'));
        $this->assertCount(2, $search('acordo'));
    }
}
