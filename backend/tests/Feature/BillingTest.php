<?php

namespace Tests\Feature;

use App\Core\Http\UploadFile;
use App\Core\Services\AuditService;
use App\Core\Services\StorageService;
use App\Models\Contact;
use App\Models\Expense;
use App\Models\Honorary;
use App\Modules\Billing\BillingService;
use App\Modules\Billing\BillingUtil;
use App\Modules\Billing\Schemas;
use App\Modules\Tenants\PlanLimitsService;
use Illuminate\Http\UploadedFile;
use Tests\TestCase;

/** F-12 faturamento: honorários e despesas (billing.api.test.ts, office-authorization AUTZ-04 e review.api.test.ts). */
class BillingTest extends TestCase
{
    use FinancialFixtures;

    public function test_honorarios_em_lote_percentual_no_exito_edicao_e_exclusao(): void
    {
        ['client' => $c, 'user' => $user, 'contact' => $contact, 'matter' => $matter] = $this->office();
        $links = ['matterId' => $matter->id, 'clientId' => $contact->id, 'responsibleId' => $user->id];
        $res = $c->post('/honoraries', ['kind' => 'FIXED', 'items' => [
            ['dueDate' => '2026-11-10', 'value' => '1500.00', 'description' => 'Entrada'],
            ['dueDate' => '2026-12-10', 'value' => 1000, 'description' => 'Mensalidade', 'recurringMonthly' => true],
        ]] + $links);
        $res->assertStatus(201);
        $rows = $res->json();
        $this->assertCount(13, $rows);
        $this->assertCount(12, array_filter($rows, static fn ($h) => $h['recurringMonthly']));
        $this->assertContains('2027-11-10', array_map(static fn ($h) => substr($h['dueDate'], 0, 10), $rows));
        $this->assertSame($contact->name, $rows[0]['client']['name']);
        $this->assertSame('Mensalidade (1/12)', $rows[1]['description']);
        $this->assertSame('TO_BILL', $rows[0]['status']);
        $this->assertSame($matter->title, $rows[0]['matter']['title']);
        $this->assertNull($rows[0]['consultation']);

        $succ = $c->post('/honoraries', ['kind' => 'SUCCESS_PERCENTAGE', 'successPct' => 20, 'alertOnClose' => true, 'description' => '20% do proveito'] + $links);
        $succ->assertStatus(201)->assertJsonPath('0.status', 'PENDING_SUCCESS')->assertJsonPath('0.successPct', '20')->assertJsonPath('0.value', null);

        $invalid = $c->post('/honoraries', ['kind' => 'FIXED', 'items' => [['dueDate' => '', 'value' => '', 'description' => '']], 'clientId' => $contact->id, 'responsibleId' => $user->id]);
        $invalid->assertStatus(422);
        $paths = self::fieldPaths($invalid);
        foreach (['items.0.dueDate', 'items.0.value', 'items.0.description', 'matterId'] as $path) {
            $this->assertContains($path, $paths);
        }
        $this->assertContains('successPct', self::fieldPaths($c->post('/honoraries', ['kind' => 'SUCCESS_PERCENTAGE'] + $links)->assertStatus(422)));

        $id = $rows[0]['id'];
        $c->put("/honoraries/$id", ['value' => '1800.00', 'description' => 'Entrada corrigida'])->assertOk()->assertJsonPath('value', '1800')->assertJsonPath('description', 'Entrada corrigida');
        $this->assertSame(13, $c->get("/honoraries?clientId={$contact->id}&status=TO_BILL")->json('total'));
        $this->assertSame(1, $c->get("/honoraries?clientId={$contact->id}&status=PENDING_SUCCESS,RECEIVED")->json('total'));
        $this->assertSame(1, $c->get("/honoraries?clientId={$contact->id}&q=corrigida")->json('total'));
        $page = $c->get("/honoraries?clientId={$contact->id}&limit=5")->json();
        $this->assertCount(5, $page['items']);
        $this->assertNotNull($page['nextCursor']);
        // Sem vencimento (êxito) fica por último.
        $all = $c->get("/honoraries?clientId={$contact->id}&limit=200")->json('items');
        $this->assertSame('SUCCESS_PERCENTAGE', end($all)['kind']);
        $c->del("/honoraries/$id")->assertStatus(204);
        $c->get("/honoraries/$id")->assertStatus(404);
        $this->assertNotNull(Honorary::admin()->find($id)->deletedAt);
    }

    public function test_despesas_com_anexo_multipart_adiantamento_e_download(): void
    {
        ['client' => $c, 'user' => $user, 'contact' => $contact, 'matter' => $matter, 'tenant' => $tenant] = $this->office();
        $data = json_encode(['kind' => 'CLIENT_EXPENSE', 'items' => [['date' => '2026-10-01', 'value' => '150.50', 'description' => 'Custas'], ['date' => '2026-10-02', 'value' => '30', 'description' => 'Cópias']], 'matterId' => $matter->id, 'clientId' => $contact->id, 'responsibleId' => $user->id]);
        $res = $c->upload('/expenses', 'files.1', 'recibo', 'recibo cópias.pdf', ['data' => $data]);
        $res->assertStatus(201);
        $this->assertCount(2, $res->json());
        $withFile = collect($res->json())->firstWhere('description', 'Cópias');
        $this->assertSame([['index' => 0, 'name' => 'recibo_copias.pdf']], array_map(static fn ($a) => array_diff_key($a, ['id' => true]), $withFile['attachments']));
        $this->assertMatchesRegularExpression('/^[0-9a-f]{64}$/', $withFile['attachments'][0]['id']);
        $this->assertSame([], collect($res->json())->firstWhere('description', 'Custas')['attachments']);
        $this->assertSame(6, (int) $tenant->fresh()->storageUsedBytes);
        $dl = $c->get("/expenses/{$withFile['id']}/attachments/0");
        $dl->assertOk();
        $this->assertStringContainsString('recibo_copias.pdf', $dl->headers->get('Content-Disposition'));
        $this->assertSame('recibo', $dl->streamedContent());
        $c->get("/expenses/{$withFile['id']}/attachments/7")->assertStatus(404);
        $c->get("/expenses/{$withFile['id']}/attachments/abc")->assertStatus(400);
        $c->upload('/expenses', 'files', 'x', 'a.txt', ['data' => '{invalido'])->assertStatus(422)->assertJsonPath('error.details.fieldErrors.0.path', 'data');

        $adv = $c->post('/expenses', ['kind' => 'ADVANCE', 'items' => [['date' => '2026-09-01', 'value' => '500', 'description' => 'Adiantamento de custas']], 'clientId' => $contact->id, 'responsibleId' => $user->id]);
        $adv->assertStatus(201)->assertJsonPath('0.status', 'ADVANCED');
        $c->put("/expenses/{$res->json('0.id')}", ['value' => '160.00'])->assertOk()->assertJsonPath('value', '160');
        $this->assertSame(2, $c->get("/expenses?clientId={$contact->id}&kind=CLIENT_EXPENSE")->json('total'));

        // Anexos avulsos: envio, exclusão por posição e devolução da cota.
        $more = $c->upload("/expenses/{$withFile['id']}/attachments", 'files', 'segundo', 'nota.txt');
        $more->assertStatus(201);
        $this->assertSame(['recibo_copias.pdf', 'nota.txt'], array_column($more->json('attachments'), 'name'));
        $this->assertSame(13, (int) $tenant->fresh()->storageUsedBytes);
        $removed = $c->del("/expenses/{$withFile['id']}/attachments/0");
        $removed->assertOk();
        $this->assertSame([['index' => 0, 'name' => 'nota.txt']], array_map(static fn ($a) => array_diff_key($a, ['id' => true]), $removed->json('attachments')));
        $this->assertSame(7, (int) $tenant->fresh()->storageUsedBytes);
        $c->del("/expenses/{$withFile['id']}/attachments/5")->assertStatus(404);
        $c->post("/expenses/{$withFile['id']}/attachments")->assertStatus(422);
        $c->del("/expenses/{$withFile['id']}")->assertStatus(204);
        $c->get("/expenses/{$withFile['id']}")->assertStatus(404);
    }

    public function test_varios_arquivos_na_mesma_linha_como_envia_a_interface(): void
    {
        ['client' => $c, 'user' => $user, 'contact' => $contact, 'matter' => $matter] = $this->office();
        $data = json_encode(['kind' => 'CLIENT_EXPENSE', 'items' => [['date' => '2026-10-01', 'value' => '10', 'description' => 'Custas'], ['date' => '2026-10-02', 'value' => '20', 'description' => 'Cópias']], 'matterId' => $matter->id, 'clientId' => $contact->id, 'responsibleId' => $user->id]);
        $file = static function (string $name, string $body): UploadedFile {
            $tmp = tempnam(sys_get_temp_dir(), 'up');
            file_put_contents($tmp, $body);

            return new UploadedFile($tmp, $name, null, null, true);
        };
        // A interface envia `files.0` repetido como `files.0[]`; o PHP entrega `files_0` como lista e `files_1` como arquivo único.
        $res = $this->call('POST', '/api/v1/expenses', ['data' => $data], (new \ReflectionMethod($c, 'cookies'))->invoke($c), ['files_0' => [$file('a.pdf', 'um'), $file('b.pdf', 'dois')], 'files_1' => $file('c.pdf', 'tres')], ['HTTP_ACCEPT' => 'application/json', 'HTTP_X_CSRF_TOKEN' => (new \ReflectionClass($c))->getConstant('CSRF'), 'CONTENT_TYPE' => 'multipart/form-data; boundary=x']);
        $res->assertStatus(201);
        $this->assertSame(['a.pdf', 'b.pdf'], array_column(collect($res->json())->firstWhere('description', 'Custas')['attachments'], 'name'));
        $this->assertSame(['c.pdf'], array_column(collect($res->json())->firstWhere('description', 'Cópias')['attachments'], 'name'));
    }

    public function test_resumo_de_kpis_por_cliente_e_processo(): void
    {
        ['client' => $c, 'user' => $user, 'contact' => $contact, 'matter' => $matter] = $this->office();
        $links = ['matterId' => $matter->id, 'clientId' => $contact->id, 'responsibleId' => $user->id];
        $c->post('/honoraries', ['items' => [['dueDate' => '2026-10-10', 'value' => '1000', 'description' => 'A'], ['dueDate' => '2026-10-11', 'value' => '500', 'description' => 'B']]] + $links)->assertStatus(201);
        $c->post('/expenses', ['kind' => 'CLIENT_EXPENSE', 'items' => [['date' => '2026-10-01', 'value' => '100', 'description' => 'Custas']]] + $links)->assertStatus(201);
        $c->post('/expenses', ['kind' => 'ADVANCE', 'items' => [['date' => '2026-10-01', 'value' => '300', 'description' => 'Adiantamento']]] + $links)->assertStatus(201);
        $s = $c->get("/billing/summary?clientId={$contact->id}");
        $s->assertOk();
        $this->assertSame(['count' => 2, 'gross' => '1500.00', 'billedReceivedNet' => '0.00', 'toBillNet' => '1407.75', 'toBillGross' => '1500.00'], $s->json('honoraries'));
        $this->assertSame(['count' => 1, 'reimbursed' => '0.00', 'toReimburse' => '100.00'], $s->json('expenses'));
        $this->assertSame(['count' => 1, 'advanced' => '300.00', 'used' => '100.00', 'balance' => '200.00'], $s->json('advances'));
        $this->assertSame('1500.00', $c->get("/billing/summary?matterId={$matter->id}")->json('honoraries.gross'));
    }

    public function test_item_faturado_durante_a_edicao_nao_recebe_a_alteracao(): void
    {
        ['client' => $c, 'user' => $user, 'contact' => $contact, 'matter' => $matter] = $this->office();
        $links = ['matterId' => $matter->id, 'clientId' => $contact->id, 'responsibleId' => $user->id];
        $hon = $c->post('/honoraries', ['items' => [['dueDate' => '2026-10-10', 'value' => '1000', 'description' => 'A']]] + $links)->json(0);
        $exp = $c->post('/expenses', ['kind' => 'CLIENT_EXPENSE', 'items' => [['date' => '2026-10-01', 'value' => '100', 'description' => 'Custas']]] + $links)->json(0);
        // A fatura concorrente confirma entre a leitura do item e a gravação da edição.
        $this->app->bind(BillingService::class, fn ($app) => new class($app->make(StorageService::class), $app->make(PlanLimitsService::class), $app->make(AuditService::class), $hon['id'], $exp['id']) extends BillingService
        {
            public function __construct($storage, $limits, $audit, private string $honId, private string $expId)
            {
                parent::__construct($storage, $limits, $audit);
            }

            public function assertLinks(array $l): void
            {
                parent::assertLinks($l);
                Honorary::admin()->where('id', $this->honId)->update(['status' => 'BILLED']);
                Expense::admin()->where('id', $this->expId)->update(['status' => 'BILLED']);
            }
        });
        $c->put("/honoraries/{$hon['id']}", ['value' => '5000'])->assertStatus(409)->assertJsonPath('error.code', 'HONORARY_BILLED');
        $c->put("/expenses/{$exp['id']}", ['value' => '900'])->assertStatus(409)->assertJsonPath('error.code', 'EXPENSE_BILLED');
        $this->assertSame('1000', Honorary::admin()->find($hon['id'])->value);
        $this->assertSame('100', Expense::admin()->find($exp['id'])->value);
    }

    public function test_permissao_sem_honoraries_access_e_isolamento_entre_escritorios(): void
    {
        ['client' => $c, 'tenant' => $tenant, 'user' => $user, 'contact' => $contact, 'matter' => $matter] = $this->office();
        $h = $c->post('/honoraries', ['items' => [['dueDate' => '2026-10-10', 'value' => '1000', 'description' => 'A']], 'matterId' => $matter->id, 'clientId' => $contact->id, 'responsibleId' => $user->id])->json(0);
        $e = $c->post('/expenses', ['items' => [['date' => '2026-10-10', 'value' => '10', 'description' => 'D']], 'matterId' => $matter->id, 'clientId' => $contact->id, 'responsibleId' => $user->id])->json(0);
        ['client' => $plain] = $this->addMember($tenant->id, 'AUTONOMOUS_LAWYER');
        $plain->get('/honoraries')->assertStatus(403);
        $plain->get('/expenses')->assertStatus(403);
        $plain->get('/billing/summary')->assertStatus(403);
        ['client' => $allowed] = $this->addMember($tenant->id, 'COLLABORATOR', ['canAccessHonoraries' => true]);
        $allowed->get('/honoraries')->assertOk();
        ['client' => $other, 'user' => $otherUser] = $this->createTenantWithOwner();
        $other->get("/honoraries/{$h['id']}")->assertStatus(404);
        $other->put("/honoraries/{$h['id']}", ['value' => '1'])->assertStatus(404);
        $other->del("/honoraries/{$h['id']}")->assertStatus(404);
        $other->get("/expenses/{$e['id']}")->assertStatus(404);
        $other->put("/expenses/{$e['id']}", ['value' => '1'])->assertStatus(404);
        $other->upload("/expenses/{$e['id']}/attachments", 'files', 'x', 'a.txt')->assertStatus(404);
        $this->assertSame(0, $other->get('/honoraries')->json('total'));
        $other->post('/honoraries', ['items' => [['dueDate' => '2026-10-10', 'value' => '1', 'description' => 'x']], 'matterId' => $matter->id, 'clientId' => $contact->id, 'responsibleId' => $otherUser->id])->assertStatus(422);
    }

    public function test_visibilidade_do_faturamento_segue_a_do_processo(): void
    {
        ['client' => $owner, 'tenant' => $tenant, 'user' => $ownerUser] = $this->office();
        ['user' => $creator] = $this->addMember($tenant->id, 'AUTONOMOUS_LAWYER');
        ['client' => $biller] = $this->addMember($tenant->id, 'AUTONOMOUS_LAWYER', ['canAccessHonoraries' => true]);
        ['client' => $finance, 'user' => $financeUser] = $this->addMember($tenant->id, 'AUTONOMOUS_LAWYER', ['canAccessFinancial' => true]);
        $m = $this->newCase($tenant->id, $creator->id, 'PRIVATE');
        $contact = Contact::admin()->create(['tenantId' => $tenant->id, 'kind' => 'PERSON', 'isClient' => true, 'name' => 'Cliente '.self::uid(), 'createdById' => $ownerUser->id]);
        $h = $owner->post('/honoraries', ['kind' => 'FIXED', 'matterId' => $m->id, 'clientId' => $contact->id, 'responsibleId' => $ownerUser->id, 'items' => [['dueDate' => '2026-11-10', 'value' => '100', 'description' => 'Serviço sigiloso']]]);
        $h->assertStatus(201);
        $id = $h->json('0.id');

        // Honorários não mostram linha de processo oculto em lista, detalhe, resumo e contato.
        $this->assertSame([], $biller->get("/honoraries?clientId={$contact->id}")->json('items'));
        $this->assertSame([], $biller->get("/honoraries?matterId={$m->id}")->json('items'));
        $biller->get("/honoraries/$id")->assertStatus(404);
        $biller->put("/honoraries/$id", ['value' => '1'])->assertStatus(404);
        $biller->del("/honoraries/$id")->assertStatus(404);
        $this->assertSame(0, $biller->get("/billing/summary?matterId={$m->id}")->json('honoraries.count'));
        $this->assertSame([], $biller->get("/contacts/{$contact->id}/related/honoraries")->json());
        $this->assertSame('0.00', $biller->get("/contacts/{$contact->id}/summary")->json('honoraries.gross'));

        // Anexo de despesa de processo oculto responde 404.
        $e = Expense::admin()->create(['tenantId' => $tenant->id, 'kind' => 'CLIENT_EXPENSE', 'date' => BillingUtil::dateOf('2026-10-10'), 'value' => '10', 'description' => 'Custas', 'attachmentKeys' => ["tenants/{$tenant->id}/expenses/x"], 'matterId' => $m->id, 'clientId' => $contact->id, 'responsibleId' => $ownerUser->id]);
        $biller->get("/expenses/{$e->id}/attachments/0")->assertStatus(404);
        $biller->get("/expenses/{$e->id}")->assertStatus(404);
        $this->assertSame(0, $biller->get("/expenses?clientId={$contact->id}")->json('total'));

        // Módulo financeiro fica isento e o rótulo do processo segue oculto.
        $list = $finance->get("/honoraries?clientId={$contact->id}");
        $list->assertOk();
        $this->assertSame([$id], array_column($list->json('items'), 'id'));
        $this->assertNull($list->json('items.0.matter'));
        $this->assertStringNotContainsString($m->title, $list->getContent());
        $this->assertStringNotContainsString($m->title, $finance->get("/contacts/{$contact->id}/related/honoraries")->assertOk()->getContent());
        $this->assertSame('100.00', $finance->get("/billing/summary?matterId={$m->id}")->json('honoraries.gross'));

        // Acesso financeiro não concede acesso ao título do processo privado nem permite vincular a ele.
        $entry = $owner->post('/financial/entries', [
            'direction' => 'IN', 'kind' => 'HONORARY', 'dueDate' => '2026-11-10', 'description' => 'Recebimento', 'value' => '100',
            'counterpartId' => $contact->id, 'matterId' => $m->id, 'accountId' => $owner->get('/financial/accounts')->json('0.id'),
            'categoryId' => collect($owner->get('/financial/categories')->json('items'))->firstWhere('name', 'Honorários')['id'],
        ]);
        $entry->assertStatus(201)->assertJsonPath('matter.title', $m->title);
        $finance->get("/financial/entries/{$entry->json('id')}")->assertOk()->assertJsonPath('matter', null);
        $finance->post('/honoraries', ['kind' => 'FIXED', 'matterId' => $m->id, 'clientId' => $contact->id, 'responsibleId' => $financeUser->id, 'items' => [['dueDate' => '2026-11-10', 'value' => '100', 'description' => 'Vínculo indevido']]])
            ->assertStatus(422)->assertJsonPath('error.details.fieldErrors.0.path', 'matterId');
    }

    public function test_datas_dinheiro_e_anexos_por_linha(): void
    {
        $this->assertSame('2026-02-28', BillingUtil::addMonthsIso('2026-01-31', 1));
        $this->assertSame('2028-02-29', BillingUtil::addMonthsIso('2027-12-31', 2));
        $this->assertSame('2025-12-15', BillingUtil::addMonthsIso('2026-01-15', -1));
        $this->assertSame('2026-11-08', BillingUtil::todayIsoSP(new \DateTimeImmutable('2026-11-09T02:30:00Z')));
        $this->assertSame('2026-11-09', BillingUtil::todayIsoSP(new \DateTimeImmutable('2026-11-09T03:00:00Z')));
        $this->assertSame(['2026-02-01T00:00:00.000Z', '2026-03-01T00:00:00.000Z'], array_map(static fn ($d) => $d->format('Y-m-d\TH:i:s.v\Z'), array_values(BillingUtil::monthRange('2026-02'))));
        $this->assertSame(100075, BillingUtil::cents('1000.75'));
        $this->assertSame(0, BillingUtil::cents(null));
        $this->assertSame('-0.05', BillingUtil::fromCents(-5));
        $this->assertSame('comprovante 1.pdf', BillingUtil::attachmentName('tenants/t/expenses/uuid/comprovante%201.pdf'));

        $file = static fn (string $field) => ['fieldname' => $field, 'file' => new UploadFile('x', "$field.txt", 'text/plain', 1)];
        $byRow = BillingService::filesByRow([$file('files'), $file('file'), $file('files.2'), $file('files[2]'), $file('files_3'), $file('files_3[1]'), $file('outro'), $file('files.x')]);
        $this->assertSame([0, 2, 3], array_keys($byRow));
        $this->assertSame(['files.txt', 'file.txt'], array_map(static fn (UploadFile $f) => $f->originalname, $byRow[0]));
        $this->assertCount(2, $byRow[2]);
        $this->assertCount(2, $byRow[3]);

        $q = Schemas::billingListQuery()->parse(['status' => ['TO_BILL, BILLED', ' '], 'limit' => '7']);
        $this->assertSame(['TO_BILL', 'BILLED'], $q['status']);
        $this->assertSame(7, $q['limit']);
        $this->assertArrayNotHasKey('status', Schemas::billingListQuery()->parse([]));
        $update = Schemas::honoraryUpdateSchema()->parse(['matterId' => '', 'value' => 12.5]);
        $this->assertSame(['value' => '12.50', 'matterId' => null], $update);
        $this->assertFalse(Schemas::expenseUpdateSchema()->safeParse(['value' => '0'])['success']);
        $this->assertFalse(Schemas::expenseUpdateSchema()->safeParse(['value' => '1.234'])['success']);
    }

    /** §10.7: a despesa não expõe as chaves do armazenamento, e a remoção confere o anexo, como no lançamento. */
    public function test_despesa_nao_expoe_chaves_e_remocao_confere_o_anexo(): void
    {
        $o = $this->office();
        $t = $o['tenant']->id;
        $keys = ["tenants/$t/expenses/aaa-recibo.pdf", "tenants/$t/expenses/bbb-nota.pdf"];
        $e = Expense::admin()->create(['tenantId' => $t, 'kind' => 'CLIENT_EXPENSE', 'date' => BillingUtil::dateOf('2026-10-10'), 'value' => '10', 'description' => 'Custas', 'attachmentKeys' => $keys, 'matterId' => $o['matter']->id, 'clientId' => $o['contact']->id, 'responsibleId' => $o['user']->id]);
        $expected = array_map(static fn (string $k, int $i) => ['id' => hash('sha256', $k), 'index' => $i, 'name' => BillingUtil::attachmentName($k)], $keys, array_keys($keys));

        $one = $o['client']->get("/expenses/{$e->id}")->assertOk();
        $this->assertArrayNotHasKey('attachmentKeys', $one->json());
        $this->assertSame($expected, $one->json('attachments'));
        $this->assertStringNotContainsString("tenants/$t/", $one->getContent());
        $list = $o['client']->get("/expenses?clientId={$o['contact']->id}")->assertOk();
        $this->assertArrayNotHasKey('attachmentKeys', $list->json('items.0'));
        $this->assertStringNotContainsString("tenants/$t/", $list->getContent());

        // Lista desatualizada: o índice 0 já não é o anexo que a pessoa viu.
        $o['client']->del("/expenses/{$e->id}/attachments/0?id=".hash('sha256', $keys[1]))->assertStatus(409)->assertJsonPath('error.code', 'ATTACHMENTS_CHANGED');
        $this->assertSame($keys, Expense::admin()->find($e->id)->attachmentKeys);
        $removed = $o['client']->del("/expenses/{$e->id}/attachments/0?id=".hash('sha256', $keys[0]));
        $removed->assertOk();
        $this->assertSame([$keys[1]], Expense::admin()->find($e->id)->attachmentKeys);
        $this->assertSame([['id' => hash('sha256', $keys[1]), 'index' => 0, 'name' => BillingUtil::attachmentName($keys[1])]], $removed->json('attachments'));
        // Sem o id (cliente antigo), continua pelo índice.
        $o['client']->del("/expenses/{$e->id}/attachments/0")->assertOk();
        $this->assertSame([], Expense::admin()->find($e->id)->attachmentKeys);
    }
}
