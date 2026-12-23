<?php

namespace Tests\Feature;

use App\Core\Context\Ctx;
use App\Core\Services\StorageService;
use App\Models\AuditLog;
use App\Models\Expense;
use App\Modules\Billing\BillingUtil;
use App\Modules\DocEditor\DocEditorJwt;
use App\Modules\Tenants\PlanLimitsService;
use Illuminate\Http\UploadedFile;
use Illuminate\Support\Facades\Http;
use Illuminate\Testing\TestResponse;
use Tests\ApiClient;
use Tests\TestCase;

/** Despesas em lote (tudo ou nada) e anexos: envios simultâneos, identidade do anexo e auditoria. */
class DespesasLoteAnexosTest extends TestCase
{
    use FinancialFixtures;

    private static function arquivo(string $name, string $body): UploadedFile
    {
        $tmp = tempnam(sys_get_temp_dir(), 'up');
        file_put_contents($tmp, $body);

        return new UploadedFile($tmp, $name, null, null, true);
    }

    /** Envio como o da interface: `data` com o JSON e os arquivos de cada linha. @param array<string, mixed> $files */
    private function lote(ApiClient $c, array $o, int $rows, array $files): TestResponse
    {
        $data = json_encode([
            'kind' => 'CLIENT_EXPENSE',
            'items' => array_map(static fn (int $i) => ['date' => '2026-10-01', 'value' => '10', 'description' => "Linha $i"], range(1, $rows)),
            'matterId' => $o['matter']->id, 'clientId' => $o['contact']->id, 'responsibleId' => $o['user']->id,
        ]);

        return $this->call('POST', '/api/v1/expenses', ['data' => $data], (new \ReflectionMethod($c, 'cookies'))->invoke($c), $files, ['HTTP_ACCEPT' => 'application/json', 'HTTP_X_CSRF_TOKEN' => (new \ReflectionClass($c))->getConstant('CSRF'), 'CONTENT_TYPE' => 'multipart/form-data; boundary=x']);
    }

    /** @param list<string> $names */
    private function despesa(array $o, array $names = []): Expense
    {
        $keys = array_map(static fn (string $n) => "tenants/{$o['tenant']->id}/expenses/$n", $names);
        foreach ($keys as $key) {
            app(StorageService::class)->put($key, "conteudo de $key", 'text/plain');
        }

        return Expense::admin()->create(['tenantId' => $o['tenant']->id, 'kind' => 'CLIENT_EXPENSE', 'date' => BillingUtil::dateOf('2026-10-10'), 'value' => '10', 'description' => 'Custas', 'attachmentKeys' => $keys, 'matterId' => $o['matter']->id, 'clientId' => $o['contact']->id, 'responsibleId' => $o['user']->id]);
    }

    public function test_falha_no_segundo_anexo_nao_grava_nenhuma_despesa(): void
    {
        $o = $this->office();
        $storage = new class extends StorageService
        {
            public function __construct() {}

            /** @var list<string> */
            public array $stored = [];

            public int $fail = 2;

            public function put(string $key, string $body, string $contentType = 'application/octet-stream', ?array $to = null): array
            {
                if (--$this->fail === 0) {
                    throw new \RuntimeException('falha sintética do armazenamento');
                }
                $this->stored[$key] = $key;

                return [];
            }

            public function remove(string $key, ?array $at = null): void
            {
                unset($this->stored[$key]);
            }
        };
        $this->app->instance(StorageService::class, $storage);
        $files = fn () => ['files_0' => self::arquivo('a.pdf', 'um'), 'files_1' => self::arquivo('b.pdf', 'dois')];
        $this->lote($o['client'], $o, 3, $files())->assertStatus(500);
        $this->assertSame(0, Expense::admin()->where('tenantId', $o['tenant']->id)->count());
        $this->assertSame([], $storage->stored);
        $this->assertSame(0, (int) $o['tenant']->fresh()->storageUsedBytes);

        // Salvar de novo grava cada despesa uma vez só.
        $this->lote($o['client'], $o, 3, $files())->assertStatus(201);
        $this->assertSame(['Linha 1', 'Linha 2', 'Linha 3'], Expense::admin()->where('tenantId', $o['tenant']->id)->orderBy('description')->pluck('description')->all());
        $this->assertCount(2, $storage->stored);
        $this->assertSame(6, (int) $o['tenant']->fresh()->storageUsedBytes);
    }

    public function test_falha_do_banco_no_meio_do_lote_desfaz_as_despesas_e_os_arquivos(): void
    {
        $o = $this->office();
        Expense::creating(static function (Expense $e) {
            if ($e->description === 'Linha 2') {
                throw new \RuntimeException('falha sintética do banco');
            }
        });
        try {
            $this->lote($o['client'], $o, 2, ['files_0' => self::arquivo('a.pdf', 'um')])->assertStatus(500);
        } finally {
            Expense::flushEventListeners();
        }
        $this->assertSame(0, Expense::admin()->where('tenantId', $o['tenant']->id)->count());
        $this->assertSame(0, (int) $o['tenant']->fresh()->storageUsedBytes);
    }

    public function test_envios_simultaneos_nao_perdem_anexo(): void
    {
        $o = $this->office();
        $e = $this->despesa($o);
        // Outra pessoa grava um anexo entre a leitura da despesa e a gravação do envio.
        $this->app->instance(PlanLimitsService::class, new class($this->app->make(PlanLimitsService::class), $e->id) extends PlanLimitsService
        {
            public function __construct(private PlanLimitsService $real, private string $expenseId) {}

            public function reserveStorage(int|float $bytes, ?string $tenantId = null): void
            {
                Expense::admin()->where('id', $this->expenseId)->firstOrFail()->update(['attachmentKeys' => ['tenants/'.Ctx::tenantId().'/expenses/outro.pdf']]);
                $this->real->reserveStorage($bytes, $tenantId);
            }
        });
        $res = $o['client']->upload("/expenses/{$e->id}/attachments", 'files', 'meu', 'meu.pdf')->assertStatus(201);
        $this->assertSame(['outro.pdf', 'meu.pdf'], array_column($res->json('attachments'), 'name'));
    }

    public function test_despesa_excluida_durante_o_envio_devolve_o_espaco(): void
    {
        $o = $this->office();
        $e = $this->despesa($o);
        $this->app->instance(PlanLimitsService::class, new class($this->app->make(PlanLimitsService::class), $e->id) extends PlanLimitsService
        {
            public function __construct(private PlanLimitsService $real, private string $expenseId) {}

            public function reserveStorage(int|float $bytes, ?string $tenantId = null): void
            {
                Expense::admin()->where('id', $this->expenseId)->update(['deletedAt' => now()]);
                $this->real->reserveStorage($bytes, $tenantId);
            }

            public function addStorage(int|float $bytes, ?string $tenantId = null): void
            {
                $this->real->addStorage($bytes, $tenantId);
            }
        });
        $o['client']->upload("/expenses/{$e->id}/attachments", 'files', 'meu', 'meu.pdf')->assertStatus(404);
        $this->assertSame(0, (int) $o['tenant']->fresh()->storageUsedBytes);
    }

    public function test_abre_e_exclui_o_anexo_escolhido_mesmo_com_a_lista_desatualizada(): void
    {
        $o = $this->office();
        $c = $o['client'];
        $e = $this->despesa($o, ['a.txt', 'b.txt', 'c.txt']);
        $path = "/expenses/{$e->id}/attachments";
        $list = $c->get("/expenses/{$e->id}")->json('attachments');
        $c->del("$path/0?id={$list[0]['id']}")->assertOk();
        // A tela antiga ainda mostra b.txt na posição 1, que agora é de c.txt.
        $b = "conteudo de tenants/{$o['tenant']->id}/expenses/b.txt";
        $this->assertSame($b, $c->get("$path/1?id={$list[1]['id']}")->assertOk()->streamedContent());
        $this->assertSame($b, $c->get("$path/{$list[1]['id']}")->assertOk()->streamedContent());
        $c->get("$path/0?id={$list[0]['id']}")->assertStatus(404);
        $c->get("$path/{$list[0]['id']}")->assertStatus(404);
        // Os apps antigos seguem abrindo pela posição.
        $this->assertSame($b, $c->get("$path/0")->assertOk()->streamedContent());
        $c->get("$path/abc")->assertStatus(400);
        $this->office()['client']->get("$path/{$list[1]['id']}")->assertStatus(404);
        $this->assertSame(['c.txt'], array_column($c->del("$path/{$list[1]['id']}")->assertOk()->json('attachments'), 'name'));
        $c->del("$path/{$list[1]['id']}")->assertStatus(404);
    }

    public function test_editor_abre_o_docx_escolhido_mesmo_com_a_lista_desatualizada(): void
    {
        config(['orvya.doc_editor.secret' => 'segredo-de-teste']);
        $o = $this->office();
        $e = $this->despesa($o, ['a.docx', 'b.docx', 'c.docx']);
        $list = $o['client']->get("/expenses/{$e->id}")->json('attachments');
        $o['client']->del("/expenses/{$e->id}/attachments/0?id={$list[0]['id']}")->assertOk();
        $body = ['type' => 'expenseAttachment', 'id' => $e->id, 'index' => 1];
        $o['client']->post('/doc-editor/sessions', $body + ['attachmentId' => $list[1]['id']])->assertOk()->assertJsonPath('config.document.title', 'b.docx');
        $o['client']->post('/doc-editor/sessions', $body + ['attachmentId' => $list[0]['id']])->assertStatus(404);
        $o['client']->post('/doc-editor/sessions', $body)->assertOk()->assertJsonPath('config.document.title', 'c.docx');
    }

    /** O visualizador guarda a identidade da abertura, e cada gravação do editor troca o arquivo por outro. */
    public function test_visualizador_segue_o_docx_depois_de_concluir_a_edicao(): void
    {
        config(['orvya.doc_editor.secret' => 'segredo-de-teste', 'orvya.doc_editor.internal_url' => 'http://onlyoffice']);
        Http::preventStrayRequests();
        Http::fake([
            'http://onlyoffice/coauthoring/CommandService.ashx' => Http::response(['error' => 4]),
            'http://onlyoffice/cache/files/1/output.docx' => Http::response("PK\x03\x04primeira"),
            'http://onlyoffice/cache/files/2/output.docx' => Http::response("PK\x03\x04segunda"),
        ]);
        $o = $this->office();
        $c = $o['client'];
        $e = $this->despesa($o, ['a.docx', 'b.docx']);
        [$a, $b] = $c->get("/expenses/{$e->id}")->json('attachments');
        $viewer = "/expenses/{$e->id}/attachments/1?id={$b['id']}";
        $target = ['type' => 'expenseAttachment', 'id' => $e->id, 'index' => 1, 'attachmentId' => $b['id']];
        $save = function (array $session, int $version) {
            $jwt = DocEditorJwt::encode(['status' => 6, 'key' => $session['key'], 'url' => "http://onlyoffice/cache/files/$version/output.docx"], 'segredo-de-teste');
            $path = strstr($session['config']['editorConfig']['callbackUrl'], '/api/v1/');
            $this->postJson($path, ['token' => $jwt])->assertOk()->assertExactJson(['error' => 0]);
        };

        $session = $c->post('/doc-editor/sessions', $target)->assertOk()->json();
        $save($session, 1);
        $c->post("/doc-editor/sessions/{$session['key']}/finish")->assertOk()->assertJsonPath('saved', true);
        $this->assertSame("PK\x03\x04primeira", $c->get($viewer)->assertOk()->streamedContent());

        // Editar de novo no mesmo visualizador, sem fechar.
        $again = $c->post('/doc-editor/sessions', $target)->assertOk()->assertJsonPath('config.document.title', 'b.docx')->json();
        $save($again, 2);
        $this->assertSame("PK\x03\x04segunda", $c->get($viewer)->assertOk()->streamedContent());

        // Segue o anexo mesmo com a lista mudada, e nunca abre o vizinho nem o de outro escritório.
        $c->del("/expenses/{$e->id}/attachments/0?id={$a['id']}")->assertOk();
        $this->assertSame("PK\x03\x04segunda", $c->get($viewer)->assertOk()->streamedContent());
        $c->get("/expenses/{$e->id}/attachments/0?id={$a['id']}")->assertStatus(404);
        $this->office()['client']->get($viewer)->assertStatus(404);
        // Excluir pela lista antiga continua recusado: a pessoa não viu a versão editada.
        $c->del("/expenses/{$e->id}/attachments/0?id={$b['id']}")->assertStatus(409);
        $c->del("/expenses/{$e->id}/attachments/{$b['id']}")->assertStatus(404);
        $edited = $c->get("/expenses/{$e->id}")->json('attachments.0.id');
        $c->del("/expenses/{$e->id}/attachments/0?id=$edited")->assertOk();
        $c->get($viewer)->assertStatus(404);
    }

    /** O editor baixa o arquivo depois da abertura: se a lista mudou nesse meio tempo, continua valendo o anexo aberto. */
    public function test_editor_baixa_o_docx_aberto_mesmo_com_outro_anexo_excluido(): void
    {
        config(['orvya.doc_editor.secret' => 'segredo-de-teste']);
        $o = $this->office();
        $e = $this->despesa($o, ['a.docx', 'b.docx', 'c.docx']);
        $list = $o['client']->get("/expenses/{$e->id}")->json('attachments');
        $b = $o['client']->get("/expenses/{$e->id}/attachments/1")->streamedContent();
        $url = $o['client']->post('/doc-editor/sessions', ['type' => 'expenseAttachment', 'id' => $e->id, 'index' => 1, 'attachmentId' => $list[1]['id']])->assertOk()->json('config.document.url');
        $o['client']->del("/expenses/{$e->id}/attachments/0?id={$list[0]['id']}")->assertOk();
        $headers = ['AuthorizationJwt' => 'Bearer '.DocEditorJwt::encode(['payload' => ['url' => $url]], 'segredo-de-teste')];
        $this->assertSame($b, $this->get(strstr($url, '/api/v1/'), $headers)->assertOk()->streamedContent());
    }

    public function test_mais_de_trinta_arquivos_no_envio_explica_o_limite(): void
    {
        $o = $this->office();
        $many = fn (int $n) => array_map(static fn (int $i) => self::arquivo("$i.pdf", 'x'), range(1, $n));
        $res = $this->lote($o['client'], $o, 2, ['files_0' => $many(16), 'files_1' => $many(15)])->assertStatus(422);
        $this->assertSame('Envie até 30 arquivos por vez.', $res->json('error.details.fieldErrors.0.message'));
        $this->assertSame(0, Expense::admin()->where('tenantId', $o['tenant']->id)->count());
    }

    /** Quem criou, mudou ou apagou fica na auditoria, com o valor de antes e o de depois. */
    public function test_auditoria_de_honorarios_despesas_e_comprovantes(): void
    {
        $o = $this->office();
        $c = $o['client'];
        $links = ['matterId' => $o['matter']->id, 'clientId' => $o['contact']->id, 'responsibleId' => $o['user']->id];
        $h = $c->post('/honoraries', ['items' => [['dueDate' => '2026-11-10', 'value' => '10000', 'description' => 'Entrada']]] + $links)->json('0.id');
        $c->put("/honoraries/$h", ['value' => '1000.00', 'dueDate' => '2026-11-20'] + $links)->assertOk();
        $e = $c->post('/expenses', ['items' => [['date' => '2026-11-10', 'value' => '50', 'description' => 'Custas']]] + $links)->json('0.id');
        $c->put("/expenses/$e", ['value' => '45', 'description' => 'Custas'] + $links)->assertOk();
        $id = $c->upload("/expenses/$e/attachments", 'files', 'recibo', 'recibo.pdf')->json('attachments.0.id');
        $c->del("/expenses/$e/attachments/0?id=$id")->assertOk();

        $log = static fn (string $action) => AuditLog::admin()->where('tenantId', $o['tenant']->id)->where('action', $action)->sole();
        $created = $log('honorary.create');
        $this->assertSame(['Honorary', $h, $o['user']->id], [$created->entity, $created->entityId, $created->actorId]);
        $this->assertSame(['value' => '10000', 'description' => 'Entrada'], array_intersect_key($created->after, ['value' => 1, 'description' => 1]));
        $updated = $log('honorary.update');
        // Só o que mudou, com a data como aparece na tela.
        $this->assertEquals([['value' => '10000', 'dueDate' => '2026-11-10'], ['value' => '1000', 'dueDate' => '2026-11-20']], [$updated->before, $updated->after]);
        $this->assertSame('50', $log('expense.create')->after['value']);
        $expense = $log('expense.update');
        $this->assertEquals([['value' => '50'], ['value' => '45']], [$expense->before, $expense->after]);
        $this->assertSame([['name' => 'recibo.pdf', 'size' => 6]], $log('expense.attachments')->after['files']);
        $this->assertSame(['id' => $id, 'name' => 'recibo.pdf', 'sizeBytes' => 6], $log('expense.attachment.remove')->before);

        // Salvar sem mudar nada não cria registro.
        $c->put("/honoraries/$h", ['value' => '1000.00', 'dueDate' => '2026-11-20'] + $links)->assertOk();
        $this->assertSame(1, AuditLog::admin()->where('tenantId', $o['tenant']->id)->where('action', 'honorary.update')->count());
    }
}
