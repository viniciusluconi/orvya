<?php

namespace Tests\Feature;

use App\Core\Services\StorageService;
use App\Models\AuditLog;
use App\Models\Consultation;
use App\Models\ConsultationNote;
use App\Models\Contact;
use App\Models\Document;
use App\Models\DocumentTemplate;
use App\Models\Matter;
use App\Models\MatterParty;
use App\Models\StakeholderRole;
use App\Models\Tenant;
use Illuminate\Http\Client\ConnectionException;
use Illuminate\Http\Client\Request as EngineRequest;
use Illuminate\Support\Carbon;
use Illuminate\Support\Facades\Http;
use Tests\TestCase;

/**
 * Porte de apps/api/test/documents-docx.api.test.ts (modelos Word e gerador). As funções de docx.ts, docx-pdf.ts e
 * html-export.ts rodam no serviço Node: aqui ele é simulado com `Http::fake`, e o último cenário usa o serviço real.
 */
class DocumentsDocxTest extends TestCase
{
    use DocumentsHttpHarness;

    private const TEXT = 'Eu, ${Nome_pessoa}, e-mail ${Email_pessoa}, concordo com ${Valor_acordado}. Responsável: ${Nome_responsavel}.';

    private const FIELDS = ['title' => 'Acordo Word', 'fileName' => 'Acordo - ${Nome_pessoa}', 'customVariables' => '[{"name":"Valor_acordado","label":"Valor do acordo"}]'];

    private const DOCX_MIME = 'application/vnd.openxmlformats-officedocument.wordprocessingml.document';

    private const FILLED = 'PK documento preenchido';

    /** @var array{custom: list<string>, inspectError: ?string, pdf: bool, down: bool} */
    private array $engine = ['custom' => ['Valor_acordado'], 'inspectError' => null, 'pdf' => true, 'down' => false];

    /** @var list<EngineRequest> */
    private array $calls = [];

    private function fakeEngine(): void
    {
        Http::fake(function (EngineRequest $request) {
            if ($this->engine['down']) {
                throw new ConnectionException('sem rede');
            }
            $this->calls[] = $request;
            $path = (string) parse_url($request->url(), PHP_URL_PATH);
            $error = static fn (int $status, string $code, string $message, ?array $details = null) => Http::response(['error' => ['code' => $code, 'message' => $message, 'details' => $details]], $status);

            return match ($path) {
                '/v1/documents/docx/inspect' => $this->engine['inspectError']
                    ? $error(422, 'VALIDATION_ERROR', 'Revise os campos indicados', ['fieldErrors' => [['path' => 'file', 'message' => $this->engine['inspectError']]]])
                    : Http::response(['variables' => ['Nome_pessoa', 'Email_pessoa', 'Valor_acordado', 'Nome_responsavel'], 'custom' => $this->engine['custom']]),
                '/v1/documents/docx/fill' => Http::response(self::FILLED, 200, ['Content-Type' => self::DOCX_MIME]),
                '/v1/documents/docx/pdf' => $this->engine['pdf']
                    ? Http::response('%PDF-1.7 convertido', 200, ['Content-Type' => 'application/pdf'])
                    : $error(422, 'PDF_UNAVAILABLE', 'A conversão para PDF está indisponível. Use Word (.docx).'),
                '/v1/documents/capabilities' => Http::response(['pdf' => $this->engine['pdf']]),
                '/v1/documents/html/pdf' => Http::response('%PDF-1.7 html', 200, ['Content-Type' => 'application/pdf']),
                '/v1/documents/html/docx' => Http::response('PK html', 200, ['Content-Type' => self::DOCX_MIME]),
                default => Http::response(['error' => ['code' => 'NOT_FOUND', 'message' => 'Rota não encontrada.']], 404),
            };
        });
    }

    /** Corpos JSON enviados ao serviço, como ele os recebe. @return list<array<string, mixed>> */
    private function sent(string $suffix): array
    {
        $matching = array_filter($this->calls, static fn (EngineRequest $r) => str_ends_with($r->url(), $suffix));

        return array_values(array_map(static fn (EngineRequest $r) => (array) json_decode($r->body(), true), $matching));
    }

    private function used(string $tenantId): int
    {
        return (int) Tenant::admin()->where('id', $tenantId)->value('storageUsedBytes');
    }

    public function test_valida_modelo_gera_com_campos_proprios_e_baixa_o_arquivo_preservado(): void
    {
        $this->fakeEngine();
        ['client' => $c, 'user' => $user, 'tenant' => $tenant] = $this->createTenantWithOwner();
        $person = Contact::admin()->create(['tenantId' => $tenant->id, 'name' => 'Maria & Silva', 'kind' => 'PERSON', 'createdById' => $user->id, 'emails' => [['type' => 'PERSONAL', 'address' => 'maria@example.test']]]);
        $bytes = self::docx(self::TEXT);

        $validation = $c->upload('/document-templates/validate', 'file', $bytes, 'acordo.docx');
        $validation->assertStatus(201);
        $this->assertSame(['Valor_acordado'], $validation->json('custom'));
        $this->assertSame(base64_encode($bytes), $this->sent('/docx/inspect')[0]['fileBase64']);
        $c->upload('/document-templates/validate', 'file', $bytes, 'acordo.txt')->assertStatus(422)->assertJsonPath('error.details.fieldErrors.0.message', 'Selecione um arquivo .docx de até 10 MB');
        $c->post('/document-templates/validate')->assertStatus(422)->assertJsonPath('error.details.fieldErrors.0.path', 'file');

        $uploaded = $c->upload('/document-templates/docx', 'file', $bytes, 'acordo.docx', self::FIELDS);
        $uploaded->assertStatus(201);
        $this->assertStringStartsWith("tenants/{$tenant->id}/document-templates/", $uploaded->json('storageKey'));
        $this->assertStringEndsWith('.docx', $uploaded->json('storageKey'));
        $this->assertSame('acordo.docx', $uploaded->json('sourceName'));
        $this->assertSame(strlen($bytes), $uploaded->json('sizeBytes'));
        $this->assertSame([['name' => 'Valor_acordado', 'label' => 'Valor do acordo']], $uploaded->json('customVariables'));
        $this->assertSame('Acordo - ${Nome_pessoa}', $uploaded->json('fileName'));
        $this->assertSame($user->id, $uploaded->json('authorId'));
        $this->assertSame(strlen($bytes), $this->used($tenant->id));
        $this->assertSame($bytes, app(StorageService::class)->getBuffer($uploaded->json('storageKey')));

        $input = ['templateId' => $uploaded->json('id'), 'title' => self::FIELDS['fileName'], 'contactId' => $person->id, 'responsibleId' => $user->id, 'format' => 'DOCX', 'customValues' => ['Valor_acordado' => 'R$ 1.250,00']];
        $this->assertSame('Acordo - Maria & Silva', $c->post('/document-templates/generated-title', $input)->json('title'));

        $doc = $c->post('/documents/generated', $input);
        $doc->assertStatus(201);
        $this->assertSame('STANDARD', $doc->json('kind'));
        $this->assertSame('Acordo - Maria & Silva.docx', $doc->json('fileName'));
        $this->assertSame('Acordo - Maria & Silva', $doc->json('description'));
        $this->assertSame(self::DOCX_MIME, $doc->json('mimeType'));
        $this->assertSame(strlen(self::FILLED), $doc->json('sizeBytes'));
        $this->assertSame(['id' => $uploaded->json('id'), 'title' => 'Acordo Word'], $doc->json('template'));
        $this->assertSame(['id' => $person->id, 'name' => 'Maria & Silva'], $doc->json('contact'));
        $this->assertSame(strlen($bytes) + strlen(self::FILLED), $this->used($tenant->id));
        $fill = $this->sent('/docx/fill')[0];
        $this->assertSame(base64_encode($bytes), $fill['templateBase64']);
        $this->assertSame('Maria & Silva', $fill['values']['Nome_pessoa']);
        $this->assertSame('maria@example.test', $fill['values']['Email_pessoa']);
        $this->assertSame('R$ 1.250,00', $fill['values']['Valor_acordado']);
        $this->assertSame($user->name, $fill['values']['Nome_responsavel']);
        $this->assertSame($user->email, $fill['values']['Email_responsavel']);
        $this->assertSame($tenant->name, $fill['values']['Nome_escritório']);
        $this->assertMatchesRegularExpression('/^\d{2}\/\d{2}\/\d{4}$/', $fill['values']['Data_atual']);
        $this->assertMatchesRegularExpression('/^\d{1,2} de [a-zç]+ de \d{4}$/u', $fill['values']['Data_atual_extenso']);
        $this->assertSame(1, AuditLog::admin()->where('tenantId', $tenant->id)->where('action', 'document.generate')->where('entityId', $doc->json('id'))->count());

        $id = $doc->json('id');
        $download = $c->get("/documents/$id/download");
        $download->assertOk();
        $this->assertSame(self::DOCX_MIME, $download->headers->get('Content-Type'));
        $this->assertSame(self::FILLED, $download->streamedContent());
        $c->put("/documents/$id", ['description' => 'Título alterado', 'contentHtml' => '<p>ignorado</p>'])->assertOk()->assertJsonPath('contentHtml', null);
        $this->assertSame(self::FILLED, $c->get("/documents/$id/download")->streamedContent());
        // Documento gerado em arquivo só sai no formato em que foi gerado.
        $this->assertSame(self::FILLED, $c->get("/documents/$id/export?format=docx")->streamedContent());
        $c->get("/documents/$id/export?format=pdf")->assertStatus(422)->assertJsonPath('error.code', 'FORMAT_UNAVAILABLE');
        $c->post('/documents/from-template', ['templateId' => $uploaded->json('id'), 'clientId' => $person->id, 'title' => 'x'])->assertStatus(422)->assertJsonPath('error.code', 'DOCX_TEMPLATE');

        $replacement = $c->upload("/documents/$id/file", 'file', 'arquivo substituído', 'novo.txt', ['description' => 'Novo arquivo']);
        $replacement->assertStatus(201);
        $this->assertSame('novo.txt', $replacement->json('fileName'));
        $this->assertSame('arquivo substituído', $c->get("/documents/$id/download")->streamedContent());

        // PDF: a conversão é do serviço; sem LibreOffice o erro dele chega como está e nada fica reservado.
        $before = $this->used($tenant->id);
        $this->engine['pdf'] = false;
        $c->post('/documents/generated', ['format' => 'PDF'] + $input)->assertStatus(422)->assertJsonPath('error.code', 'PDF_UNAVAILABLE');
        $this->assertSame($before, $this->used($tenant->id));
        $this->assertFalse($c->get('/document-templates/capabilities')->json('pdfAvailable'));
        $this->engine['pdf'] = true;
        $this->assertTrue($c->get('/document-templates/capabilities')->json('pdfAvailable'));
        $pdf = $c->post('/documents/generated', ['format' => 'PDF'] + $input);
        $pdf->assertStatus(201);
        $this->assertSame('Acordo - Maria & Silva.pdf', $pdf->json('fileName'));
        $this->assertSame('application/pdf', $pdf->json('mimeType'));
        $this->assertSame(base64_encode(self::FILLED), $this->sent('/docx/pdf')[1]['fileBase64']);
        $this->assertStringStartsWith('%PDF', $c->get('/documents/'.$pdf->json('id').'/download')->streamedContent());
    }

    /** O que o modelo usa e o cadastro não tem aparece antes de salvar: no arquivo, o campo some sem deixar rastro. */
    public function test_lista_os_campos_do_modelo_que_vao_sair_em_branco(): void
    {
        $this->fakeEngine();
        ['client' => $c, 'user' => $user, 'tenant' => $tenant] = $this->createTenantWithOwner();
        $person = Contact::admin()->create(['tenantId' => $tenant->id, 'name' => 'Maria', 'kind' => 'PERSON', 'createdById' => $user->id]);
        $word = $c->upload('/document-templates/docx', 'file', self::docx(self::TEXT), 'acordo.docx', self::FIELDS)->assertCreated()->json('id');
        $input = ['templateId' => $word, 'title' => 'Acordo', 'contactId' => $person->id, 'responsibleId' => $user->id];

        $c->post('/document-templates/generated-missing', $input)->assertOk()
            ->assertExactJson(['missing' => [['name' => 'Email_pessoa', 'group' => 'Pessoa — informações pessoais', 'label' => 'Email']]]);
        // Sem pessoa escolhida, faltam também os campos dela; a variável própria tem a etapa dela na janela.
        $this->assertSame(['Nome_pessoa', 'Email_pessoa'], array_column($c->post('/document-templates/generated-missing', ['contactId' => null] + $input)->json('missing'), 'name'));
        // A resposta da geração (API e Assistente) traz a mesma lista, com as variáveis próprias que ficaram sem valor.
        $this->assertSame(['Email_pessoa', 'Valor_acordado'], array_column($c->post('/documents/generated', $input)->assertCreated()->json('missing'), 'name'));

        $html = $c->post('/document-templates', ['title' => 'Procuração', 'contentHtml' => '<p>{{cliente.nome}}, {{ cliente.profissao }}, {{escritorio.nome}}, {{cliente.profissao}}</p>'])->assertCreated()->json('id');
        $c->post('/document-templates/generated-missing', ['templateId' => $html] + $input)->assertOk()
            ->assertExactJson(['missing' => [['name' => 'cliente.profissao', 'group' => 'Cliente', 'label' => 'Profissão']]]);
    }

    public function test_bloqueia_modelos_invalidos_variaveis_sem_titulo_e_acesso_de_outros_escritorios(): void
    {
        $this->fakeEngine();
        $a = $this->createTenantWithOwner();
        $b = $this->createTenantWithOwner();
        $bytes = self::docx(self::TEXT);
        $this->engine['inspectError'] = 'Não foi possível ler este arquivo .docx.';
        $invalid = $a['client']->upload('/document-templates/docx', 'file', 'inválido', 'arquivo.docx', self::FIELDS);
        $invalid->assertStatus(422)->assertJsonPath('error.code', 'VALIDATION_ERROR');
        $this->assertSame([['path' => 'file', 'message' => 'Não foi possível ler este arquivo .docx.']], $invalid->json('error.details.fieldErrors'));
        $this->engine['inspectError'] = null;
        $a['client']->upload('/document-templates/docx', 'file', $bytes, 'arquivo.docx', ['customVariables' => '[]'] + self::FIELDS)
            ->assertStatus(422)->assertJsonPath('error.details.fieldErrors.0.path', 'customVariables')->assertJsonPath('error.details.fieldErrors.0.message', 'Dê um título a cada variável própria do arquivo');
        $a['client']->upload('/document-templates/docx', 'file', $bytes, 'arquivo.docx', ['customVariables' => 'não é json'] + self::FIELDS)->assertStatus(422)->assertJsonPath('error.details.fieldErrors.0.path', 'customVariables');
        $a['client']->upload('/document-templates/docx', 'file', $bytes, 'arquivo.docx', ['fileName' => 'Acordo ${Nome_cliente}'] + self::FIELDS)
            ->assertStatus(422)->assertJsonPath('error.details.fieldErrors.0.path', 'fileName')->assertJsonPath('error.details.fieldErrors.0.message', 'A variável ${Nome_cliente} não existe.');
        $a['client']->post('/document-templates/docx', self::FIELDS)->assertStatus(422)->assertJsonPath('error.details.fieldErrors.0.message', 'Selecione um arquivo .docx');
        $this->engine['custom'] = array_map(static fn (int $i) => "Var_$i", range(1, 31));
        $a['client']->upload('/document-templates/docx', 'file', $bytes, 'arquivo.docx', self::FIELDS)->assertStatus(422)->assertJsonPath('error.details.fieldErrors.0.message', 'O modelo tem mais de 30 variáveis próprias');
        $this->engine['custom'] = ['Valor_acordado'];
        // Nenhuma tentativa recusada deixa arquivo contado.
        $this->assertSame(0, $this->used($a['tenant']->id));
        $this->assertSame(0, DocumentTemplate::admin()->where('tenantId', $a['tenant']->id)->count());

        $template = $a['client']->upload('/document-templates/docx', 'file', $bytes, 'acordo.docx', self::FIELDS)->json('id');
        $b['client']->get("/document-templates/$template/download")->assertStatus(404);
        $b['client']->post('/documents/generated', ['templateId' => $template, 'title' => 'Acordo', 'responsibleId' => $b['user']->id])->assertStatus(404);
        $member = $this->addMember($a['tenant']->id, 'AUTONOMOUS_LAWYER');
        $member['client']->upload('/document-templates/docx', 'file', $bytes, 'acordo.docx', self::FIELDS)->assertStatus(403);
        $member['client']->upload('/document-templates/validate', 'file', $bytes, 'acordo.docx')->assertStatus(403);
        $member['client']->post("/document-templates/$template/duplicate")->assertStatus(403);
        $member['client']->post('/document-templates/order', ['ids' => [$template]])->assertStatus(403);
        $secret = Matter::admin()->create(['tenantId' => $a['tenant']->id, 'type' => 'LAWSUIT', 'title' => 'Sigiloso', 'visibility' => 'PRIVATE', 'responsibleId' => $a['user']->id, 'createdById' => $a['user']->id]);
        $member['client']->post('/documents/generated', ['templateId' => $template, 'title' => 'Acordo', 'responsibleId' => $member['user']->id, 'matterId' => $secret->id])->assertStatus(422)->assertJsonPath('error.details.fieldErrors.0.path', 'matterId');
        $a['client']->post('/documents/generated', ['templateId' => $template, 'title' => 'Acordo', 'responsibleId' => 'inexistente'])->assertStatus(422)->assertJsonPath('error.details.fieldErrors.0.path', 'responsibleId');
        // Quem não administra modelos ainda gera documentos com eles.
        $member['client']->post('/documents/generated', ['templateId' => $template, 'title' => 'Acordo', 'responsibleId' => $member['user']->id])->assertStatus(201);
    }

    public function test_duplica_sem_compartilhar_arquivo_reordena_e_mantem_geracao_apos_excluir_o_original(): void
    {
        $this->fakeEngine();
        ['client' => $c, 'user' => $user, 'tenant' => $tenant] = $this->createTenantWithOwner();
        $bytes = self::docx(self::TEXT);
        $size = strlen($bytes);
        $storage = app(StorageService::class);
        $created = $c->upload('/document-templates/docx', 'file', $bytes, 'acordo.docx', self::FIELDS)->json();
        $copy = $c->post("/document-templates/{$created['id']}/duplicate");
        $copy->assertStatus(201);
        $this->assertNotSame($created['storageKey'], $copy->json('storageKey'));
        $this->assertSame('Acordo Word (cópia)', $copy->json('title'));
        $this->assertSame($created['customVariables'], $copy->json('customVariables'));
        $this->assertSame(2 * $size, $this->used($tenant->id));

        $ids = array_reverse(array_column($c->get('/document-templates')->json(), 'id'));
        $c->post('/document-templates/order', ['ids' => $ids])->assertStatus(201)->assertExactJson(['ok' => true]);
        $this->assertSame($ids, array_column($c->get('/document-templates')->json(), 'id'));
        $c->post('/document-templates/order', ['ids' => [$ids[0]]])->assertStatus(422)->assertJsonPath('error.details.fieldErrors.0.path', 'ids');
        $c->post('/document-templates/order', ['ids' => [$ids[0], $ids[0]]])->assertStatus(422);

        // Renomear sem novo arquivo mantém o arquivo; trocar o arquivo remove o anterior e acerta o consumo.
        $renamed = $c->post("/document-templates/{$copy->json('id')}/docx", ['title' => 'Cópia renomeada'] + self::FIELDS);
        $renamed->assertStatus(201);
        $this->assertSame('Cópia renomeada', $renamed->json('title'));
        $this->assertSame($copy->json('storageKey'), $renamed->json('storageKey'));
        $this->assertSame(2 * $size, $this->used($tenant->id));
        $bigger = self::docx(self::TEXT.' Texto adicional para mudar o tamanho do arquivo enviado.');
        $swapped = $c->upload("/document-templates/{$copy->json('id')}/docx", 'file', $bigger, 'acordo-v2.docx', self::FIELDS);
        $swapped->assertStatus(201);
        $this->assertNotSame($copy->json('storageKey'), $swapped->json('storageKey'));
        $this->assertSame('acordo-v2.docx', $swapped->json('sourceName'));
        $this->assertSame($size + strlen($bigger), $this->used($tenant->id));
        $this->assertNull($storage->size($copy->json('storageKey')));
        $this->assertSame(strlen($bigger), $storage->size($swapped->json('storageKey')));

        $c->del("/document-templates/{$created['id']}")->assertStatus(204);
        $this->assertNull($storage->size($created['storageKey']));
        $this->assertSame(strlen($bigger), $this->used($tenant->id));
        $doc = $c->post('/documents/generated', ['templateId' => $copy->json('id'), 'title' => 'Sem pessoa', 'responsibleId' => $user->id]);
        $doc->assertStatus(201);
        $this->assertSame('Sem pessoa.docx', $doc->json('fileName'));
        // Variável própria sem valor informado vai em branco.
        $fill = $this->sent('/docx/fill')[0];
        $this->assertSame('', $fill['values']['Valor_acordado']);
        $this->assertArrayNotHasKey('Nome_pessoa', $fill['values']);
        $batch = $c->post('/documents/batch', ['ids' => [$doc->json('id'), 'inexistente'], 'action' => 'DELETE']);
        $batch->assertExactJson(['updated' => [$doc->json('id')], 'failed' => ['inexistente']]);
        $this->assertNotNull(Document::admin()->find($doc->json('id'))->deletedAt);
        $this->assertSame(strlen($bigger), $this->used($tenant->id));
    }

    public function test_arquivo_do_modelo_ausente_no_armazenamento_vira_erro_claro(): void
    {
        $this->fakeEngine();
        ['client' => $c, 'user' => $user] = $this->createTenantWithOwner();
        $created = $c->upload('/document-templates/docx', 'file', self::docx(self::TEXT), 'acordo.docx', self::FIELDS)->json();
        app(StorageService::class)->remove($created['storageKey']);
        $c->post('/documents/generated', ['templateId' => $created['id'], 'title' => 'Sem arquivo', 'responsibleId' => $user->id])->assertStatus(422)->assertJsonPath('error.code', 'TEMPLATE_FILE_MISSING');
        $c->get("/document-templates/{$created['id']}/download")->assertStatus(422);
        $c->post("/document-templates/{$created['id']}/duplicate")->assertStatus(422);
        $c->post("/document-templates/{$created['id']}/docx", self::FIELDS)->assertStatus(422)->assertJsonPath('error.code', 'TEMPLATE_FILE_MISSING');
    }

    public function test_modelo_html_gera_arquivo_baixa_como_word_e_duplica(): void
    {
        $this->fakeEngine();
        ['client' => $c, 'user' => $user, 'tenant' => $tenant] = $this->createTenantWithOwner();
        $person = Contact::admin()->create(['tenantId' => $tenant->id, 'name' => 'João Souza', 'kind' => 'PERSON', 'createdById' => $user->id]);
        $tpl = $c->post('/document-templates', ['title' => 'Recibo: honorários/2026', 'contentHtml' => '<p>Recebi de {{cliente.nome}}.</p>'])->json();
        $this->assertNull($tpl['storageKey']);

        $input = ['templateId' => $tpl['id'], 'title' => 'Recibo ${Nome_pessoa}.pdf', 'contactId' => $person->id, 'responsibleId' => $user->id];
        $docx = $c->post('/documents/generated', $input);
        $docx->assertStatus(201);
        // A extensão digitada sai do nome, e o título do documento fica como foi resolvido.
        $this->assertSame('Recibo João Souza.docx', $docx->json('fileName'));
        $this->assertSame('Recibo João Souza.pdf', $docx->json('description'));
        $html = $this->sent('/html/docx')[0];
        $this->assertSame('<p>Recebi de João Souza.</p>', $html['html']);
        // O arquivo sai sem título embutido (documento limpo, 2.8.0); o nome fica no arquivo e na descrição.
        $this->assertSame('', $html['title']);
        $pdf = $c->post('/documents/generated', ['format' => 'PDF'] + $input);
        $pdf->assertStatus(201);
        $this->assertSame('Recibo João Souza.pdf', $pdf->json('fileName'));
        $this->assertCount(0, $this->sent('/docx/fill'));

        $download = $c->get("/document-templates/{$tpl['id']}/download");
        $download->assertOk();
        $this->assertSame('PK html', $download->getContent());
        $this->assertSame("attachment; filename*=UTF-8''".rawurlencode('Recibo_ honorários_2026.docx'), $download->headers->get('Content-Disposition'));
        $copy = $c->post("/document-templates/{$tpl['id']}/duplicate");
        $copy->assertStatus(201);
        $this->assertSame('Recibo: honorários/2026 (cópia)', $copy->json('title'));
        $this->assertSame($tpl['contentHtml'], $copy->json('contentHtml'));
        $this->assertCount(7, $c->get('/document-templates/docx-variables')->json());
        $this->assertSame('Nome_escritório', $c->get('/document-templates/docx-variables')->json('0.variables.0.name'));
    }

    public function test_valores_de_processo_atendimento_e_pessoa_enviados_ao_preenchimento(): void
    {
        $this->fakeEngine();
        ['client' => $c, 'user' => $user, 'tenant' => $tenant] = $this->createTenantWithOwner();
        $tenantId = $tenant->id;
        Tenant::admin()->where('id', $tenantId)->update(['document' => '11222333000181', 'oabNumber' => 'OAB/SP 123', 'address' => json_encode(['street' => 'Rua A', 'number' => '10', 'city' => 'Campinas', 'state' => 'SP'])]);
        $company = Contact::admin()->create([
            'tenantId' => $tenantId, 'name' => 'Empresa Alfa', 'nickname' => 'Alfa', 'kind' => 'COMPANY', 'createdById' => $user->id, 'maritalStatus' => 'MARRIED',
            'birthDate' => Carbon::parse('1990-05-17T00:00:00Z'), 'birthplaceCity' => 'Recife', 'birthplaceCountry' => 'Brasil',
            'documents' => ['cnpj' => '11222333000181', 'rg' => ['number' => '12.345'], 'pis' => '999'],
            'phones' => [['type' => 'MOBILE_BUSINESS', 'number' => '11999990000']], 'websites' => [['url' => 'alfa.test']],
            'addresses' => [['street' => 'Av. B', 'number' => '20', 'district' => 'Centro', 'city' => 'Santos', 'state' => 'SP', 'zipCode' => '11000-000', 'country' => 'Brasil']],
        ]);
        $other = Contact::admin()->create(['tenantId' => $tenantId, 'name' => 'Beta Ltda', 'kind' => 'COMPANY', 'createdById' => $user->id]);
        $third = Contact::admin()->create(['tenantId' => $tenantId, 'name' => 'Carlos Lima', 'kind' => 'PERSON', 'createdById' => $user->id]);
        $role = static fn (string $name) => StakeholderRole::admin()->create(['tenantId' => $tenantId, 'name' => $name])->id;
        $matter = Matter::admin()->create(['tenantId' => $tenantId, 'type' => 'LAWSUIT', 'title' => 'Alfa x Beta', 'cnjNumber' => '00012345620268260100', 'claimValue' => '1500.50', 'distributedAt' => Carbon::parse('2026-03-04T00:00:00Z'), 'courtDivision' => '2ª Vara Cível', 'responsibleId' => $user->id, 'createdById' => $user->id]);
        foreach ([[$company, 'Autor'], [$third, 'Requerente'], [$other, 'Réu']] as [$contact, $name]) {
            MatterParty::admin()->create(['tenantId' => $tenantId, 'matterId' => $matter->id, 'contactId' => $contact->id, 'roleId' => $role($name), 'isClient' => $contact->id === $company->id]);
        }
        $consultation = Consultation::admin()->create(['tenantId' => $tenantId, 'subject' => 'Consulta inicial', 'clientIds' => [$company->id, $third->id], 'responsibleId' => $user->id, 'createdById' => $user->id]);
        ConsultationNote::admin()->create(['tenantId' => $tenantId, 'consultationId' => $consultation->id, 'contentHtml' => '<p>Primeiro <strong>relato</strong></p>', 'authorId' => $user->id]);
        $template = $c->upload('/document-templates/docx', 'file', self::docx(self::TEXT), 'acordo.docx', self::FIELDS)->json('id');

        $input = ['templateId' => $template, 'title' => '${Numero_processo} - ${Nome_pessoa}', 'contactId' => $company->id, 'matterId' => $matter->id, 'consultationId' => $consultation->id, 'responsibleId' => $user->id];
        $doc = $c->post('/documents/generated', $input);
        $doc->assertStatus(201);
        $this->assertSame('0001234-56.2026.8.26.0100 - Empresa Alfa', $doc->json('description'));
        $v = $this->sent('/docx/fill')[0]['values'];
        $expected = [
            'CPF/CNPJ_escritório' => '11.222.333/0001-81', 'OAB_escritório' => 'OAB/SP 123', 'Endereço_escritório' => 'Rua A, 10, Campinas/SP', 'Local' => 'Campinas/SP', 'CCM_escritório' => '',
            'Nome_fantasia_pessoa' => 'Alfa', 'Data_nasc_pessoa' => '17/05/1990', 'Estado_civil_pessoa' => 'casado(a)', 'Naturalidade_pessoa' => 'Recife/Brasil', 'Telefone_pessoa' => '11999990000', 'Site_pessoa' => 'alfa.test', 'Email_pessoa' => '',
            'Rua_pessoa' => 'Av. B', 'Numero_pessoa' => '20', 'Complemento_pessoa' => '', 'Cidade_pessoa' => 'Santos', 'CEP_pessoa' => '11000-000',
            'CPF/CNPJ_pessoa' => '11.222.333/0001-81', 'RG_pessoa' => '12.345', 'PIS_pessoa' => '999', 'CNH_pessoa' => '',
            // A ficha e o título são mantidos pelo banco (numeração e título a partir das partes).
            'Ficha_processo' => str_pad((string) $matter->fresh()->recordNumber, 4, '0', STR_PAD_LEFT), 'Titulo_processo' => $matter->fresh()->title, 'Tipo_processo' => 'Processo', 'Numero_processo' => '0001234-56.2026.8.26.0100', 'Juizo_processo' => '2ª Vara Cível',
            'Data_distribuicao_processo' => '04/03/2026', 'Responsavel_processo' => $user->name, 'Tribunal_processo' => '',
            'Polo_ativo' => 'Empresa Alfa e Carlos Lima', 'Polo_passivo' => 'Beta Ltda', 'Qualificacao_polo_ativo' => 'Autor e Requerente', 'Qualificacao_polo_passivo' => 'Réu', 'Terceiros_interessados' => '',
            'Assunto_atendimento' => 'Consulta inicial', 'Pessoas_atendidas' => 'Empresa Alfa e Carlos Lima', 'Primeiro_registro_atendimento' => 'Primeiro relato',
        ];
        foreach ($expected as $name => $value) {
            $this->assertSame($value, $v[$name], $name);
        }
        // Pessoas do atendimento na ordem em que foram escolhidas, não na ordem em que o banco devolve as linhas.
        $reversed = Consultation::admin()->create(['tenantId' => $tenantId, 'subject' => 'Ordem inversa', 'clientIds' => [$third->id, $company->id], 'responsibleId' => $user->id, 'createdById' => $user->id]);
        $c->post('/documents/generated', ['consultationId' => $reversed->id] + $input)->assertStatus(201);
        $this->assertSame('Carlos Lima e Empresa Alfa', $this->sent('/docx/fill')[1]['values']['Pessoas_atendidas']);
        // O valor da causa sai como moeda em pt-BR (o espaço depois de "R$" é o não separável do ICU).
        $this->assertSame('R$ 1.500,50', str_replace("\u{00A0}", ' ', $v['Valor_causa_processo']));
        // Vínculo inexistente ou responsável de fora do escritório é recusado no campo.
        $c->post('/document-templates/generated-title', ['contactId' => 'inexistente'] + $input)->assertStatus(422)->assertJsonPath('error.details.fieldErrors.0', ['path' => 'contactId', 'message' => 'Pessoa não encontrada']);
        $c->post('/document-templates/generated-title', ['responsibleId' => 'inexistente'] + $input)->assertStatus(422)->assertJsonPath('error.details.fieldErrors.0.message', 'Responsável não encontrado');
    }

    public function test_rotulos_titulo_de_eleitor_inscricao_estadual_ficha_e_polos(): void
    {
        $this->fakeEngine();
        ['client' => $c, 'user' => $user, 'tenant' => $tenant] = $this->createTenantWithOwner();
        $t = $tenant->id;
        $company = Contact::admin()->create(['tenantId' => $t, 'name' => 'Alfa Comércio Ltda', 'kind' => 'COMPANY', 'treatment' => 'DRA', 'createdById' => $user->id,
            'documents' => ['cnpj' => '11222333000181', 'voter' => ['number' => '1234 5678 9012', 'zone' => '12', 'section' => '34'], 'stateRegistration' => '110.042.490.114']]);
        $matter = Matter::admin()->create(['tenantId' => $t, 'type' => 'LAWSUIT', 'title' => 'Recurso', 'instance' => 'SECOND', 'responsibleId' => $user->id, 'createdById' => $user->id]);
        $party = function (string $name, string $roleName, ?string $pole = null) use ($t, $user, $matter) {
            $contact = Contact::admin()->create(['tenantId' => $t, 'name' => $name, 'kind' => 'PERSON', 'createdById' => $user->id]);
            $roleId = StakeholderRole::admin()->create(['tenantId' => $t, 'name' => $roleName])->id;
            MatterParty::admin()->create(['tenantId' => $t, 'matterId' => $matter->id, 'contactId' => $contact->id, 'roleId' => $roleId, 'pole' => $pole]);
        };
        $party('Ana Lima', 'Apelante');                    // lista ampla do banco: polo ativo
        $party('Bruno Reis', 'Agravado');                  // polo passivo
        $party('Carla Dias', 'Requerida');                 // no feminino, também passivo
        $party('Davi Melo', 'Litisconsorte', 'ACTIVE');    // o polo gravado na parte vale mais que a qualificação
        $party('Eva Rocha', 'Assistente', 'THIRD');        // terceiro pelo polo
        $template = $c->upload('/document-templates/docx', 'file', self::docx(self::TEXT), 'acordo.docx', self::FIELDS)->json('id');
        $c->post('/documents/generated', ['templateId' => $template, 'title' => 'Peça', 'contactId' => $company->id, 'matterId' => $matter->id, 'responsibleId' => $user->id])->assertStatus(201);
        $v = $this->sent('/docx/fill')[0]['values'];
        $this->assertSame('Dra.', $v['Tratamento_pessoa']);
        $this->assertSame('1234 5678 9012', $v['Titulo_eleitor_pessoa']);
        $this->assertSame('110.042.490.114', $v['IE_pessoa']);
        $this->assertSame('2º Grau', $v['Grau_processo']);
        $this->assertMatchesRegularExpression('/^\d{4}$/', $v['Ficha_processo']);
        $this->assertSame((int) $matter->fresh()->recordNumber, (int) $v['Ficha_processo']);
        $this->assertSame('Ana Lima e Davi Melo', $v['Polo_ativo']);
        $this->assertSame('Apelante e Litisconsorte', $v['Qualificacao_polo_ativo']);
        $this->assertSame('Bruno Reis e Carla Dias', $v['Polo_passivo']);
        $this->assertSame('Agravado e Requerida', $v['Qualificacao_polo_passivo']);
        $this->assertSame('Eva Rocha', $v['Terceiros_interessados']);
    }

    public function test_logotipo_do_escritorio_vai_para_o_preenchimento_e_pode_ser_removido(): void
    {
        $this->fakeEngine();
        ['client' => $c, 'user' => $user, 'tenant' => $tenant] = $this->createTenantWithOwner();
        $png = base64_decode('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII=');
        $this->assertFalse($c->get('/office')->assertOk()->json('hasLogo'));
        $c->get('/office/logo')->assertStatus(404);
        // O formato vem da assinatura do arquivo: texto com nome .png é recusado no campo do arquivo.
        $c->upload('/office/logo', 'file', 'não é uma imagem', 'logo.png')->assertStatus(422)
            ->assertJsonPath('error.details.fieldErrors.0', ['path' => 'file', 'message' => 'Formato inválido. Envie uma imagem PNG, JPG ou GIF.']);
        $c->upload('/office/logo', 'file', $png, 'logo.png')->assertOk()->assertJsonPath('hasLogo', true);
        $office = $c->get('/office')->assertOk()->json();
        $this->assertTrue($office['hasLogo']);
        $this->assertArrayNotHasKey('logoKey', $office);
        $logo = $c->get('/office/logo')->assertOk();
        $this->assertStringContainsString('image/png', $logo->headers->get('Content-Type'));
        $this->assertSame($png, $logo->streamedContent());
        $this->assertSame(1, AuditLog::admin()->where('tenantId', $tenant->id)->where('action', 'office.logo.update')->count());
        // A edição dos dados do escritório devolve o mesmo formato de `GET /office`.
        $this->assertTrue($c->put('/office', ['name' => 'Escritório com logo', 'practiceAreas' => []])->assertOk()->json('hasLogo'));

        $template = $c->upload('/document-templates/docx', 'file', self::docx(self::TEXT), 'acordo.docx', self::FIELDS)->json('id');
        $c->post('/documents/generated', ['templateId' => $template, 'title' => 'Com logotipo', 'responsibleId' => $user->id])->assertStatus(201);
        $this->assertSame(['base64' => base64_encode($png), 'extension' => 'png'], $this->sent('/docx/fill')[0]['logo']);

        // Só a administração do escritório troca ou remove o logotipo.
        $member = $this->addMember($tenant->id, 'COLLABORATOR');
        $member['client']->upload('/office/logo', 'file', $png, 'logo.png')->assertStatus(403);
        $member['client']->del('/office/logo')->assertStatus(403);

        $c->del('/office/logo')->assertStatus(204);
        $this->assertFalse($c->get('/office')->json('hasLogo'));
        $c->get('/office/logo')->assertStatus(404);
        $c->post('/documents/generated', ['templateId' => $template, 'title' => 'Sem logotipo', 'responsibleId' => $user->id])->assertStatus(201);
        $this->assertArrayNotHasKey('logo', $this->sent('/docx/fill')[1]);
    }

    public function test_servico_de_processamento_fora_do_ar(): void
    {
        $this->fakeEngine();
        ['client' => $c, 'user' => $user, 'tenant' => $tenant] = $this->createTenantWithOwner();
        $template = $c->upload('/document-templates/docx', 'file', self::docx(self::TEXT), 'acordo.docx', self::FIELDS)->json('id');
        $used = $this->used($tenant->id);
        $this->engine['down'] = true;
        $this->assertFalse($c->get('/document-templates/capabilities')->json('pdfAvailable'));
        $c->post('/documents/generated', ['templateId' => $template, 'title' => 'Fora do ar', 'responsibleId' => $user->id])->assertStatus(503)->assertJsonPath('error.code', 'ENGINE_UNAVAILABLE');
        $c->upload('/document-templates/docx', 'file', self::docx(self::TEXT), 'acordo.docx', self::FIELDS)->assertStatus(503);
        $this->assertSame($used, $this->used($tenant->id));
        $this->assertSame(0, Document::admin()->where('tenantId', $tenant->id)->count());
    }

    /** Sem `Http::fake`: inspeção, preenchimento e conversões no serviço Node (services/engine), com um .docx de verdade. */
    public function test_servico_real_inspeciona_preenche_e_exporta(): void
    {
        if (! $this->engineAvailable()) {
            $this->markTestSkipped('Serviço Node (services/engine) fora do ar.');
        }
        ['client' => $c, 'user' => $user, 'tenant' => $tenant] = $this->createTenantWithOwner();
        $person = Contact::admin()->create(['tenantId' => $tenant->id, 'name' => 'Maria & Silva', 'kind' => 'PERSON', 'createdById' => $user->id, 'emails' => [['type' => 'PERSONAL', 'address' => 'maria@example.test']]]);
        $bytes = self::docx(self::TEXT);
        $validation = $c->upload('/document-templates/validate', 'file', $bytes, 'acordo.docx');
        $validation->assertStatus(201);
        $this->assertSame(['Valor_acordado'], $validation->json('custom'));
        $this->assertEqualsCanonicalizing(['Nome_pessoa', 'Email_pessoa', 'Valor_acordado', 'Nome_responsavel'], $validation->json('variables'));
        $c->upload('/document-templates/docx', 'file', 'inválido', 'arquivo.docx', self::FIELDS)->assertStatus(422)->assertJsonPath('error.details.fieldErrors.0.path', 'file');
        $c->upload('/document-templates/validate', 'file', self::docx('${#pessoas}${Nome_pessoa}${/pessoas}'), 'laco.docx')->assertStatus(422)->assertJsonPath('error.details.fieldErrors.0.path', 'file');
        $c->upload('/document-templates/docx', 'file', $bytes, 'arquivo.docx', ['customVariables' => '[]'] + self::FIELDS)->assertStatus(422);

        $template = $c->upload('/document-templates/docx', 'file', $bytes, 'acordo.docx', self::FIELDS);
        $template->assertStatus(201);
        $input = ['templateId' => $template->json('id'), 'title' => self::FIELDS['fileName'], 'contactId' => $person->id, 'responsibleId' => $user->id, 'format' => 'DOCX', 'customValues' => ['Valor_acordado' => 'R$ 1.250,00']];
        $doc = $c->post('/documents/generated', $input);
        $doc->assertStatus(201);
        $this->assertSame('Acordo - Maria & Silva.docx', $doc->json('fileName'));
        $content = $c->get('/documents/'.$doc->json('id').'/download')->streamedContent();
        $xml = self::docxXml($content);
        $this->assertStringContainsString('Maria &amp; Silva', $xml);
        $this->assertStringContainsString('R$ 1.250,00', $xml);
        $this->assertStringContainsString('maria@example.test', $xml);
        $this->assertStringContainsString($user->name, $xml);
        $this->assertStringNotContainsString('${', $xml);
        $this->assertSame(strlen($content), $doc->json('sizeBytes'));

        // PDF do modelo Word: depende do LibreOffice no serviço, como no original.
        $pdf = $c->post('/documents/generated', ['format' => 'PDF'] + $input);
        if ($c->get('/document-templates/capabilities')->json('pdfAvailable')) {
            $pdf->assertStatus(201);
            $this->assertStringStartsWith('%PDF', $c->get('/documents/'.$pdf->json('id').'/download')->streamedContent());
        } else {
            $pdf->assertStatus(422)->assertJsonPath('error.code', 'PDF_UNAVAILABLE');
        }

        // Documento padrão em HTML: PDF e Word de verdade.
        $draft = $c->post('/documents/draft', ['description' => 'Minuta: revisão', 'contentHtml' => '<h2>Minuta</h2><p>Texto <strong>revisado</strong> de ação.</p>'])->json('id');
        $exported = $c->get("/documents/$draft/export?format=pdf");
        $exported->assertOk();
        $this->assertSame('application/pdf', $exported->headers->get('Content-Type'));
        $this->assertStringStartsWith('%PDF', $exported->getContent());
        $this->assertSame("attachment; filename*=UTF-8''".rawurlencode('Minuta revisão.pdf'), $exported->headers->get('Content-Disposition'));
        $word = $c->get("/documents/$draft/export?format=docx");
        $word->assertOk();
        $this->assertStringStartsWith('PK', $word->getContent());
        $this->assertStringContainsString('revisado', self::docxXml($word->getContent()));
    }
}
