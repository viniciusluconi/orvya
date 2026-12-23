<?php

namespace Tests\Feature;

use App\Core\Context\Ctx;
use App\Core\Jobs\JobsService;
use App\Models\Alert;
use App\Models\Contact;
use App\Models\Court;
use App\Models\Expense;
use App\Models\Honorary;
use App\Models\Matter;
use App\Models\Movement;
use App\Models\StakeholderRole;
use App\Models\Tenant;
use App\Modules\Matters\MattersService;
use Illuminate\Support\Facades\Http;
use PhpOffice\PhpSpreadsheet\IOFactory;
use Tests\TestCase;

/** Caminhos de regra sem caso próprio na suíte original: relatórios, exportações, lote e permissões de cada item. */
class MattersFlowsTest extends TestCase
{
    private const CNJ = '1000123-64.2026.8.26.0100';

    private function role(array $t, string $name): StakeholderRole
    {
        return StakeholderRole::admin()->where('tenantId', $t['tenant']->id)->where('name', $name)->first() ?? StakeholderRole::admin()->create(['tenantId' => $t['tenant']->id, 'name' => $name]);
    }

    private function contact(array $t, array $extra = []): Contact
    {
        return Contact::admin()->create($extra + ['tenantId' => $t['tenant']->id, 'kind' => 'PERSON', 'name' => 'Cliente '.self::uid(), 'isClient' => true, 'createdById' => $t['user']->id]);
    }

    private function matter(array $t, array $extra = []): array
    {
        $client = $this->contact($t);
        $res = $t['client']->post('/matters', $extra + [
            'type' => 'LAWSUIT', 'responsibleId' => $t['user']->id, 'cnjNumber' => self::CNJ,
            'parties' => [['contactId' => $client->id, 'roleId' => $this->role($t, 'Autor')->id, 'isClient' => true, 'isMainClient' => true], ['contactName' => 'Parte adversa '.self::uid(), 'roleId' => $this->role($t, 'Réu')->id]],
        ]);
        $this->assertSame(201, $res->getStatusCode(), $res->getContent());

        return $res->json();
    }

    private function honorary(array $t, array $matter, array $extra = []): Honorary
    {
        return Honorary::admin()->create($extra + ['tenantId' => $t['tenant']->id, 'kind' => 'FIXED', 'description' => 'Serviço', 'value' => '100.00', 'matterId' => $matter['id'], 'clientId' => $matter['parties'][0]['contactId'], 'responsibleId' => $t['user']->id]);
    }

    private function bulk(array $t, array $body): array
    {
        $jobs = $this->app->make(JobsService::class);
        $res = $t['client']->post('/matters/bulk', $body);
        $this->assertSame(202, $res->getStatusCode(), $res->getContent());
        $out = $jobs->runNow('matters.bulk', $jobs->find($res->json('jobId'))['data']);
        $jobs->forget($res->json('jobId'));

        return $out;
    }

    private function sheet(string $content)
    {
        $path = tempnam(sys_get_temp_dir(), 'xlsx');
        file_put_contents($path, $content);
        $sheet = IOFactory::load($path)->getActiveSheet();
        unlink($path);

        return $sheet;
    }

    public function test_encerrar_avisa_honorario_com_alerta_e_lote_de_status(): void
    {
        $t = $this->createTenantWithOwner();
        Tenant::admin()->where('id', $t['tenant']->id)->update(['customLimits' => json_encode(['monitoredLawsuits' => ['value' => 10]])]);
        $matter = $this->matter($t);
        $id = $matter['id'];
        $lawyer = $this->addMember($t['tenant']->id, 'AUTONOMOUS_LAWYER');
        $this->honorary($t, $matter, ['alertOnClose' => true, 'responsibleId' => $lawyer['user']->id]);
        $t['client']->post("/matters/$id/close")->assertOk();
        $alert = Alert::admin()->where('userId', $lawyer['user']->id)->where('category', 'FINANCIAL')->first();
        $this->assertSame('Processo encerrado: '.$matter['title'], $alert->title);
        $this->assertSame('Há honorário com % no êxito a ser cobrado.', $alert->body);
        $this->assertSame("/app/matters/$id", $alert->link);
        // Segundo encerramento não repete o aviso.
        $t['client']->post("/matters/$id/close")->assertOk();
        $this->assertSame(1, Alert::admin()->where('userId', $lawyer['user']->id)->where('category', 'FINANCIAL')->count());

        $this->assertSame(1, $this->bulk($t, ['action' => 'ACTIVATE', 'ids' => [$id]])['done']);
        $this->assertSame('ACTIVE', $t['client']->get("/matters/$id")->json('status'));
        $this->assertSame(1, $this->bulk($t, ['action' => 'CREATE_MONITORS', 'ids' => [$id]])['done']);
        $this->assertTrue($t['client']->get("/matters/$id")->json('isMonitored'));
        // Já monitorado não é ativado de novo e não conta como falha.
        $this->assertSame([1, 0], array_values(array_intersect_key($this->bulk($t, ['action' => 'CREATE_MONITORS', 'ids' => [$id]]), array_flip(['done', 'failed']))));
        $this->assertSame(1, $this->bulk($t, ['action' => 'UNLINK', 'ids' => [$id]])['done']);
        $this->assertFalse($t['client']->get("/matters/$id")->json('isMonitored'));
        $this->assertSame(1, $this->bulk($t, ['action' => 'DELETE', 'ids' => [$id]])['done']);
        $t['client']->get("/matters/$id")->assertStatus(404);
    }

    public function test_lote_valida_contato_e_qualificacao(): void
    {
        $t = $this->createTenantWithOwner();
        $id = $this->matter($t)['id'];
        $c = $t['client'];
        $c->post('/matters/bulk', ['action' => 'CHANGE_CLIENT', 'ids' => [$id]])->assertStatus(422)->assertJsonPath('error.details.fieldErrors.0.path', 'params.clientId');
        $c->post('/matters/bulk', ['action' => 'CHANGE_CLIENT', 'ids' => [$id], 'params' => ['clientId' => 'inexistente']])->assertStatus(422)->assertJsonPath('error.details.fieldErrors.0.path', 'params.clientId');
        $novo = $this->contact($t, ['isClient' => false]);
        $c->post('/matters/bulk', ['action' => 'CHANGE_CLIENT', 'ids' => [$id], 'params' => ['clientId' => $novo->id, 'roleId' => 'inexistente']])->assertStatus(422)->assertJsonPath('error.details.fieldErrors.0.path', 'params.roleId');
        $c->post('/matters/bulk', ['action' => 'CLOSE', 'ids' => []])->assertStatus(422)->assertJsonPath('error.details.fieldErrors.0.message', 'Selecione ao menos um processo');
        $c->post('/matters/bulk', ['action' => 'INEXISTENTE', 'ids' => [$id]])->assertStatus(422);
        $c->post('/matters/bulk', ['action' => 'CLOSE', 'ids' => [$id], 'params' => null])->assertStatus(422);
    }

    public function test_partes_recusam_contato_e_qualificacao_invalidos(): void
    {
        $t = $this->createTenantWithOwner();
        $c = $t['client'];
        $matter = $this->matter($t);
        $id = $matter['id'];
        $c->post("/matters/$id/parties", ['contactId' => 'inexistente'])->assertStatus(422)->assertJsonPath('error.details.fieldErrors.0.path', 'contactId');
        $c->post("/matters/$id/parties", ['contactName' => 'X', 'roleId' => 'inexistente'])->assertStatus(422)->assertJsonPath('error.details.fieldErrors.0.path', 'roleId');
        $c->post("/matters/$id/parties", ['contactName' => 'X', 'isClient' => true])->assertStatus(422)->assertJsonPath('error.details.fieldErrors.0.path', 'roleId');
        $c->put("/matters/$id/parties/inexistente", ['contactName' => 'X'])->assertStatus(404);
        $other = $this->createTenantWithOwner();
        $foreignRole = $this->role($other, 'Autor');
        $c->post("/matters/$id/parties", ['contactName' => 'X', 'roleId' => $foreignRole->id])->assertStatus(422);
        $collaborator = $this->addMember($t['tenant']->id, 'COLLABORATOR');
        $collaborator['client']->post("/matters/$id/parties", ['contactName' => 'X'])->assertStatus(403);
    }

    public function test_permissoes_nos_andamentos_e_lista_global_respeita_visibilidade(): void
    {
        $t = $this->createTenantWithOwner();
        $c = $t['client'];
        $tenantId = $t['tenant']->id;
        $public = $this->matter($t);
        $private = $this->matter($t, ['visibility' => 'PRIVATE']);
        $collaborator = $this->addMember($tenantId, 'COLLABORATOR');
        $body = ['contentHtml' => '<p>Marco zero</p>', 'date' => '2026-10-01'];
        $mine = $c->post("/matters/{$public['id']}/movements", $body)->json();
        $theirs = $collaborator['client']->post("/matters/{$public['id']}/movements", $body);
        $theirs->assertStatus(201);
        $collaborator['client']->put("/matters/{$public['id']}/movements/{$mine['id']}", $body)->assertStatus(403);
        $collaborator['client']->del("/matters/{$public['id']}/movements/{$mine['id']}")->assertStatus(403);
        $collaborator['client']->del("/matters/{$public['id']}/movements/{$theirs->json('id')}")->assertStatus(204);
        $c->del("/matters/{$public['id']}/movements/inexistente")->assertStatus(404);
        $c->post("/matters/{$private['id']}/movements", ['contentHtml' => '<p>Sigiloso</p>', 'date' => '2026-10-02'])->assertStatus(201);
        $collaborator['client']->post("/matters/{$private['id']}/movements", $body)->assertStatus(404);
        $global = $collaborator['client']->get('/movements?limit=50')->json('items');
        $this->assertSame([$public['id']], array_values(array_unique(array_column($global, 'matterId'))));
        $this->assertSame(1, $c->get("/movements?matterId={$private['id']}")->json('total'));
        $this->assertSame(0, $c->get('/movements?source=AUTOMATIC')->json('total'));
        $c->get('/movements?source=OUTRO')->assertStatus(422);
        $c->get('/movements?limit=0')->assertStatus(422);
        // Título do processo também encontra o andamento.
        $this->assertSame(1, $c->get('/movements?q='.urlencode($private['title']))->json('total'));
    }

    public function test_valores_so_grava_quem_edita_e_exportacao(): void
    {
        $t = $this->createTenantWithOwner();
        $matter = $this->matter($t);
        $id = $matter['id'];
        $collaborator = $this->addMember($t['tenant']->id, 'COLLABORATOR');
        $created = $t['client']->post("/matters/$id/demands", ['subject' => 'Base', 'originalValue' => '1000.00', 'baseDate' => '2025-01-15', 'interestPct' => '2', 'penaltyPct' => '10', 'penaltyType' => 2]);
        $created->assertStatus(201);
        $this->assertSame(2, $created->json('penaltyType'));
        $this->assertSame(1, $created->json('interestType'));
        $this->assertFalse($created->json('calc.indexMissing'));
        $collaborator['client']->post("/matters/$id/demands", ['subject' => 'x', 'originalValue' => '1.00', 'baseDate' => '2025-01-01'])->assertStatus(403);
        // "Atualizar valores" regrava o corrigido de cada linha: é edição, como criar ou alterar.
        $collaborator['client']->post("/matters/$id/demands/recalculate")->assertStatus(403);
        $collaborator['client']->get("/matters/$id/demands")->assertOk();
        $t['client']->post("/matters/$id/demands/recalculate")->assertOk();
        $t['client']->put("/matters/$id/demands/inexistente", ['subject' => 'x', 'originalValue' => '1.00', 'baseDate' => '2025-01-01'])->assertStatus(404);
        $other = $this->matter($t);
        $t['client']->put("/matters/{$other['id']}/demands/{$created->json('id')}", ['subject' => 'x', 'originalValue' => '1.00', 'baseDate' => '2025-01-01'])->assertStatus(404);
        $t['client']->post("/matters/$id/demands", ['subject' => 'x', 'originalValue' => '1.00', 'baseDate' => '2025-01-01', 'provisionPct' => '1000.5'])->assertStatus(422)->assertJsonPath('error.details.fieldErrors.0.path', 'provisionPct');
        $t['client']->post("/matters/$id/demands", ['subject' => 'x', 'originalValue' => '1.00', 'baseDate' => '2025-01-01', 'risk' => 4])->assertStatus(422);

        $export = $t['client']->get("/matters/$id/demands/export");
        $export->assertOk();
        $sheet = $this->sheet($export->getContent());
        $this->assertSame('Valores', $sheet->getTitle());
        $this->assertSame('Base', $sheet->getCell('A2')->getValue());
        $this->assertSame('2% a.m. (Original)', $sheet->getCell('E2')->getValue());
        $this->assertSame('10% (Corrigido)', $sheet->getCell('F2')->getValue());
        // Defeito do original corrigido (§13 da revisão funcional): provisão sem percentual saía como 0 (`Number('')`);
        // agora a célula fica vazia, como as demais colunas sem valor.
        $this->assertSame('', (string) $sheet->getCell('H2')->getValue());
        $this->assertSame('Total', $sheet->getCell('A3')->getValue());
        $this->assertSame(1000, (int) $sheet->getCell('C3')->getValue());
        $this->assertStringContainsString('valores-', $export->headers->get('Content-Disposition'));

        // Percentual informado (inclusive 0) continua saindo como número.
        $t['client']->post("/matters/$id/demands", ['subject' => 'Com provisão', 'originalValue' => '500.00', 'baseDate' => '2025-02-01', 'provisionPct' => '10'])->assertStatus(201);
        $t['client']->post("/matters/$id/demands", ['subject' => 'Provisão zero', 'originalValue' => '200.00', 'baseDate' => '2025-03-01', 'provisionPct' => '0'])->assertStatus(201);
        $sheet = $this->sheet($t['client']->get("/matters/$id/demands/export")->getContent());
        $this->assertSame(['Base', 'Com provisão', 'Provisão zero', 'Total'], [$sheet->getCell('A2')->getValue(), $sheet->getCell('A3')->getValue(), $sheet->getCell('A4')->getValue(), $sheet->getCell('A5')->getValue()]);
        $this->assertSame('', (string) $sheet->getCell('H2')->getValue());
        $this->assertSame(10, $sheet->getCell('H3')->getValue());
        $this->assertSame(0, $sheet->getCell('H4')->getValue());
        $this->assertSame('', (string) $sheet->getCell('H5')->getValue());
    }

    public function test_relatorio_e_impressoes_montam_os_blocos_do_original(): void
    {
        Http::fake(['*' => Http::response('%PDF-1.4 sintetico', 200, ['Content-Type' => 'application/pdf'])]);
        $t = $this->createTenantWithOwner(['name' => 'Escritório Relatório']);
        $c = $t['client'];
        $tenantId = $t['tenant']->id;
        $m1 = $this->matter($t, ['claimValue' => '1500.50', 'distributedAt' => '2026-09-15', 'subject' => 'Objeto']);
        $m2 = $this->matter($t, ['type' => 'CASE', 'subject' => 'Consultivo']);
        $id = $m1['id'];
        $this->honorary($t, $m1, ['value' => '300.00']);
        $this->honorary($t, $m1, ['value' => '200.00', 'status' => 'BILLED']);
        Expense::admin()->create(['tenantId' => $tenantId, 'kind' => 'CLIENT_EXPENSE', 'date' => '2026-10-10', 'value' => '50.00', 'description' => 'Custas', 'matterId' => $id, 'clientId' => $m1['parties'][0]['contactId'], 'responsibleId' => $t['user']->id]);
        $c->post("/matters/$id/demands", ['subject' => 'Pedido', 'originalValue' => '1000.00', 'baseDate' => '2026-01-10', 'provisionPct' => '10'])->assertStatus(201);
        $c->post("/matters/$id/movements", ['contentHtml' => '<p>Juntada &amp; conclusão</p>', 'date' => '2026-10-01', 'time' => '10:00'])->assertStatus(201);

        $overview = $c->get("/matters/$id/overview");
        $this->assertSame(['200.00', '300.00', '500.00', 2], [$overview->json('honoraries.billed'), $overview->json('honoraries.toBill'), $overview->json('honoraries.total'), $overview->json('honoraries.count')]);
        $this->assertSame(['0.00', '50.00', '50.00', 1], [$overview->json('expenses.reimbursed'), $overview->json('expenses.toReimburse'), $overview->json('expenses.total'), $overview->json('expenses.count')]);
        $this->assertFalse($overview->json('honoraryBanner'));
        $this->assertSame(1, $overview->json('demands.count'));

        $c->get("/matters/$id/report")->assertOk()->assertHeader('Content-Type', 'application/pdf');
        Http::assertSent(static function ($request) use ($m1) {
            $data = $request->data();
            if (! str_ends_with($request->url(), '/v1/reports/pdf') || $data['title'] !== $m1['title']) {
                return false;
            }
            $headings = array_column(array_filter($data['blocks'], static fn ($b) => $b['kind'] === 'heading'), 'text');
            $fields = array_column($data['blocks'][0]['items'], 1, 0);
            $records = array_filter($data['blocks'], static fn ($b) => $b['kind'] === 'record');

            return $headings === ['Partes', 'Últimos andamentos', 'Valores', 'Próximas atividades', 'Faturamento']
                && $data['office'] === 'Escritório Relatório'
                && str_contains($fields['Status'], 'Ativo 1º Grau')
                && $fields['Número'] === '1000123-64.2026.8.26.0100'
                && str_replace("\u{00a0}", ' ', $fields['Valor da causa']) === 'R$ 1.500,50'
                && $fields['Distribuído em'] === '15/09/2026'
                && $fields['Acesso'] === 'Público'
                && collect($records)->contains(static fn ($b) => $b['items'][1] === ['Descrição', 'Juntada & conclusão'])
                && collect($records)->contains(static fn ($b) => $b['items'][0] === ['Honorários (faturado / a faturar / total)', "R$\u{00a0}200,00 / R$\u{00a0}300,00 / R$\u{00a0}500,00"]);
        });

        $c->get('/matters/print?kind=RESUMO&filters='.urlencode(json_encode(['status' => 'ALL'])))->assertOk()->assertHeader('Content-Disposition', "attachment; filename*=UTF-8''resumo-processos.pdf");
        Http::assertSent(static function ($request) {
            $data = $request->data();
            if ($data['title'] !== 'Resumo de processos') {
                return false;
            }
            $records = array_values(array_filter($data['blocks'], static fn ($b) => $b['kind'] === 'record'));

            return $records[0]['items'] === [['Total', '2']] && $data['subtitle'] === '2 registro(s)'
                && collect($records)->contains(static fn ($b) => $b['items'][0] === ['Instância', 'Extrajudicial (sem instância)']);
        });
        $c->get('/matters/print?kind=FICHA')->assertOk();
        Http::assertSent(static function ($request) {
            $data = $request->data();

            return $data['title'] === 'Ficha de processos' && collect($data['blocks'])->contains('kind', 'pageBreak');
        });
        $c->get('/matters/print?kind=OUTRO')->assertOk()->assertHeader('Content-Disposition', "attachment; filename*=UTF-8''lista-processos.pdf");
        Http::assertSent(static fn ($request) => $request->data()['title'] === 'Relatório de processos');
        $this->assertNotSame($m1['id'], $m2['id']);
    }

    public function test_exportacao_de_partes_e_limite_das_impressoes(): void
    {
        Http::fake(['*' => Http::response('%PDF-1.4 sintetico', 200)]);
        $t = $this->createTenantWithOwner();
        $c = $t['client'];
        $cliente = $this->contact($t, ['documents' => ['cpf' => '52998224725'], 'phones' => [['type' => 'MOBILE_BUSINESS', 'number' => '11999999999']], 'emails' => [['type' => 'BUSINESS', 'address' => 'cliente@teste.local']]]);
        $res = $c->post('/matters', ['type' => 'CASE', 'responsibleId' => $t['user']->id, 'parties' => [['contactId' => $cliente->id, 'roleId' => $this->role($t, 'Autor')->id, 'isClient' => true, 'isMainClient' => true]]]);
        $res->assertStatus(201);
        $export = $c->get("/matters/{$res->json('id')}/parties/export");
        $export->assertOk();
        $this->assertStringContainsString('partes-', $export->headers->get('Content-Disposition'));
        $sheet = $this->sheet($export->getContent());
        $this->assertSame(['Autor', $cliente->name, 'Cliente principal', '52998224725'], [$sheet->getCell('A2')->getValue(), $sheet->getCell('B2')->getValue(), $sheet->getCell('C2')->getValue(), $sheet->getCell('D2')->getValue()]);
        $this->assertSame('11999999999', $sheet->getCell('F2')->getValue());
        // O original buscava `email` em objetos que guardam `address` e a coluna saía vazia (corrigido, §10.7).
        $this->assertSame('cliente@teste.local', $sheet->getCell('E2')->getValue());

        $rows = [];
        for ($i = 0; $i < 201; $i++) {
            $rows[] = ['tenantId' => $t['tenant']->id, 'type' => 'CASE', 'title' => "Volume $i", 'responsibleId' => $t['user']->id, 'createdById' => $t['user']->id];
        }
        Matter::insertRows($rows, 'admin');
        $c->get('/matters/print?kind=FICHA')->assertStatus(422)->assertJsonPath('error.code', 'REPORT_LIMIT_EXCEEDED')->assertJsonPath('error.message', 'O relatório permite até 200 processos. Refine os filtros.');
    }

    public function test_ordenacoes_da_lista(): void
    {
        $t = $this->createTenantWithOwner();
        $older = $this->matter($t, ['distributedAt' => '2026-01-01']);
        $newer = $this->matter($t, ['distributedAt' => '2026-05-01']);
        $none = $this->matter($t, ['cnjNumber' => null]);
        Movement::admin()->create(['tenantId' => $t['tenant']->id, 'matterId' => $older['id'], 'source' => 'MANUAL', 'contentHtml' => '<p>x</p>', 'occurredAt' => '2026-10-01 10:00:00.000']);
        $t['client']->post("/matters/{$older['id']}/movements", ['contentHtml' => '<p>x</p>', 'date' => '2026-10-01'])->assertStatus(201);
        $ids = fn (array $body) => array_column($t['client']->post('/matters/search', $body)->json('items'), 'id');
        // Sem movimentação fica por último, mesmo em ordem crescente.
        $this->assertSame($older['id'], $ids([])[0]);
        $this->assertSame($older['id'], $ids(['sort' => 'lastMovementAt:asc'])[0]);
        $this->assertSame([$newer['id'], $older['id'], $none['id']], $ids(['sort' => 'distributedAt:desc']));
        $this->assertSame([$older['id'], $newer['id'], $none['id']], $ids(['sort' => 'distributedAt:asc']));
        $this->assertSame($none['id'], $ids(['sort' => 'createdAt:desc'])[0]);
        $this->assertSame($older['id'], $ids(['sort' => 'createdAt:asc'])[0]);
        $this->assertCount(3, $ids(['sort' => 'campoInexistente:asc']));
    }

    public function test_importa_andamentos_do_provedor_sem_duplicar(): void
    {
        $t = $this->createTenantWithOwner();
        $matter = Matter::admin()->create(['tenantId' => $t['tenant']->id, 'type' => 'LAWSUIT', 'title' => 'Importação', 'cnjNumber' => '10001236420268260100', 'responsibleId' => $t['user']->id, 'createdById' => $t['user']->id]);
        $service = $this->app->make(MattersService::class);
        $added = Ctx::runAsTenant($t['tenant']->id, static fn () => $service->importMovements($matter->id, $matter->cnjNumber, 'TJSP', null));
        $this->assertSame(4, $added);
        $this->assertSame(4, Movement::admin()->where('matterId', $matter->id)->where('source', 'AUTOMATIC')->count());
        $this->assertNotNull(Matter::admin()->find($matter->id)->lastMovementAt);
        $this->assertSame(0, Ctx::runAsTenant($t['tenant']->id, static fn () => $service->importMovements($matter->id, $matter->cnjNumber, 'TJSP', null)));
        $this->assertSame(4, Movement::admin()->where('matterId', $matter->id)->count());
    }

    public function test_nao_e_possivel_mudar_tribunal_de_processo_monitorado_e_lista_por_falha(): void
    {
        $t = $this->createTenantWithOwner();
        Tenant::admin()->where('id', $t['tenant']->id)->update(['customLimits' => json_encode(['monitoredLawsuits' => ['value' => 5]])]);
        $c = $t['client'];
        $matter = $this->matter($t);
        $c->post("/matters/{$matter['id']}/monitor")->assertOk();
        Matter::admin()->where('id', $matter['id'])->update(['monitorStatus' => 'FAILED']);
        $this->assertSame(1, $c->post('/matters/search', ['monitorStatus' => ['FAILED']])->json('total'));
        $this->assertSame(0, $c->post('/matters/search', ['monitorStatus' => ['LINKED']])->json('total'));
        // CREATE_MONITORS refaz o vínculo com falha e devolve a cota.
        $res = $c->post("/matters/{$matter['id']}/monitor");
        $res->assertOk();
        $this->assertArrayHasKey('quota', $res->json());
        $body = ['type' => 'LAWSUIT', 'responsibleId' => $t['user']->id, 'cnjNumber' => self::CNJ, 'courtId' => null, 'parties' => array_map(static fn ($p) => ['contactId' => $p['contactId'], 'roleId' => $p['roleId'], 'isClient' => $p['isClient'], 'isMainClient' => $p['isMainClient']], $matter['parties'])];
        $c->put("/matters/{$matter['id']}", $body)->assertOk();
        $court = Court::admin()->firstOrCreate(['code' => 'TJSP'], ['name' => 'Tribunal TJSP', 'kind' => 'JUSTICA_ESTADUAL']);
        $changed = $c->put("/matters/{$matter['id']}", ['courtId' => $court->id] + $body);
        $changed->assertStatus(422)->assertJsonPath('error.details.fieldErrors.0.path', 'courtId');
    }

    public function test_andamento_alterado_por_outra_pessoa_nao_e_gravado_por_cima_nem_volta_a_ser_compartilhado(): void
    {
        $t = $this->createTenantWithOwner();
        $matter = Matter::admin()->create(['tenantId' => $t['tenant']->id, 'type' => 'LAWSUIT', 'title' => 'Ação', 'responsibleId' => $t['user']->id, 'createdById' => $t['user']->id]);
        $body = ['contentHtml' => '<p>Contato</p>', 'date' => '2026-12-01', 'time' => null, 'responsibleId' => $t['user']->id, 'instanceId' => null, 'shareWithClient' => true];
        $id = $t['client']->post("/matters/{$matter->id}/movements", $body)->assertStatus(201)->json('id');
        $url = "/matters/{$matter->id}/movements/$id";
        $opened = $t['client']->get("/matters/{$matter->id}/movements")->assertOk()->json('items.0');
        $this->assertNotEmpty($opened['version'] ?? null);

        // Outra pessoa tira do portal e acrescenta um texto interno enquanto o formulário está aberto.
        $internal = $t['client']->put($url, ['contentHtml' => '<p>Contato, com nota interna</p>', 'shareWithClient' => false] + $body, ['If-Match' => $opened['version']])->assertOk()->json();
        $this->assertNotSame($opened['version'], $internal['version']);
        $t['client']->put($url, ['contentHtml' => '<p>Contato feito</p>'] + $body, ['If-Match' => $opened['version']])->assertStatus(409)
            ->assertJsonPath('error.code', 'VERSION_CONFLICT')->assertJsonPath('error.details.movement.version', $internal['version'])
            ->assertJsonPath('error.details.movement.contentHtml', '<p>Contato, com nota interna</p>');
        $row = Movement::admin()->find($id);
        $this->assertSame(['<p>Contato, com nota interna</p>', false], [$row->contentHtml, $row->shareWithClient]);

        // Com a versão atual, a da lista ou a devolvida ao salvar, grava; sem o cabeçalho (aplicativos já instalados), também.
        $this->assertSame($internal['version'], $t['client']->get("/matters/{$matter->id}/movements")->json('items.0.version'));
        $t['client']->put($url, ['contentHtml' => '<p>Contato feito</p>', 'shareWithClient' => false] + $body, ['If-Match' => $internal['version']])->assertOk();
        $t['client']->put($url, ['contentHtml' => '<p>Pelo aplicativo</p>'] + $body)->assertOk()->assertJsonPath('shareWithClient', true);
    }

    public function test_encerrar_nao_avisa_honorario_de_exito_ja_faturado_ou_recebido(): void
    {
        $t = $this->createTenantWithOwner();
        $lawyer = $this->addMember($t['tenant']->id, 'AUTONOMOUS_LAWYER');
        $alerts = static fn () => Alert::admin()->where('userId', $lawyer['user']->id)->where('category', 'FINANCIAL')->count();
        foreach (['BILLED', 'RECEIVED', 'CANCELED'] as $status) {
            $matter = $this->matter($t);
            $this->honorary($t, $matter, ['alertOnClose' => true, 'responsibleId' => $lawyer['user']->id, 'status' => $status]);
            $t['client']->post("/matters/{$matter['id']}/close")->assertOk();
            $this->assertSame(0, $alerts(), $status);
        }
    }
}
