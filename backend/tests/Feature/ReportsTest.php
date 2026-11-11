<?php

namespace Tests\Feature;

use App\Core\Database\Db;
use App\Core\Errors\AppError;
use App\Core\Support\Reports;
use App\Models\Activity;
use App\Models\Consultation;
use App\Models\Contact;
use App\Modules\Reports\ReportData;
use App\Modules\Reports\ReportsService;
use App\Modules\Tenants\TenantProvisioningService;
use Illuminate\Support\Carbon;
use Illuminate\Support\Facades\Http;
use Tests\TestCase;

class ReportsTest extends TestCase
{
    use ActivitiesHelpers;

    private static function filters(array $filters): string
    {
        return '?filters='.rawurlencode(json_encode($filters === [] ? new \stdClass : $filters));
    }

    public function test_conta_somente_a_quantidade_filtrada(): void
    {
        ['client' => $c, 'user' => $user, 'tenant' => $tenant] = $this->createTenantWithOwner();
        $base = ['tenantId' => $tenant->id, 'createdById' => $user->id, 'responsibleId' => $user->id, 'type' => 'HEARING', 'title' => 'A', 'status' => 'DONE', 'dueDate' => Carbon::parse('2026-11-15T00:00:00Z')];
        Activity::admin()->create($base + ['matterId' => $this->newMatter($tenant->id, $user->id)->id]);
        Activity::admin()->create(['status' => 'OPEN'] + $base + ['matterId' => $this->newMatter($tenant->id, $user->id)->id]);
        $r = $c->get('/reports/activities/count'.self::filters(['status' => 'DONE', 'types' => ['HEARING'], 'from' => '2026-11-01', 'to' => '2026-11-30', 'people' => [$user->id]]));
        $r->assertOk();
        $this->assertSame(['count' => 1, 'unit' => 'registros'], $r->json());
    }

    public function test_preserva_filtros_de_contatos(): void
    {
        ['client' => $c, 'user' => $user, 'tenant' => $tenant] = $this->createTenantWithOwner();
        Contact::admin()->create(['tenantId' => $tenant->id, 'kind' => 'PERSON', 'name' => 'Maria', 'createdById' => $user->id, 'isClient' => false]);
        Contact::admin()->create(['tenantId' => $tenant->id, 'kind' => 'PERSON', 'name' => 'João', 'createdById' => $user->id, 'isClient' => false]);
        Contact::admin()->create(['tenantId' => $tenant->id, 'kind' => 'PERSON', 'name' => 'Marta', 'createdById' => $user->id, 'isClient' => true]);
        $this->assertSame(1, $c->get('/reports/contacts/count'.self::filters(['isClient' => false, 'letter' => 'm']))->json('count'));
    }

    public function test_preserva_filtros_de_processos_na_contagem(): void
    {
        ['client' => $c, 'user' => $user, 'tenant' => $tenant] = $this->createTenantWithOwner();
        $this->newMatter($tenant->id, $user->id, ['status' => 'CLOSED']);
        $this->newMatter($tenant->id, $user->id);
        $count = $c->get('/reports/matters/count'.self::filters(['status' => 'CLOSED']));
        $count->assertOk();
        $this->assertSame(['count' => 1, 'unit' => 'registros'], $count->json());
    }

    public function test_aplica_a_visibilidade_existente_ao_selecionar_um_processo_especifico(): void
    {
        ['client' => $c, 'user' => $user, 'tenant' => $tenant] = $this->createTenantWithOwner();
        ['client' => $colleague] = $this->addMember($tenant->id, 'AUTONOMOUS_LAWYER');
        $matter = $this->newMatter($tenant->id, $user->id, ['visibility' => 'PRIVATE']);
        foreach (['parties', 'values'] as $type) {
            $colleague->get("/reports/$type/count".self::filters(['matterId' => $matter->id]))->assertStatus(404);
            $this->assertSame(['count' => 0, 'unit' => 'registros'], $c->get("/reports/$type/count".self::filters(['matterId' => $matter->id]))->json());
        }
        $c->get('/reports/parties/count'.self::filters([]))->assertStatus(422)->assertJsonPath('error.details.fieldErrors.0.path', 'matterId');
    }

    public function test_imprime_processos_partes_valores_e_atendimentos_com_os_modulos_reais(): void
    {
        $this->fakeEngine();
        ['client' => $c, 'user' => $user, 'tenant' => $tenant] = $this->createTenantWithOwner();
        $matter = $this->newMatter($tenant->id, $user->id, ['title' => 'Ação de cobrança']);
        Consultation::admin()->create(['tenantId' => $tenant->id, 'subject' => 'Primeira conversa', 'responsibleId' => $user->id, 'createdById' => $user->id]);
        $this->assertSame(1, $c->get('/reports/consultations/count'.self::filters([]))->json('count'));

        $c->get('/reports/matters/print'.self::filters([]))->assertOk();
        $c->get('/reports/matters/print'.self::filters(['model' => 'DETAIL', 'matterId' => $matter->id]))->assertOk();
        $c->get('/reports/parties/print'.self::filters(['matterId' => $matter->id]))->assertOk();
        Http::assertSent(static fn ($request) => $request['title'] === 'Partes do processo');
        $c->get('/reports/values/print'.self::filters(['matterId' => $matter->id]))->assertOk();
        Http::assertSent(static fn ($request) => $request['title'] === 'Valores do processo');
        $c->get('/reports/consultations/print'.self::filters([]))->assertOk();
        Http::assertSent(static fn ($request) => $request['title'] === 'Atendimentos' && $request['blocks'][0]['items'][0] === ['Atendimento', 'Primeira conversa']);

        $export = $c->get('/reports/consultations/export'.self::filters([]));
        $export->assertOk();
        $this->assertStringContainsString('spreadsheetml', $export->headers->get('Content-Type'));
    }

    public function test_impede_relatorios_financeiros_sem_permissao(): void
    {
        ['tenant' => $tenant] = $this->createTenantWithOwner();
        ['client' => $member] = $this->addMember($tenant->id, 'COLLABORATOR');
        foreach (['charges', 'statement', 'cash-flow'] as $type) {
            $member->get("/reports/$type/count".self::filters([]))->assertStatus(403);
            $member->get("/reports/$type/print".self::filters([]))->assertStatus(403);
        }
    }

    /** Com acesso financeiro, os três relatórios respondem: fluxo de caixa conta e imprime; cobranças e extrato pedem a conta e recusam a não credenciada. */
    public function test_relatorios_financeiros_com_permissao_respondem_sem_erro_interno(): void
    {
        ['client' => $c, 'tenant' => $tenant, 'user' => $user] = $this->createTenantWithOwner();
        Db::adminTx(fn () => app(TenantProvisioningService::class)->provision($tenant->id, $user->id));
        Http::fake(['*/v1/pdf/report' => Http::response('%PDF-1.4 relatório', 200, ['Content-Type' => 'application/pdf'])]);
        $c->get('/reports/cash-flow/count'.self::filters(['from' => '2026-01-01', 'to' => '2026-12-31']))->assertOk()->assertJsonPath('unit', 'meses');
        $c->get('/reports/cash-flow/print'.self::filters([]))->assertOk();
        $account = $c->get('/financial/accounts')->json('0.id');
        foreach (['charges' => 'ACCOUNT_NOT_CREDENTIALED', 'statement' => 'ACCOUNT_NOT_EFI'] as $type => $code) {
            $c->get("/reports/$type/count".self::filters([]))->assertStatus(422)->assertJsonPath('error.details.fieldErrors.0.path', 'accountId');
            $c->get("/reports/$type/count".self::filters(['accountId' => $account]))->assertStatus(422)->assertJsonPath('error.code', $code);
            $c->get("/reports/$type/print".self::filters(['accountId' => $account]))->assertStatus(422)->assertJsonPath('error.code', $code);
        }
    }

    public function test_tipo_invalido_e_filtros_invalidos(): void
    {
        ['client' => $c] = $this->createTenantWithOwner();
        $c->get('/reports/outro/count')->assertStatus(422);
        foreach (['null', '[]', '{', '{"from":"2026-12-01","to":"2026-11-01"}', '{"lastMovement":{"from":"2026-12-01","to":"2026-11-01"}}'] as $value) {
            try {
                ReportsService::parseReportFilters($value);
                $this->fail("Deveria recusar $value");
            } catch (AppError $error) {
                $this->assertSame(422, $error->status);
            }
        }
        $this->assertSame([], ReportsService::parseReportFilters(null));
        $this->assertSame(['status' => 'DONE'], ReportsService::parseReportFilters('{"status":"DONE"}'));
        $c->get('/reports/activities/count?filters=%5B%5D')->assertStatus(422)->assertJsonPath('error.details.fieldErrors.0.path', 'filters');
    }

    public function test_imprime_fichas_de_atividades_e_contatos_em_pdf(): void
    {
        $this->fakeEngine();
        ['client' => $c] = $this->createTenantWithOwner();
        $c->post('/contacts', ['name' => 'Maria Silva', 'kind' => 'PERSON', 'documents' => new \stdClass])->assertStatus(201);
        $pdf = $c->get('/reports/contacts/print'.self::filters([]));
        $pdf->assertOk();
        $this->assertStringContainsString('pdf', $pdf->headers->get('Content-Type'));
        Http::assertSent(static fn ($request) => $request['title'] === 'Contatos' && $request['blocks'][0]['items'][0] === ['Nome', 'Maria Silva']);
        $c->get('/reports/activities/print'.self::filters(['from' => '2026-11-01', 'to' => '2026-11-30']))->assertOk();
        Http::assertSent(static fn ($request) => $request['title'] === 'Atividades' && $request['subtitle'] === 'Período: 01/11/2026 a 30/11/2026');
    }

    /** Sem `Http::fake`: o PDF vem do serviço Node (services/engine). */
    public function test_gera_pdf_de_verdade_no_servico_de_relatorios(): void
    {
        ['client' => $c, 'user' => $user, 'tenant' => $tenant] = $this->createTenantWithOwner();
        $c->post('/contacts', ['name' => 'Maria Silva', 'kind' => 'PERSON', 'documents' => new \stdClass])->assertStatus(201);
        $matter = $this->newMatter($tenant->id, $user->id);
        foreach (['/reports/contacts/print'.self::filters([]), '/reports/matters/print'.self::filters([]), '/reports/parties/print'.self::filters(['matterId' => $matter->id])] as $path) {
            $pdf = $c->get($path);
            $pdf->assertOk();
            $this->assertStringStartsWith('%PDF-', $pdf->getContent(), $path);
        }
    }

    public function test_sem_registros_explica_o_relatorio_vazio(): void
    {
        $this->fakeEngine();
        ['client' => $c] = $this->createTenantWithOwner();
        $c->get('/reports/contacts/print'.self::filters([]))->assertOk();
        Http::assertSent(static fn ($request) => $request['blocks'] === [['kind' => 'text', 'muted' => true, 'text' => 'Nenhum registro encontrado para os filtros selecionados.']]);
    }

    public function test_converte_xlsx_em_fichas_preservando_moeda_data_e_nomes(): void
    {
        $name = str_repeat('Pessoa com nome completo ', 15);
        $file = Reports::buildXlsx('Dados', [['header' => 'Nome', 'key' => 'name'], ['header' => 'Data', 'key' => 'date', 'type' => 'date'], ['header' => 'Valor', 'key' => 'value', 'type' => 'money']], [['name' => $name, 'date' => '2026-11-03', 'value' => '1234.50']]);
        $records = ReportData::spreadsheetRecords($file);
        $this->assertCount(1, $records);
        $this->assertSame(['Nome', $name], $records[0]['items'][0]);
        $this->assertSame(['Data', '03/11/2026'], $records[0]['items'][1]);
        $this->assertMatchesRegularExpression('/1\.234,50/', $records[0]['items'][2][1]);
    }

    public function test_preserva_csv_com_aspas_ponto_e_virgula_e_quebras_de_linha(): void
    {
        $this->assertSame([
            ['kind' => 'record', 'items' => [['Nome', 'Maria; Silva'], ['Descrição', "Linha 1\nLinha \"2\""]]],
        ], ReportData::spreadsheetRecords("\u{FEFF}Nome;Descrição\r\n\"Maria; Silva\";\"Linha 1\nLinha \"\"2\"\"\"", true));
    }

    public function test_converte_blocos_antigos_em_fichas_preservando_o_conteudo(): void
    {
        $this->assertSame([
            ['kind' => 'record', 'items' => [['Processo', 'Ficha 1891']]],
            ['kind' => 'record', 'items' => [['Nome', 'Maria'], ['Situação', 'Ativa']]],
        ], Reports::recordBlocks([
            ['kind' => 'fields', 'items' => [['Processo', 'Ficha 1891']]],
            ['kind' => 'table', 'columns' => [['header' => 'Nome', 'width' => 1], ['header' => 'Situação', 'width' => 1]], 'rows' => [['Maria', 'Ativa']]],
        ]));
    }
}
