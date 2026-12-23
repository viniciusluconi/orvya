<?php

namespace Tests\Feature;

use App\Core\Database\Db;
use App\Core\Services\SettingsService;
use App\Core\Services\StorageService;
use App\Models\AuditLog;
use App\Models\FinancialAccount;
use App\Models\FinancialEntry;
use App\Modules\Billing\BillingUtil;
use App\Modules\Financial\EntriesService;
use App\Modules\Financial\Schemas;
use Illuminate\Support\Carbon;
use Illuminate\Support\Facades\Http;
use PhpOffice\PhpSpreadsheet\IOFactory;
use Tests\TestCase;

/** F-13 financeiro: configurações, lançamentos, anexos, recorrência, transferências e fluxo de caixa (financial.api.test.ts e entry-attachments.test.ts). */
class FinancialTest extends TestCase
{
    use FinancialFixtures;

    public function test_categorias_seed_hierarquia_de_um_nivel_e_protecoes_do_sistema(): void
    {
        $o = $this->office();
        $c = $o['client'];
        $this->assertSame(24, $o['cats']['count']);
        $impostos = self::cat($o, 'Impostos');
        $this->assertSame(['COFINS', 'IRRF', 'PIS'], array_column($impostos['children'], 'name'));
        $this->assertFalse($impostos['allowsEntries']);
        $this->assertSame(0, $impostos['entriesCount']);
        $child = $c->post('/financial/categories', ['name' => 'ISS', 'color' => '#000000', 'parentId' => $impostos['id']]);
        $child->assertStatus(201)->assertJsonPath('isSystem', false)->assertJsonPath('status', 'ACTIVE');
        $c->post('/financial/categories', ['name' => 'Neto', 'color' => '#000000', 'parentId' => $child->json('id')])->assertStatus(422)->assertJsonPath('error.details.fieldErrors.0.message', 'Somente um nível de subcategoria é permitido');
        $c->post('/financial/categories', ['name' => 'Cor', 'color' => 'azul'])->assertStatus(422)->assertJsonPath('error.details.fieldErrors.0.message', 'Cor inválida');
        $honor = self::cat($o, 'Honorários');
        $c->del("/financial/categories/{$honor['id']}")->assertStatus(422)->assertJsonPath('error.code', 'CATEGORY_SYSTEM');
        $c->put("/financial/categories/{$honor['id']}", ['name' => 'Honorários', 'color' => $honor['color'], 'allowsEntries' => true, 'status' => 'INACTIVE'])->assertStatus(422)->assertJsonPath('error.code', 'CATEGORY_DEFAULT');
        $c->put("/financial/categories/{$child->json('id')}", ['name' => 'ISS retido', 'color' => '#111111', 'parentId' => $impostos['id']])->assertOk()->assertJsonPath('name', 'ISS retido');
        $c->del("/financial/categories/{$child->json('id')}")->assertStatus(204);
        $c->del("/financial/categories/{$impostos['id']}")->assertStatus(409)->assertJsonPath('error.code', 'CATEGORY_HAS_CHILDREN');
        ['client' => $other] = $this->createTenantWithOwner();
        $other->put("/financial/categories/{$honor['id']}", ['name' => 'x'])->assertStatus(404);
        $other->del("/financial/categories/{$honor['id']}")->assertStatus(404);
    }

    public function test_contas_saldo_calculado_padrao_unica_e_centros_de_custo(): void
    {
        $o = $this->office();
        $c = $o['client'];
        $today = self::today();
        $this->assertSame('Conta padrão', $o['defaultAccount']['name']);
        $this->assertTrue($o['defaultAccount']['isDefault']);
        $acc = $c->post('/financial/accounts', ['name' => 'Banco X', 'kind' => 'CHECKING', 'openingBalance' => '1000.00', 'bankCode' => '001', 'agency' => '1', 'accountNumber' => '2', 'startDate' => '2026-01-01']);
        $acc->assertStatus(201)->assertJsonPath('balance', '1000.00')->assertJsonPath('startDate', '2026-01-01T00:00:00.000Z')->assertJsonPath('openingBalance', '1000')->assertJsonPath('manager', null);
        $this->assertArrayNotHasKey('chargeCredentialsEnc', $acc->json());
        $this->assertArrayNotHasKey('chargeWebhookTokenHash', $acc->json());
        $id = $acc->json('id');
        $base = ['counterpartId' => $o['contact']->id, 'accountId' => $id, 'dueDate' => $today, 'kind' => 'STANDALONE'];
        $c->post('/financial/entries', $base + ['direction' => 'IN', 'settled' => true, 'description' => 'Receita', 'value' => '250', 'categoryId' => self::cat($o, 'Rendimentos financeiros')['id']])->assertStatus(201);
        $c->post('/financial/entries', $base + ['direction' => 'OUT', 'settled' => false, 'description' => 'Conta a pagar', 'value' => '100', 'categoryId' => self::cat($o, 'Aluguel')['id']])->assertStatus(201);
        $got = $c->get("/financial/accounts/$id")->json();
        $this->assertSame(['1250.00', '0.00', '100.00', '1150.00'], [$got['balance'], $got['pendingIn'], $got['pendingOut'], $got['forecastBalance']]);
        $c->del("/financial/accounts/$id")->assertStatus(409)->assertJsonPath('error.code', 'ACCOUNT_HAS_ENTRIES');
        $c->del("/financial/accounts/{$o['defaultAccount']['id']}")->assertStatus(422)->assertJsonPath('error.code', 'ACCOUNT_DEFAULT');
        $c->put("/financial/accounts/{$o['defaultAccount']['id']}", ['name' => 'Conta padrão', 'kind' => 'OTHER', 'isDefault' => false])->assertStatus(422)->assertJsonPath('error.code', 'ACCOUNT_DEFAULT_REQUIRED');
        $c->put("/financial/accounts/$id", ['isDefault' => true, 'isActive' => true, 'startDate' => '2026-01-01'] + $acc->json())->assertOk();
        $all = $c->get('/financial/accounts')->json();
        $this->assertCount(1, array_filter($all, static fn ($a) => $a['isDefault']));
        $this->assertSame($id, $all[0]['id']);
        $c->put("/financial/accounts/$id", ['isActive' => false, 'isDefault' => true, 'startDate' => '2026-01-01'] + $acc->json())->assertStatus(422)->assertJsonPath('error.code', 'ACCOUNT_DEFAULT_INACTIVE');
        $c->post('/financial/accounts', ['name' => 'Com gerente', 'managerContactId' => 'inexistente'])->assertStatus(422)->assertJsonPath('error.details.fieldErrors.0.path', 'managerContactId');
        $withManager = $c->post('/financial/accounts', ['name' => 'Com gerente', 'managerContactId' => $o['contact']->id]);
        $withManager->assertStatus(201)->assertJsonPath('manager.name', $o['contact']->name)->assertJsonPath('kind', 'CHECKING');
        $c->del("/financial/accounts/{$withManager->json('id')}")->assertStatus(204);
        $c->get("/financial/accounts/{$withManager->json('id')}")->assertStatus(404);

        $names = array_column($c->get('/financial/cost-centers')->json(), 'name');
        sort($names);
        $this->assertSame(['Civil', 'Família', 'Trabalhista', 'Tributário'], $names);
        $cc = $c->post('/financial/cost-centers', ['name' => 'Previdenciário']);
        $cc->assertStatus(201)->assertJsonPath('status', 'ACTIVE');
        $c->put("/financial/cost-centers/{$cc->json('id')}", ['name' => 'Previdenciário', 'status' => 'INACTIVE'])->assertOk()->assertJsonPath('status', 'INACTIVE');
        $c->post('/financial/entries', $base + ['direction' => 'OUT', 'description' => 'x', 'value' => '1', 'categoryId' => self::cat($o, 'Aluguel')['id'], 'costCenterId' => $cc->json('id')])->assertStatus(422)->assertJsonPath('error.details.fieldErrors.0.message', 'Centro de custo inativo');
        $c->del("/financial/cost-centers/{$cc->json('id')}")->assertStatus(204);
        $c->del("/financial/cost-centers/{$cc->json('id')}")->assertStatus(404);
    }

    /** Duas pessoas com o mesmo cadastro aberto: cada uma grava o que mudou, sem desfazer o que a outra salvou. */
    public function test_edicao_de_cadastro_do_financeiro_muda_so_os_campos_enviados(): void
    {
        $o = $this->office();
        $c = $o['client'];
        $account = $c->post('/financial/accounts', ['name' => 'Banco X', 'openingBalance' => '1000.00', 'bankCode' => '001', 'agency' => '1', 'accountNumber' => '2', 'startDate' => '2026-01-01', 'managerContactId' => $o['contact']->id])->assertStatus(201)->json();
        $url = "/financial/accounts/{$account['id']}";
        $c->put($url, ['isActive' => false])->assertOk();
        $edited = $c->put($url, ['name' => 'Banco Y'])->assertOk()->json();
        $kept = ['kind', 'isDefault', 'startDate', 'openingBalance', 'bankCode', 'agency', 'accountNumber', 'managerContactId'];
        $this->assertSame(['Banco Y', false], [$edited['name'], $edited['isActive']]);
        $this->assertSame(array_intersect_key($account, array_flip($kept)), array_intersect_key($edited, array_flip($kept)));
        $c->put($url, ['startDate' => null, 'openingBalance' => '0'])->assertOk()->assertJsonPath('startDate', null)->assertJsonPath('openingBalance', '0')->assertJsonPath('name', 'Banco Y');
        // A conta padrão continua padrão quando só o nome muda.
        $c->put("/financial/accounts/{$o['defaultAccount']['id']}", ['name' => 'Principal'])->assertOk()->assertJsonPath('isDefault', true);

        $parent = self::cat($o, 'Impostos')['id'];
        $category = $c->post('/financial/categories', ['name' => 'ISS', 'color' => '#111111', 'parentId' => $parent])->assertStatus(201)->json('id');
        $c->put("/financial/categories/$category", ['status' => 'INACTIVE'])->assertOk();
        $r = $c->put("/financial/categories/$category", ['name' => 'ISS retido'])->assertOk();
        $this->assertSame(['ISS retido', '#111111', $parent, true, 'INACTIVE'], array_map($r->json(...), ['name', 'color', 'parentId', 'allowsEntries', 'status']));

        $center = $c->post('/financial/cost-centers', ['name' => 'Previdenciário'])->assertStatus(201)->json('id');
        $c->put("/financial/cost-centers/$center", ['status' => 'INACTIVE'])->assertOk();
        $c->put("/financial/cost-centers/$center", ['name' => 'INSS'])->assertOk()->assertJsonPath('status', 'INACTIVE');
        $c->put("/financial/cost-centers/$center", [])->assertOk()->assertJsonPath('name', 'INSS');
        $c->put("/financial/cost-centers/$center", ['name' => ''])->assertStatus(422);
    }

    public function test_anexa_comprovantes_baixa_o_arquivo_e_isola_o_acesso_entre_escritorios(): void
    {
        $o = $this->office();
        $c = $o['client'];
        $other = $this->office()['client'];
        $today = self::today();
        $created = $c->post('/financial/entries', ['direction' => 'OUT', 'dueDate' => $today, 'counterpartId' => $o['contact']->id, 'description' => 'Comprovante de pagamento', 'value' => '10', 'categoryId' => self::cat($o, 'Aluguel')['id'], 'accountId' => $o['defaultAccount']['id']]);
        $created->assertStatus(201)->assertJsonPath('attachments', []);
        $path = "/financial/entries/{$created->json('id')}";
        $used = fn () => (int) $o['tenant']->fresh()->storageUsedBytes;
        $before = $used();
        $content = 'comprovante de pagamento';
        $other->upload("$path/attachments", 'files', $content, 'comprovante.txt')->assertStatus(404);
        $upload = $c->upload("$path/attachments", 'files', $content, 'comprovante.txt');
        $upload->assertStatus(201)->assertJsonPath('settled', false);
        $this->assertSame([['id' => hash('sha256', FinancialEntry::admin()->find($created->json('id'))->attachmentKeys[0]), 'index' => 0, 'name' => 'comprovante.txt']], $upload->json('attachments'));
        $this->assertArrayNotHasKey('attachmentKeys', $upload->json());
        $this->assertSame(strlen($content), $used() - $before);
        $this->assertCount(2, $c->upload("$path/attachments", 'files', $content, 'segundo.txt')->json('attachments'));
        $c->post("$path/attachments")->assertStatus(422)->assertJsonPath('error.details.fieldErrors.0.path', 'files');
        $c->post("$path/settle", ['date' => $today])->assertOk()->assertJsonPath('settled', true);
        $this->assertCount(2, $c->get($path)->json('attachments'));
        $download = $c->get("$path/attachments/0");
        $download->assertOk();
        $this->assertSame($content, $download->streamedContent());
        $this->assertStringContainsString('comprovante.txt', $download->headers->get('Content-Disposition'));
        $this->assertSame('sandbox', $download->headers->get('Content-Security-Policy'));
        $other->get("$path/attachments/0")->assertStatus(404);
        $c->get("$path/attachments/9")->assertStatus(404);
        $c->get("$path/attachments/-1")->assertStatus(422);
    }

    public function test_remove_anexo_pela_identidade_estavel_e_devolve_a_cota(): void
    {
        $o = $this->office();
        $c = $o['client'];
        $entry = $c->post('/financial/entries', ['direction' => 'OUT', 'dueDate' => self::today(), 'counterpartId' => $o['contact']->id, 'description' => 'Anexos', 'value' => '10', 'categoryId' => self::cat($o, 'Aluguel')['id'], 'accountId' => $o['defaultAccount']['id']])->json();
        $path = "/financial/entries/{$entry['id']}/attachments";
        foreach (['primeiro.pdf' => 'um', 'segundo.pdf' => 'dois!', 'terceiro.pdf' => 'três'] as $name => $body) {
            $initial = $c->upload($path, 'files', $body, $name)->assertStatus(201)->json('attachments');
        }
        $used = fn () => (int) $o['tenant']->fresh()->storageUsedBytes;
        $this->assertSame(strlen('umdois!três'), $used());
        $this->assertMatchesRegularExpression('/^[a-f0-9]{64}$/', $initial[0]['id']);
        $this->assertStringNotContainsString('tenants/', json_encode($initial));

        // Identificador inexistente e outro escritório: nada muda.
        $c->del("$path/not-a-file")->assertStatus(404);
        $this->office()['client']->del("$path/{$initial[0]['id']}")->assertStatus(404);
        $this->assertSame(strlen('umdois!três'), $used());

        // Depois da primeira exclusão os índices mudam; a identidade do segundo arquivo continua valendo.
        $keys = FinancialEntry::admin()->find($entry['id'])->attachmentKeys;
        $c->del("$path/{$initial[0]['id']}")->assertOk();
        $result = $c->del("$path/{$initial[1]['id']}");
        $result->assertOk();
        $this->assertSame([['index' => 0] + $initial[2]], array_map(static fn ($a) => ['index' => $a['index'], 'id' => $a['id'], 'name' => $a['name']], $result->json('attachments')));
        $this->assertSame(strlen('três'), $used());
        $storage = app(StorageService::class);
        $this->assertNull($storage->size($keys[0]));
        $this->assertNull($storage->size($keys[1]));
        $this->assertSame(strlen('três'), $storage->size($keys[2]));
        $logs = AuditLog::admin()->where('entityId', $entry['id'])->where('action', 'financial.entry.attachment.remove')->orderBy('createdAt')->get();
        $this->assertCount(2, $logs);
        $this->assertSame(['id' => $initial[1]['id'], 'name' => 'segundo.pdf', 'sizeBytes' => 5], (array) $logs[1]->before);
        $this->assertSame(3, AuditLog::admin()->where('entityId', $entry['id'])->where('action', 'financial.entry.attachments')->count());
    }

    public function test_alteracao_concorrente_dos_anexos_preserva_arquivo_e_cota(): void
    {
        $o = $this->office();
        $c = $o['client'];
        $entry = $c->post('/financial/entries', ['direction' => 'OUT', 'dueDate' => self::today(), 'counterpartId' => $o['contact']->id, 'description' => 'Anexos', 'value' => '10', 'categoryId' => self::cat($o, 'Aluguel')['id'], 'accountId' => $o['defaultAccount']['id']])->json();
        $path = "/financial/entries/{$entry['id']}/attachments";
        $file = $c->upload($path, 'files', 'conteudo', 'unico.pdf')->json('attachments.0');
        $key = FinancialEntry::admin()->find($entry['id'])->attachmentKeys[0];
        $usedBefore = (int) $o['tenant']->fresh()->storageUsedBytes;
        // Outro envio confirma entre a leitura do lançamento e a gravação da exclusão.
        // A restrição do banco exige que a chave pertença ao escritório do lançamento.
        $concurrent = "tenants/{$o['tenant']->id}/financial-entries/y/concorrente.pdf";
        $this->app->instance(StorageService::class, new class(app(SettingsService::class), $entry['id'], $concurrent) extends StorageService
        {
            public function __construct(SettingsService $settings, private string $entryId, private string $concurrent)
            {
                parent::__construct($settings);
            }

            public function size(string $key, ?array $at = null): ?int
            {
                Db::admin()->update('UPDATE "FinancialEntry" SET "attachmentKeys" = array_append("attachmentKeys", ?::text) WHERE id = ?', [$this->concurrent, $this->entryId]);

                return parent::size($key, $at);
            }
        });
        $c->del("$path/{$file['id']}")->assertStatus(409)->assertJsonPath('error.code', 'ATTACHMENTS_CHANGED');
        $this->assertSame([$key, $concurrent], FinancialEntry::admin()->find($entry['id'])->attachmentKeys);
        $this->assertSame(8, app(StorageService::class)->size($key));
        $this->assertSame($usedBefore, (int) $o['tenant']->fresh()->storageUsedBytes);
        $this->assertSame(0, AuditLog::admin()->where('entityId', $entry['id'])->where('action', 'financial.entry.attachment.remove')->count());
    }

    public function test_entrada_saida_validacoes_baixa_estorno_filtros_e_totais(): void
    {
        $o = $this->office();
        $c = $o['client'];
        $today = self::today();
        $invalid = $c->post('/financial/entries', ['direction' => 'IN', 'kind' => 'CLIENT_EXPENSE', 'dueDate' => '', 'description' => '', 'value' => '0']);
        $invalid->assertStatus(422);
        foreach (['dueDate', 'description', 'value', 'categoryId', 'accountId', 'counterpartId'] as $path) {
            $this->assertContains($path, self::fieldPaths($invalid));
        }
        $base = ['counterpartId' => $o['contact']->id, 'accountId' => $o['defaultAccount']['id']];
        $c->post('/financial/entries', $base + ['direction' => 'IN', 'kind' => 'CLIENT_EXPENSE', 'dueDate' => $today, 'description' => 'x', 'value' => '1', 'categoryId' => self::cat($o, 'Aluguel')['id']])
            ->assertStatus(422)->assertJsonPath('error.details.fieldErrors.0', ['path' => 'kind', 'message' => 'Tipo inválido']);
        $c->post('/financial/entries', $base + ['direction' => 'OUT', 'dueDate' => $today, 'description' => 'x', 'value' => '1', 'categoryId' => self::cat($o, 'Impostos')['id']])
            ->assertStatus(422)->assertJsonPath('error.details.fieldErrors.0.message', 'Esta categoria não permite lançamentos');

        $inE = $c->post('/financial/entries', $base + ['direction' => 'IN', 'kind' => 'HONORARY', 'settled' => false, 'dueDate' => $today, 'description' => 'Honorários outubro', 'value' => '2000', 'categoryId' => self::cat($o, 'Honorários')['id'], 'documentNumber' => 'NF 123']);
        $inE->assertStatus(201)->assertJsonPath('status', 'pending')->assertJsonPath('isTransfer', false)->assertJsonPath('recurrenceCount', 0)->assertJsonPath('category.name', 'Honorários')
            ->assertJsonPath('counterpart.name', $o['contact']->name)->assertJsonPath('account.name', 'Conta padrão')->assertJsonPath('dueDate', "{$today}T00:00:00.000Z")->assertJsonPath('settledAt', null);
        $this->assertCount(1, $inE->json('createdIds'));
        $outE = $c->post('/financial/entries', $base + ['direction' => 'OUT', 'kind' => 'STANDALONE', 'settled' => true, 'dueDate' => $today, 'description' => 'Material', 'value' => '300', 'categoryId' => self::cat($o, 'Suprimentos escritório')['id']]);
        $outE->assertJsonPath('status', 'settled')->assertJsonPath('settledAt', "{$today}T00:00:00.000Z");
        $overdue = $c->post('/financial/entries', $base + ['direction' => 'OUT', 'dueDate' => BillingUtil::addMonthsIso($today, -1), 'description' => 'Conta atrasada', 'value' => '50', 'categoryId' => self::cat($o, 'Aluguel')['id']]);
        $overdue->assertJsonPath('status', 'overdue');

        $c->post("/financial/entries/{$inE->json('id')}/settle", ['date' => $today])->assertOk()->assertJsonPath('settled', true);
        $range = 'from='.BillingUtil::addMonthsIso($today, -2).'&to='.BillingUtil::addMonthsIso($today, 1);
        $list = $c->get("/financial/entries?$range")->json();
        $this->assertCount(3, $list['items']);
        $this->assertSame(3, $list['total']);
        $this->assertSame('Conta atrasada', $list['items'][0]['description']);
        $this->assertSame([
            'settledCount' => 2, 'inPendingCount' => 0, 'outPendingCount' => 1, 'in' => '2000.00', 'out' => '350.00', 'balance' => '1650.00',
            'inSettled' => '2000.00', 'outSettled' => '300.00', 'settledBalance' => '1700.00', 'inPending' => '0.00', 'outPending' => '50.00',
        ], $list['totals']);
        // As quantidades abrangem o período inteiro, mesmo quando só uma linha é carregada no card.
        $paged = $c->get("/financial/entries?$range&limit=1")->json();
        $this->assertCount(1, $paged['items']);
        $this->assertNotNull($paged['nextCursor']);
        $this->assertSame($list['totals'], $paged['totals']);
        $counts = static fn (array $t) => [$t['settledCount'], $t['inPendingCount'], $t['outPendingCount']];
        $this->assertSame([1, 0, 0], $counts($c->get('/financial/entries?direction=IN')->json('totals')));
        $this->assertSame([0, 0, 1], $counts($c->get('/financial/entries?status=overdue')->json('totals')));
        $this->assertCount(1, $c->get('/financial/entries?status=overdue')->json('items'));
        $this->assertCount(1, $c->get('/financial/entries?direction=IN')->json('items'));
        $this->assertSame(['settled' => ['count' => 2, 'value' => '2300.00'], 'pending' => ['count' => 0, 'value' => '0.00'], 'overdue' => ['count' => 1, 'value' => '50.00']], $c->get("/financial/entries/summary?$range")->json('groups'));
        $this->assertSame(['count' => 1, 'value' => '2000.00'], $c->get('/financial/entries/summary?direction=IN')->json('groups.settled'));
        $this->assertCount(1, $c->get('/financial/entries?q=NF%20123')->json('items'));
        $this->assertCount(1, $c->get('/financial/entries?q='.rawurlencode(mb_strtoupper($o['contact']->name)).'&direction=IN')->json('items'));
        $this->assertCount(1, $c->get('/financial/entries?categoryId='.self::cat($o, 'Honorários')['id'])->json('items'));
        $this->assertCount(2, $c->get('/financial/entries?categoryId='.self::cat($o, 'Honorários')['id'].','.self::cat($o, 'Aluguel')['id'])->json('items'));

        $c->post("/financial/entries/{$inE->json('id')}/unsettle")->assertOk()->assertJsonPath('settled', false)->assertJsonPath('settledAt', null);
        $this->assertSame([1, 1, 1], $counts($c->get('/financial/entries')->json('totals')));
        $c->put("/financial/entries/{$outE->json('id')}", ['value' => '320.00', 'description' => 'Material de escritório'])->assertOk()->assertJsonPath('value', '320')->assertJsonPath('description', 'Material de escritório')->assertJsonPath('settled', true);
        $c->put("/financial/entries/{$outE->json('id')}", ['kind' => 'HONORARY'])->assertStatus(422)->assertJsonPath('error.details.fieldErrors.0.path', 'kind');
        $c->put("/financial/entries/{$outE->json('id')}", ['settled' => false, 'documentNumber' => ''])->assertOk()->assertJsonPath('settled', false)->assertJsonPath('settledAt', null)->assertJsonPath('documentNumber', null);
        $c->del("/financial/entries/{$outE->json('id')}")->assertStatus(204);
        $c->get("/financial/entries/{$outE->json('id')}")->assertStatus(404);
        $this->assertSame([0, 1, 1], $counts($c->get('/financial/entries')->json('totals')));

        // Datas e estruturas inválidas respondem 422, e filtros textuais não aceitam objetos (review e query-contracts).
        foreach (['/financial/entries?to=2026-02-30', '/financial/bills?month=2026-99', '/financial/to-bill?q[x]=a', '/financial/entries?limit=501', '/financial/cash-flow?year=1999'] as $url) {
            $this->assertSame(422, $c->get($url)->getStatusCode(), $url);
        }
        $c->get('/financial/to-bill?q=cliente')->assertOk();
    }

    public function test_repetir_mensalmente_edicao_e_exclusao_das_seguintes_e_job_de_recorrencia(): void
    {
        $o = $this->office();
        $c = $o['client'];
        $r = $c->post('/financial/entries', ['direction' => 'OUT', 'dueDate' => '2026-01-31', 'counterpartId' => $o['contact']->id, 'description' => 'Aluguel', 'value' => '4500', 'categoryId' => self::cat($o, 'Aluguel')['id'], 'accountId' => $o['defaultAccount']['id'], 'recurringMonthly' => true]);
        $r->assertStatus(201)->assertJsonPath('recurrenceCount', 12);
        $this->assertCount(12, $r->json('createdIds'));
        $year = static fn () => collect($c->get('/financial/entries?from=2026-01-01&to=2026-12-31')->json('items'));
        $month = static fn ($items, string $m) => $items->first(static fn ($e) => str_starts_with($e['dueDate'], "2026-$m"));
        $all = $year();
        $this->assertSame(['2026-01-31', '2026-02-28', '2026-03-31', '2026-04-30'], $all->take(4)->map(static fn ($e) => substr($e['dueDate'], 0, 10))->all());
        $this->assertSame('2026-12-31', substr($all->last()['dueDate'], 0, 10));
        $june = $month($all, '06');
        $c->put("/financial/entries/{$june['id']}", ['value' => '4800', 'scope' => 'following'])->assertOk();
        $after = $year();
        $this->assertSame('4500', $month($after, '05')['value']);
        $this->assertSame('4800', $month($after, '12')['value']);
        // Ocorrência futura com cobrança ativa no provedor não muda de valor por arrasto da série; descrição pode.
        $august = $month($after, '08');
        FinancialAccount::admin()->where('id', $o['defaultAccount']['id'])->update(['chargeEnabled' => true, 'chargeProvider' => 'ASAAS']);
        FinancialEntry::admin()->where('id', $august['id'])->update(['chargeExternalId' => 'pay_serie', 'chargeStatus' => 'PENDING']);
        $c->put("/financial/entries/{$june['id']}", ['value' => '5000', 'scope' => 'following'])->assertStatus(409)->assertJsonPath('error.code', 'ENTRY_HAS_CHARGE');
        $kept = $year();
        $this->assertSame('4800', $month($kept, '06')['value']);
        $this->assertSame('4800', $month($kept, '08')['value']);
        $c->put("/financial/entries/{$june['id']}", ['value' => '4800', 'description' => 'Aluguel sala', 'scope' => 'following'])->assertOk();
        $this->assertSame('Aluguel sala', $month($year(), '08')['description']);
        $this->assertSame('Aluguel', $month($year(), '05')['description']);
        $c->del("/financial/entries/{$june['id']}?scope=following")->assertStatus(409)->assertJsonPath('error.code', 'ENTRY_HAS_CHARGE');
        FinancialEntry::admin()->where('id', $august['id'])->update(['chargeExternalId' => null, 'chargeStatus' => null]);
        // Mudança de vencimento arrasta as seguintes mantendo o dia.
        $c->put("/financial/entries/{$june['id']}", ['dueDate' => '2026-06-10', 'scope' => 'following'])->assertOk();
        $this->assertSame('2026-09-10', substr($month($year(), '09')['dueDate'], 0, 10));
        $this->assertSame('2026-05-31', substr($month($year(), '05')['dueDate'], 0, 10));

        // Job: série com última ocorrência antiga → materializa até 11 meses à frente.
        $entries = app(EntriesService::class);
        $count = static fn () => FinancialEntry::admin()->where('recurrenceGroupId', $june['recurrenceGroupId'])->whereNull('deletedAt')->count();
        $res = $entries->extendRecurring(Carbon::parse('2027-06-15T12:00:00Z'));
        $this->assertGreaterThan(0, $res['created']);
        $this->assertSame(12 + 17, $count()); // 2027-01 .. 2028-05 (horizonte 2028-05-15), já no dia novo da série
        $this->assertSame('2028-05-10', FinancialEntry::admin()->where('recurrenceGroupId', $june['recurrenceGroupId'])->max('dueDate'));
        $c->del("/financial/entries/{$june['id']}?scope=following")->assertStatus(204);
        $this->assertSame(5, $count());
        $entries->extendRecurring(Carbon::parse('2027-06-15T12:00:00Z'));
        $this->assertSame(5, $count());
    }

    public function test_lancamento_com_cobranca_ativa_ou_paga_no_provedor_fica_protegido(): void
    {
        $o = $this->office();
        $c = $o['client'];
        $today = self::today();
        $entry = $c->post('/financial/entries', ['direction' => 'IN', 'dueDate' => $today, 'counterpartId' => $o['contact']->id, 'description' => 'Com cobrança', 'value' => '100', 'categoryId' => self::cat($o, 'Honorários')['id'], 'accountId' => $o['defaultAccount']['id']])->json();
        $path = "/financial/entries/{$entry['id']}";
        $other = $c->post('/financial/accounts', ['name' => 'Outra', 'kind' => 'OTHER'])->json('id');
        $charge = static fn (array $data) => FinancialEntry::admin()->where('id', $entry['id'])->update($data);
        // Só a conta ainda credenciada no provedor da cobrança trava o lançamento.
        FinancialAccount::admin()->where('id', $o['defaultAccount']['id'])->update(['chargeEnabled' => true, 'chargeProvider' => 'ASAAS']);

        // Cobrança ativa, inclusive sem situação gravada (review.api.test.ts: CHARGE_ALREADY_EXISTS sem chargeStatus).
        foreach (['PENDING', null] as $status) {
            $charge(['chargeExternalId' => 'pay_1', 'chargeStatus' => $status]);
            foreach ([['value' => '200.00'], ['dueDate' => BillingUtil::addMonthsIso($today, 1)], ['accountId' => $other], ['settled' => true]] as $change) {
                $c->put($path, $change)->assertStatus(409)->assertJsonPath('error.code', 'ENTRY_HAS_CHARGE');
            }
            $c->post("$path/settle", ['date' => $today])->assertStatus(409)->assertJsonPath('error.code', 'ENTRY_HAS_CHARGE');
            $c->del($path)->assertStatus(409)->assertJsonPath('error.code', 'ENTRY_HAS_CHARGE');
        }
        // Campos que não mudam a cobrança seguem editáveis, e repetir o valor atual não bloqueia.
        $c->put($path, ['description' => 'Novo texto', 'value' => '100.00'])->assertOk()->assertJsonPath('description', 'Novo texto');

        $charge(['chargeStatus' => 'RECEIVED']);
        $c->del($path)->assertStatus(409)->assertJsonPath('error.code', 'ENTRY_HAS_PAID_CHARGE');

        // Cobrança cancelada libera a baixa e a exclusão.
        $charge(['chargeStatus' => 'CANCELED']);
        $c->post("$path/settle", ['date' => $today])->assertOk()->assertJsonPath('settled', true);
        $c->post("$path/unsettle")->assertOk();
        $c->del($path)->assertStatus(204);
    }

    public function test_transferencia_par_out_in_nao_altera_o_resultado_e_exclusao_remove_o_par(): void
    {
        $o = $this->office();
        $c = $o['client'];
        $today = self::today();
        $year = (int) substr($today, 0, 4);
        $month = (int) substr($today, 5, 2) - 1;
        $bank = $c->post('/financial/accounts', ['name' => 'Banco Y', 'kind' => 'OTHER'])->json();
        $default = $o['defaultAccount']['id'];
        $c->post('/financial/transfers', ['fromAccountId' => $bank['id'], 'toAccountId' => $bank['id'], 'date' => $today, 'value' => '10', 'description' => 'x', 'responsibleId' => $o['user']->id])
            ->assertStatus(422)->assertJsonPath('error.details.fieldErrors.0.path', 'toAccountId');
        $c->post('/financial/transfers', ['fromAccountId' => $default, 'toAccountId' => $bank['id'], 'date' => $today, 'value' => '10', 'description' => 'x', 'responsibleId' => 'ninguem'])
            ->assertStatus(422)->assertJsonPath('error.details.fieldErrors.0.path', 'responsibleId');
        $t = $c->post('/financial/transfers', ['fromAccountId' => $default, 'toAccountId' => $bank['id'], 'date' => $today, 'value' => '700', 'description' => 'Reforço', 'responsibleId' => $o['user']->id]);
        $t->assertStatus(201)->assertJsonPath('value', '700');
        $this->assertCount(2, $t->json('entries'));
        $directions = array_column($t->json('entries'), 'direction');
        sort($directions);
        $this->assertSame(['IN', 'OUT'], $directions);
        $leg = collect($t->json('entries'))->firstWhere('direction', 'IN');
        $this->assertSame('Reforço (de Conta padrão)', $leg['description']);
        $this->assertTrue($leg['isTransfer']);
        $balance = static fn (string $id) => collect($c->get('/financial/accounts')->json())->firstWhere('id', $id)['balance'];
        $this->assertSame('700.00', $balance($bank['id']));
        $this->assertSame('-700.00', $balance($default));
        $totals = $c->get('/financial/entries')->json('totals');
        $this->assertSame(['0.00', '0.00', 0, 0, 0], [$totals['balance'], $totals['in'], $totals['settledCount'], $totals['inPendingCount'], $totals['outPendingCount']]);
        $this->assertSame(1, $c->get("/financial/entries?accountId={$bank['id']}")->json('totals.settledCount'));
        $this->assertSame(24, $c->get('/financial/categories')->json('count')); // categoria técnica de transferência fica oculta
        $this->assertSame('0.00', $c->get("/financial/cash-flow?year=$year")->json("inflowTotal.$month.realized"));
        $this->assertNull($c->get("/financial/cash-flow?year=$year")->json('transfers'));
        $cfAcc = $c->get("/financial/cash-flow?year=$year&accountIds={$bank['id']}")->json();
        $this->assertSame('700.00', $cfAcc['transfers'][$month]['realized']);
        $this->assertSame('700.00', $cfAcc['closingBalance'][$month]['realized']);
        // A baixa avulsa não pode trocar a conta de uma perna sem a Transfer (os saldos divergiriam).
        $c->post("/financial/entries/{$leg['id']}/settle", ['date' => $today, 'accountId' => $default])->assertStatus(422)->assertJsonPath('error.code', 'ENTRY_IS_TRANSFER');
        $c->put("/financial/entries/{$leg['id']}", ['description' => 'x'])->assertStatus(422)->assertJsonPath('error.code', 'ENTRY_IS_TRANSFER');
        $c->post("/financial/entries/{$leg['id']}/unsettle")->assertStatus(422)->assertJsonPath('error.code', 'ENTRY_IS_TRANSFER');
        $this->assertSame('700.00', $balance($bank['id']));
        $c->get("/financial/entries/{$leg['id']}")->assertOk()->assertJsonPath('transfer.id', $t->json('id'));
        $c->del("/financial/accounts/{$bank['id']}")->assertStatus(409);
        $this->office()['client']->get("/financial/transfers/{$t->json('id')}")->assertStatus(404);
        $c->get("/financial/transfers/{$t->json('id')}")->assertOk();
        $c->del("/financial/transfers/{$t->json('id')}")->assertStatus(204);
        $this->assertSame('0.00', $balance($bank['id']));
        $c->get("/financial/transfers/{$t->json('id')}")->assertStatus(404);
        // Excluir uma perna exclui a transferência inteira.
        $again = $c->post('/financial/transfers', ['fromAccountId' => $default, 'toAccountId' => $bank['id'], 'date' => $today, 'value' => '5', 'description' => 'Outra', 'responsibleId' => $o['user']->id])->json();
        $c->del("/financial/entries/{$again['entries'][0]['id']}")->assertStatus(204);
        $c->get("/financial/transfers/{$again['id']}")->assertStatus(404);
        $this->assertSame('0.00', $balance($default));
    }

    public function test_fluxo_de_caixa_saldo_anterior_categorias_realizado_previsto_filtros_e_xlsx(): void
    {
        $o = $this->office();
        $c = $o['client'];
        $year = (int) substr(self::today(), 0, 4);
        $c->put("/financial/accounts/{$o['defaultAccount']['id']}", ['name' => 'Conta padrão', 'kind' => 'OTHER', 'isDefault' => true, 'isActive' => true, 'openingBalance' => '1000'])->assertOk();
        $base = ['counterpartId' => $o['contact']->id, 'accountId' => $o['defaultAccount']['id']];
        $hon = self::cat($o, 'Honorários')['id'];
        $civil = collect($c->get('/financial/cost-centers')->json())->firstWhere('name', 'Civil');
        foreach ([
            ['direction' => 'IN', 'settled' => true, 'dueDate' => ($year - 1).'-12-10', 'description' => 'Ano anterior', 'value' => '500', 'categoryId' => $hon],
            ['direction' => 'IN', 'settled' => true, 'dueDate' => "$year-01-10", 'description' => 'Jan', 'value' => '2000', 'categoryId' => $hon],
            ['direction' => 'OUT', 'settled' => true, 'dueDate' => "$year-01-15", 'description' => 'Jan aluguel', 'value' => '800', 'categoryId' => self::cat($o, 'Aluguel')['id'], 'costCenterId' => null],
            ['direction' => 'IN', 'settled' => false, 'dueDate' => "$year-01-20", 'description' => 'Jan pendente', 'value' => '300', 'categoryId' => $hon],
            ['direction' => 'OUT', 'settled' => false, 'dueDate' => "$year-02-05", 'description' => 'Fev', 'value' => '100', 'categoryId' => self::cat($o, 'Marketing')['id'], 'costCenterId' => $civil['id']],
            ['direction' => 'OUT', 'settled' => true, 'dueDate' => "$year-03-05", 'description' => 'Imposto', 'value' => '40', 'categoryId' => self::cat($o, 'IRRF')['id']],
        ] as $entry) {
            $c->post('/financial/entries', $base + $entry)->assertStatus(201);
        }
        $cf = $c->get("/financial/cash-flow?year=$year");
        $cf->assertOk();
        $b = $cf->json();
        $this->assertSame($year, $b['year']);
        $this->assertSame((int) substr(self::today(), 5, 2) - 1, $b['currentMonth']);
        $this->assertCount(12, $b['months']);
        $this->assertSame(['index' => 2, 'label' => 'Março'], ['index' => $b['months'][2]['index'], 'label' => $b['months'][2]['label']]);
        $this->assertSame(['realized' => '1500.00', 'forecast' => '1500.00'], $b['openingBalance'][0]);
        $honRow = collect($b['inflows'])->firstWhere('name', 'Honorários');
        $this->assertSame(['realized' => '2000.00', 'forecast' => '2300.00'], $honRow['values'][0]);
        $this->assertNull($honRow['parentName']);
        $this->assertSame(['realized' => '800.00', 'forecast' => '800.00'], $b['outflowTotal'][0]);
        $this->assertSame(['realized' => '1200.00', 'forecast' => '1500.00'], $b['periodBalance'][0]);
        $this->assertSame(['realized' => '2700.00', 'forecast' => '3000.00'], $b['closingBalance'][0]);
        $this->assertSame(['realized' => '2700.00', 'forecast' => '3000.00'], $b['openingBalance'][1]);
        $this->assertSame(['realized' => '2700.00', 'forecast' => '2900.00'], $b['closingBalance'][1]);
        // Linhas de saída por "categoria pai/categoria": Aluguel, Impostos › IRRF, Marketing.
        $this->assertSame(['Aluguel', 'IRRF', 'Marketing'], array_column($b['outflows'], 'name'));
        $this->assertSame('Impostos', $b['outflows'][1]['parentName']);
        $this->assertNull($b['transfers']);
        $byCc = $c->get("/financial/cash-flow?year=$year&costCenterIds={$civil['id']}")->json();
        $this->assertSame('0.00', $byCc['openingBalance'][0]['realized']);
        $this->assertSame('100.00', $byCc['outflowTotal'][1]['forecast']);
        $this->assertSame(null, $c->get('/financial/cash-flow?year='.($year - 1))->json('currentMonth'));
        $this->assertSame('past', $c->get('/financial/cash-flow?year='.($year - 1))->json('months.11.kind'));

        $x = $c->get("/financial/cash-flow/export?year=$year");
        $x->assertOk();
        $this->assertStringContainsString('spreadsheetml', $x->headers->get('Content-Type'));
        $this->assertStringContainsString("fluxo-de-caixa-$year.xlsx", $x->headers->get('Content-Disposition'));
        // Mesmas linhas, colunas, negrito, larguras e formato de moeda do original (ExcelJS).
        $tmp = tempnam(sys_get_temp_dir(), 'cf');
        file_put_contents($tmp, $x->getContent());
        $book = IOFactory::load($tmp);
        unlink($tmp);
        $sheet = $book->getActiveSheet();
        $this->assertSame('Orvya', $book->getProperties()->getCreator());
        $this->assertSame("Fluxo de caixa $year", $sheet->getTitle());
        $rows = $sheet->toArray(null, false, false, false);
        $this->assertSame(['Descrição', 'Janeiro realizado', 'Janeiro previsto', 'Fevereiro realizado'], array_slice($rows[0], 0, 4));
        $this->assertSame('Dezembro previsto', $rows[0][24]);
        $this->assertCount(25, $rows[0]);
        $this->assertSame(['Descrição', 'Saldo anterior', 'ENTRADAS', 'Honorários', 'TOTAL DE ENTRADAS', 'SAÍDAS', 'Aluguel', 'Impostos › IRRF', 'Marketing', 'TOTAL DE SAÍDAS', 'SALDO', 'Saldo do período', 'Saldo final'], array_column($rows, 0));
        $this->assertSame([1500.0, 1500.0], [(float) $rows[1][1], (float) $rows[1][2]]);
        $this->assertSame([2000.0, 2300.0], [(float) $rows[3][1], (float) $rows[3][2]]);
        $this->assertSame([2700.0, 2900.0], [(float) $rows[12][3], (float) $rows[12][4]]);
        $this->assertIsNotString($sheet->getCell('B4')->getValue());
        $bold = static fn (string $cell) => $sheet->getStyle($cell)->getFont()->getBold();
        $this->assertSame([true, true, true, false, true, true, false, true, true, true, true], array_map($bold, ['A1', 'Y1', 'B2', 'A4', 'A5', 'A6', 'B7', 'A10', 'A11', 'C12', 'A13']));
        $this->assertEqualsWithDelta(34, $sheet->getColumnDimension('A')->getWidth(), 0.01);
        $this->assertEqualsWithDelta(18, $sheet->getColumnDimension('B')->getWidth(), 0.01);
        $this->assertEqualsWithDelta(18, $sheet->getColumnDimension('Y')->getWidth(), 0.01);
        $this->assertSame('"R$" #,##0.00', $sheet->getStyle('B4')->getNumberFormat()->getFormatCode());
        $this->assertSame('"R$" #,##0.00', $sheet->getStyle('Y13')->getNumberFormat()->getFormatCode());
        $this->assertNotSame('"R$" #,##0.00', $sheet->getStyle('A4')->getNumberFormat()->getFormatCode());
        // Com filtro de conta a planilha ganha a linha de transferências.
        $byAccount = $c->get("/financial/cash-flow/export?year=$year&accountIds={$o['defaultAccount']['id']}");
        $tmp = tempnam(sys_get_temp_dir(), 'cf');
        file_put_contents($tmp, $byAccount->getContent());
        $labels = array_column(IOFactory::load($tmp)->getActiveSheet()->toArray(null, false, false, false), 0);
        unlink($tmp);
        $this->assertContains('Transferências (líquido)', $labels);
    }

    public function test_central_de_relatorios_imprime_o_fluxo_de_caixa_pelo_servico_do_financeiro(): void
    {
        $o = $this->office();
        $c = $o['client'];
        $today = self::today();
        $year = (int) substr($today, 0, 4);
        $c->post('/financial/entries', ['direction' => 'IN', 'settled' => true, 'dueDate' => $today, 'counterpartId' => $o['contact']->id, 'description' => 'Recebido', 'value' => '250', 'categoryId' => self::cat($o, 'Honorários')['id'], 'accountId' => $o['defaultAccount']['id']])->assertStatus(201);
        $filters = rawurlencode(json_encode(['year' => $year]));
        $c->get("/reports/cash-flow/count?filters=$filters")->assertOk()->assertJsonPath('count', 12)->assertJsonPath('unit', 'meses');
        Http::fake(['*/v1/reports/pdf' => Http::response('%PDF-1.7 teste', 200, ['Content-Type' => 'application/pdf'])]);
        $c->get("/reports/cash-flow/print?filters=$filters")->assertOk();
        $body = collect(Http::recorded())->map(static fn ($pair) => $pair[0]->body())->first(static fn (string $b) => str_contains($b, 'Fluxo de caixa'));
        $this->assertNotNull($body);
        $blocks = json_decode($body, true)['blocks'];
        $this->assertCount(12, $blocks);
        $this->assertSame(['Entrada: Honorários', "Realizado: R$\u{00A0}250,00 / Previsto: R$\u{00A0}250,00"], $blocks[(int) substr($today, 5, 2) - 1]['items'][2]);
    }

    public function test_esquemas_do_financeiro_normalizam_como_o_original(): void
    {
        $account = Schemas::accountSchema()->parse(['name' => '  Banco  ', 'openingBalance' => -12.5, 'startDate' => '', 'bankCode' => ' ']);
        $this->assertSame(['name' => 'Banco', 'kind' => 'CHECKING', 'isDefault' => false, 'isActive' => true, 'startDate' => null, 'openingBalance' => '-12.50', 'bankCode' => null, 'agency' => null, 'accountNumber' => null, 'managerContactId' => null], $account);
        $this->assertSame('0', Schemas::accountSchema()->parse(['name' => 'x', 'openingBalance' => ' '])['openingBalance']);
        $this->assertSame('0', Schemas::accountSchema()->parse(['name' => 'x'])['openingBalance']);
        $this->assertSame('#626E85', Schemas::categorySchema()->parse(['name' => 'x'])['color']);
        // Ausente continua ausente; vazio vira null (limpar o campo).
        $update = Schemas::entryUpdateSchema()->parse(['costCenterId' => '', 'settledAt' => '', 'value' => 10]);
        $this->assertSame(['settledAt' => null, 'value' => '10.00', 'costCenterId' => null, 'scope' => 'this'], $update);
        $this->assertSame(['scope' => 'this'], Schemas::entryUpdateSchema()->parse([]));
        $this->assertSame(['a', 'b', 'c'], Schemas::entryListQuery()->parse(['accountId' => ['a, b', 'c', '']])['accountId']);
        $this->assertSame(100, Schemas::entryListQuery()->parse([])['limit']);
        $this->assertFalse(Schemas::transferSchema()->safeParse(['fromAccountId' => 'a', 'toAccountId' => 'a', 'date' => '2026-01-01', 'value' => '1', 'description' => 'x', 'responsibleId' => 'u'])['success']);
        $bill = Schemas::billCreateSchema()->safeParse(['clientId' => 'c', 'dueDate' => '2026-01-01']);
        $this->assertSame([['path' => 'honoraryIds', 'message' => 'Selecione ao menos um item para faturar']], $bill['error']->fieldErrors());
        $this->assertSame('grouped', Schemas::billPdfQuery()->parse([])['layout']);
        $this->assertFalse(Schemas::billListQuery()->safeParse(['month' => '0000-01'])['success']);
        $this->assertSame('overdue', EntriesService::entryStatus(new FinancialEntry(['settled' => false, 'dueDate' => '2026-11-08']), '2026-11-09'));
        $this->assertSame('pending', EntriesService::entryStatus(new FinancialEntry(['settled' => false, 'dueDate' => '2026-11-09']), '2026-11-09'));
        $this->assertSame('settled', EntriesService::entryStatus(new FinancialEntry(['settled' => true, 'dueDate' => '2020-01-01']), '2026-11-09'));
    }
}
