<?php

namespace Tests\Feature;

use App\Core\Database\Db;
use App\Core\Services\SettingsService;
use App\Core\Services\StorageService;
use App\Models\Alert;
use App\Models\Document;
use App\Models\FinancialAccount;
use App\Models\FinancialCategory;
use App\Models\FinancialEntry;
use App\Models\Tenant;
use App\Modules\DocEditor\DocEditorJwt;
use Illuminate\Support\Facades\Http;
use Illuminate\Testing\TestResponse;
use PHPUnit\Framework\Attributes\TestWith;
use Tests\ApiClient;
use Tests\TestCase;

/** Edição de .docx no visualizador: gravação pelo retorno do editor, falhas avisadas e nada sobrescrito em silêncio. */
class DocEditorTest extends TestCase
{
    use DocumentsHttpHarness;

    private const SECRET = 'segredo-de-teste-do-editor';

    /** Armazenamento que recusa a escrita enquanto `$fail` estiver ligado. */
    private StorageService $storage;

    /** Resposta do editor ao pedido de salvar agora (`error` do serviço de comandos). */
    private int $commandError = 0;

    /** @var array<string, string> arquivo salvo no editor, por caminho */
    private array $results = [];

    protected function setUp(): void
    {
        parent::setUp();
        config(['orvya.doc_editor.secret' => self::SECRET, 'orvya.doc_editor.internal_url' => 'http://editor.invalid', 'orvya.doc_editor.app_url' => 'http://nginx']);
        $this->storage = new class(app(SettingsService::class)) extends StorageService
        {
            public bool $fail = false;

            public function put(string $key, string $body, string $contentType = 'application/octet-stream', ?array $to = null): array
            {
                if ($this->fail) {
                    throw new \RuntimeException('Falha simulada no armazenamento');
                }

                return parent::put($key, $body, $contentType, $to);
            }
        };
        $this->storage->ensureBucket();
        $this->app->instance(StorageService::class, $this->storage);
        Http::fake(function ($request) {
            $path = (string) parse_url($request->url(), PHP_URL_PATH);
            if (str_ends_with($path, 'CommandService.ashx')) {
                return Http::response(['error' => $this->commandError]);
            }

            return isset($this->results[$path]) ? Http::response($this->results[$path]) : Http::response('', 404);
        });
    }

    private function upload(ApiClient $c): string
    {
        return (string) $c->upload('/documents', 'file', self::docx('original'), 'Contrato.docx', ['description' => 'Contrato de honorários'])->assertSuccessful()->json('0.id');
    }

    /** @return array{key: string, callback: string} */
    private function open(ApiClient $c, array $target): array
    {
        $res = $c->post('/doc-editor/sessions', $target)->assertOk();

        return ['key' => $res->json('key'), 'callback' => (string) parse_url($res->json('config.editorConfig.callbackUrl'), PHP_URL_PATH)];
    }

    /** O editor avisa que salvou (6: salvo durante a edição; 2: todos fecharam). */
    private function saved(array $session, ?string $text, int $status = 6): TestResponse
    {
        $data = ['key' => $session['key'], 'status' => $status];
        if ($text !== null) {
            $path = '/cache/files/data/'.self::uid().'/output.docx';
            $this->results[$path] = self::docx($text);
            $data['url'] = 'http://editor.invalid'.$path;
        }

        return $this->call('POST', $session['callback'], [], [], [], ['CONTENT_TYPE' => 'application/json', 'HTTP_ACCEPT' => 'application/json'], json_encode($data + ['token' => DocEditorJwt::encode($data, self::SECRET)]));
    }

    private function text(string $documentId): string
    {
        return self::docxXml($this->storage->getBuffer((string) Document::admin()->find($documentId)->storageKey));
    }

    public function test_grava_a_edicao_por_cima_do_documento_e_conclui(): void
    {
        $t = $this->createTenantWithOwner();
        $id = $this->upload($t['client']);
        $before = Document::admin()->find($id)->storageKey;
        $session = $this->open($t['client'], ['type' => 'document', 'id' => $id]);
        $this->saved($session, 'primeira versão')->assertOk()->assertExactJson(['error' => 0]);
        $this->assertStringContainsString('primeira versão', $this->text($id));
        // Quem abre o arquivo novo entra na mesma sessão, e o segundo salvamento continua por cima dele.
        $this->assertSame($session['key'], $this->open($t['client'], ['type' => 'document', 'id' => $id])['key']);
        $this->saved($session, 'versão final', 2)->assertExactJson(['error' => 0]);
        $this->assertStringContainsString('versão final', $this->text($id));
        $this->assertNotSame($session['key'], $this->open($t['client'], ['type' => 'document', 'id' => $id])['key']);
        $this->assertSame(1, Document::admin()->where('tenantId', $t['tenant']->id)->count());
        $this->assertNull($this->storage->size($before));
        $this->commandError = 4;
        $t['client']->post("/doc-editor/sessions/{$session['key']}/finish")->assertOk()->assertExactJson(['saved' => true]);
    }

    /** O editor precisa saber que não gravou (para guardar o arquivo) e a pessoa, que a edição não está no documento. */
    public function test_falha_ao_gravar_responde_erro_ao_editor_e_avisa_quem_editou(): void
    {
        $t = $this->createTenantWithOwner();
        $id = $this->upload($t['client']);
        $session = $this->open($t['client'], ['type' => 'document', 'id' => $id]);
        $this->storage->fail = true;
        $this->saved($session, 'texto que não gravou', 2)->assertOk()->assertExactJson(['error' => 1]);
        $this->assertStringContainsString('original', $this->text($id));
        $alert = Alert::admin()->where('tenantId', $t['tenant']->id)->where('userId', $t['user']->id)->sole();
        $this->assertSame('A edição de “Contrato.docx” não foi gravada', $alert->title);
        $this->assertStringNotContainsString('simulada', (string) $alert->body);
        $this->assertSame("/app/documents/$id/edit", $alert->link);
        // A sessão continua: reabrir o arquivo volta à edição guardada no editor.
        $this->assertSame($session['key'], $this->open($t['client'], ['type' => 'document', 'id' => $id])['key']);
    }

    public function test_falha_do_proprio_editor_ao_salvar_tambem_avisa(): void
    {
        $t = $this->createTenantWithOwner();
        $id = $this->upload($t['client']);
        $session = $this->open($t['client'], ['type' => 'document', 'id' => $id]);
        $this->saved($session, null, 3)->assertOk();
        $this->assertSame(1, Alert::admin()->where('tenantId', $t['tenant']->id)->where('userId', $t['user']->id)->count());
        $this->commandError = 1;
        $this->assertFalse($t['client']->post("/doc-editor/sessions/{$session['key']}/finish")->assertOk()->json('saved'));
    }

    public function test_concluir_nao_confirma_o_que_a_gravacao_anterior_perdeu(): void
    {
        $t = $this->createTenantWithOwner();
        $id = $this->upload($t['client']);
        $session = $this->open($t['client'], ['type' => 'document', 'id' => $id]);
        $this->storage->fail = true;
        $this->saved($session, 'texto pendente')->assertExactJson(['error' => 1]);
        // "Nada mudou desde o último salvamento": o último salvamento falhou, e continua falhando.
        $this->commandError = 4;
        $res = $t['client']->post("/doc-editor/sessions/{$session['key']}/finish")->assertOk();
        $this->assertSame([false, true], [$res->json('saved'), $res->json('failed')]);
        $this->assertNotEmpty($res->json('message'));
        // Com o armazenamento de volta, concluir de novo grava o que tinha ficado para trás.
        $this->storage->fail = false;
        $t['client']->post("/doc-editor/sessions/{$session['key']}/finish")->assertOk()->assertExactJson(['saved' => true]);
        $this->assertStringContainsString('texto pendente', $this->text($id));
    }

    public function test_concluir_diz_que_falhou_quando_o_editor_nao_responde(): void
    {
        $t = $this->createTenantWithOwner();
        $session = $this->open($t['client'], ['type' => 'document', 'id' => $this->upload($t['client'])]);
        $this->commandError = 3;
        $res = $t['client']->post("/doc-editor/sessions/{$session['key']}/finish")->assertOk();
        $this->assertSame([false, true], [$res->json('saved'), $res->json('failed')]);
    }

    public function test_nao_sobrescreve_o_arquivo_que_outra_pessoa_trocou_no_meio(): void
    {
        $t = $this->createTenantWithOwner();
        $id = $this->upload($t['client']);
        $session = $this->open($t['client'], ['type' => 'document', 'id' => $id]);
        $this->saved($session, 'edição em andamento')->assertExactJson(['error' => 0]);
        $other = $this->addMember($t['tenant']->id, 'COORDINATOR');
        $other['client']->upload("/documents/$id/file", 'file', self::docx('arquivo enviado pelo colega'), 'Contrato v2.docx')->assertSuccessful();

        $this->saved($session, 'edição seguinte')->assertExactJson(['error' => 0]);
        $this->saved($session, 'edição final', 2)->assertExactJson(['error' => 0]);

        $this->assertStringContainsString('arquivo enviado pelo colega', $this->text($id));
        // A edição não se perde: fica em um só documento à parte, com os mesmos vínculos, e quem editou é avisado.
        $copy = Document::admin()->where('tenantId', $t['tenant']->id)->where('id', '<>', $id)->sole();
        $this->assertStringContainsString('edição final', $this->text($copy->id));
        $this->assertStringStartsWith('Contrato de honorários (edição de ', $copy->description);
        $this->assertSame($t['user']->id, $copy->createdById);
        $alert = Alert::admin()->where('tenantId', $t['tenant']->id)->where('userId', $t['user']->id)->sole();
        $this->assertSame("/app/documents/{$copy->id}/edit", $alert->link);
        $this->commandError = 1;
        $t['client']->post("/doc-editor/sessions/{$session['key']}/finish")->assertOk()->assertExactJson(['saved' => true, 'documentId' => $copy->id]);
        $sizes = (int) Document::admin()->where('tenantId', $t['tenant']->id)->sum('sizeBytes');
        $this->assertSame($sizes, (int) Tenant::admin()->where('id', $t['tenant']->id)->value('storageUsedBytes'));
    }

    public function test_documento_excluido_no_meio_da_edicao_guarda_a_edicao_a_parte(): void
    {
        $t = $this->createTenantWithOwner();
        $id = $this->upload($t['client']);
        $session = $this->open($t['client'], ['type' => 'document', 'id' => $id]);
        $t['client']->del("/documents/$id")->assertNoContent();
        $this->saved($session, 'trabalho de horas', 2)->assertExactJson(['error' => 0]);
        $copy = Document::admin()->where('tenantId', $t['tenant']->id)->whereNull('deletedAt')->sole();
        $this->assertStringContainsString('trabalho de horas', $this->text($copy->id));
    }

    /**
     * O documento que volta da lixeira tem o mesmo arquivo de antes, e a edição de quando ele estava excluído ficou em
     * outro documento: editar o restaurado grava nele mesmo, sem tocar no outro. Vale com a edição anterior já fechada
     * (2) ou ainda aberta (6), e com ou sem salvamento antes da exclusão.
     */
    #[TestWith([2, false])]
    #[TestWith([6, false])]
    #[TestWith([2, true])]
    #[TestWith([6, true])]
    public function test_documento_restaurado_da_lixeira_recebe_a_edicao_nova(int $status, bool $savedBefore): void
    {
        $t = $this->createTenantWithOwner();
        $c = $t['client'];
        $id = $this->upload($c);
        $target = ['type' => 'document', 'id' => $id];
        $first = $this->open($c, $target);
        if ($savedBefore) {
            $this->saved($first, 'original revisado')->assertExactJson(['error' => 0]);
        }
        $c->del("/documents/$id")->assertNoContent();
        $this->saved($first, 'edição guardada à parte', $status)->assertExactJson(['error' => 0]);
        $copy = Document::admin()->where('tenantId', $t['tenant']->id)->where('id', '<>', $id)->sole();
        $c->post("/trash/DOCUMENT/$id/restore")->assertOk();

        $second = $this->open($c, $target);
        $this->assertNotSame($first['key'], $second['key']);
        // A sessão anterior continua dizendo em que documento a edição dela ficou.
        $this->commandError = 1;
        $c->post("/doc-editor/sessions/{$first['key']}/finish")->assertOk()->assertExactJson(['saved' => true, 'documentId' => $copy->id]);
        $this->saved($second, 'segunda edição')->assertExactJson(['error' => 0]);
        $this->assertSame($second['key'], $this->open($c, $target)['key']);
        $this->saved($second, 'segunda edição, no restaurado', 2)->assertExactJson(['error' => 0]);

        $this->assertStringContainsString('segunda edição, no restaurado', $this->text($id));
        $this->assertStringContainsString('edição guardada à parte', $this->text($copy->id));
        $this->assertSame(2, Document::admin()->where('tenantId', $t['tenant']->id)->count());
        $this->assertSame(1, Alert::admin()->where('tenantId', $t['tenant']->id)->count());
        $c->post("/doc-editor/sessions/{$second['key']}/finish")->assertOk()->assertExactJson(['saved' => true]);
    }

    /** Excluir, editar e restaurar mais de uma vez: cada volta grava no restaurado, e cada edição à parte fica guardada. */
    public function test_documento_restaurado_mais_de_uma_vez(): void
    {
        $t = $this->createTenantWithOwner();
        $c = $t['client'];
        $id = $this->upload($c);
        foreach (['primeira', 'segunda'] as $round) {
            $session = $this->open($c, ['type' => 'document', 'id' => $id]);
            $c->del("/documents/$id")->assertNoContent();
            $this->saved($session, "$round edição à parte", 2)->assertExactJson(['error' => 0]);
            $c->post("/trash/DOCUMENT/$id/restore")->assertOk();
        }
        $this->saved($this->open($c, ['type' => 'document', 'id' => $id]), 'edição no restaurado', 2)->assertExactJson(['error' => 0]);
        $this->assertStringContainsString('edição no restaurado', $this->text($id));
        $copies = Document::admin()->where('tenantId', $t['tenant']->id)->where('id', '<>', $id)->pluck('id')->map(fn ($copy) => $this->text($copy))->implode('|');
        $this->assertStringContainsString('primeira edição à parte', $copies);
        $this->assertStringContainsString('segunda edição à parte', $copies);
    }

    /** O anexo é aberto pela posição na lista: excluir outro anexo no meio não pode perder a edição deste. */
    public function test_anexo_de_lancamento_grava_mesmo_com_outro_anexo_excluido(): void
    {
        $t = $this->createTenantWithOwner();
        $c = $t['client'];
        $keys = [];
        foreach (['Recibo.docx', 'Contrato.docx'] as $name) {
            $keys[] = $key = $this->storage->key($t['tenant']->id, 'financial-entries').'/'.$name;
            $this->storage->put($key, self::docx($name));
        }
        $tenantId = $t['tenant']->id;
        $category = FinancialCategory::admin()->create(['tenantId' => $tenantId, 'name' => 'Honorários', 'color' => '#000']);
        $account = FinancialAccount::admin()->create(['tenantId' => $tenantId, 'name' => 'Caixa', 'kind' => 'CASH']);
        $entry = FinancialEntry::admin()->create(['tenantId' => $tenantId, 'direction' => 'IN', 'kind' => 'ENTRY', 'dueDate' => '2026-11-10', 'description' => 'Honorários', 'value' => '500.00', 'categoryId' => $category->id, 'accountId' => $account->id, 'attachmentKeys' => $keys, 'createdById' => $t['user']->id]);
        $session = $this->open($c, ['type' => 'entryAttachment', 'id' => $entry->id, 'index' => 1]);
        FinancialEntry::admin()->where('id', $entry->id)->update(['attachmentKeys' => Db::arrayParam([$keys[1]])]);
        $this->saved($session, 'contrato editado', 2)->assertExactJson(['error' => 0]);
        $now = FinancialEntry::admin()->find($entry->id)->attachmentKeys;
        $this->assertCount(1, $now);
        $this->assertStringContainsString('contrato editado', self::docxXml($this->storage->getBuffer($now[0])));
    }
}
