<?php

namespace Tests\Feature;

use App\Core\Context\Ctx;
use App\Core\Shared\Validators;
use App\Models\Activity;
use App\Models\Alert;
use App\Models\AuditLog;
use App\Models\Contact;
use App\Models\Matter;
use App\Models\Movement;
use App\Models\OutboundMessage;
use App\Models\Publication;
use App\Models\PublicationSearch;
use App\Models\StakeholderRole;
use App\Models\Tenant;
use App\Models\Workflow;
use App\Models\WorkflowStep;
use App\Modules\Activities\ActivityJobsService;
use App\Modules\Publications\EnginePublicationProvider;
use App\Modules\Publications\ManualPublicationProvider;
use App\Modules\Publications\PublicationCsv;
use App\Modules\Publications\PublicationLink;
use App\Modules\Publications\PublicationProvider;
use App\Modules\Publications\PublicationRules;
use App\Modules\Publications\PublicationsService;
use App\Modules\Publications\Schemas;
use Illuminate\Support\Carbon;
use Illuminate\Support\Facades\Http;
use Tests\TestCase;

/** Porte de apps/api/test/publications.api.test.ts e dos casos de publicações em review e office-authorization. */
class PublicationsTest extends TestCase
{
    private static function cnj(?int $seed = null): string
    {
        $n7 = substr((string) (1000000 + ($seed ?? random_int(0, 899999))), -7);

        return $n7.Validators::cnjCheckDigits($n7, '2025', '8', '26', '0100').'2025'.'8'.'26'.'0100';
    }

    private function makeMatter(string $tenantId, string $userId, ?string $cnjNumber = null, array $extra = []): Matter
    {
        return Matter::admin()->create($extra + ['tenantId' => $tenantId, 'type' => 'LAWSUIT', 'title' => 'Processo '.self::uid(), 'responsibleId' => $userId, 'createdById' => $userId, 'cnjNumber' => $cnjNumber]);
    }

    private static function searchBody(string $userId): array
    {
        return ['personKind' => 'PF', 'name' => 'Ana Ribeiro Prado', 'homonymRisk' => false, 'oabNumber' => '123456', 'oabUf' => 'SP', 'scope' => 'ALL', 'recipientIds' => [$userId]];
    }

    /** O escritório de teste nasce sem plano: o limite de nomes vem do ajuste do Super Admin, como o plano padrão da suíte original. */
    private function allowNames(string $tenantId, int $names = 10): void
    {
        Tenant::admin()->where('id', $tenantId)->update(['customLimits' => json_encode(['publicationNames' => ['value' => $names]])]);
    }

    private function item(string $content, ?string $cnj = null, string $date = '2026-10-22'): array
    {
        return ['publishedAt' => $date, 'journal' => 'DJE', 'content' => $content, 'cnjNumber' => $cnj];
    }

    public function test_cadastra_pesquisa_valida_campos_e_lista_com_limite_do_plano(): void
    {
        ['client' => $c, 'user' => $user, 'tenant' => $tenant] = $this->createTenantWithOwner();
        $this->allowNames($tenant->id);
        $bad = $c->post('/publication-searches', ['oabNumber' => ''] + self::searchBody($user->id));
        $bad->assertStatus(422);
        $this->assertContains('oabNumber', array_column($bad->json('error.details.fieldErrors'), 'path'));
        $r = $c->post('/publication-searches', self::searchBody($user->id));
        $r->assertStatus(201);
        $this->assertGreaterThan(47, Carbon::now()->diffInHours(Carbon::parse($r->json('activeFrom')), true));
        $this->assertSame('DIARIO', $r->json('kind'));
        $this->assertSame([], $r->json('states'));
        $this->assertSame([$user->id], $r->json('recipientIds'));
        $this->assertNull($r->json('cpf'));
        $list = $c->get('/publication-searches');
        $this->assertCount(1, $list->json('items'));
        $this->assertSame(10, $list->json('limit'));
        $this->assertSame(1, $list->json('used'));
        $this->assertSame(['name' => 'DJEN', 'automatic' => true], $list->json('provider'));
        // O filtro antigo por modalidade não existe mais: a lista traz todas as pesquisas (todas DIARIO).
        $this->assertCount(1, $c->get('/publication-searches?kind=INTIMACAO')->json('items'));

        $id = $r->json('id');
        $upd = $c->put("/publication-searches/$id", ['scope' => 'ONE_STATE', 'states' => ['SP']] + self::searchBody($user->id));
        $upd->assertOk();
        $this->assertSame(['SP'], $upd->json('states'));
        // Os termos não mudaram: a carência de 48h não recomeça.
        $this->assertSame($r->json('activeFrom'), $upd->json('activeFrom'));
        PublicationSearch::admin()->where('id', $id)->update(['activeFrom' => Carbon::now()->subDay()]);
        $renamed = $c->put("/publication-searches/$id", ['name' => 'Ana Ribeiro Prado Lima'] + self::searchBody($user->id));
        $this->assertGreaterThan(47, Carbon::now()->diffInHours(Carbon::parse($renamed->json('activeFrom')), true));
        $this->assertSame([], $renamed->json('states'));

        $c->put("/publication-searches/$id", ['scope' => 'MANY_STATES', 'states' => ['SP']] + self::searchBody($user->id))->assertStatus(422)->assertJsonPath('error.details.fieldErrors.0.message', 'Selecione ao menos dois estados');
        // Intimações eletrônicas individuais foram descontinuadas: a modalidade é recusada, e tribunais avulsos não são gravados.
        $c->post('/publication-searches', ['kind' => 'INTIMACAO', 'courtCodes' => ['TJSP']] + self::searchBody($user->id))->assertStatus(422)->assertJsonPath('error.details.fieldErrors.0.path', 'kind');
        $semTribunais = $c->post('/publication-searches', ['courtCodes' => ['TJSP']] + self::searchBody($user->id))->assertStatus(201);
        $this->assertArrayNotHasKey('courtCodes', $semTribunais->json());
        $this->assertSame('DIARIO', $semTribunais->json('kind'));
        $c->del('/publication-searches/'.$semTribunais->json('id'))->assertStatus(204);
        $c->post('/publication-searches', ['recipientIds' => ['inexistente']] + self::searchBody($user->id))->assertStatus(422)->assertJsonPath('error.details.fieldErrors.0.message', 'Usuário não encontrado no escritório.');
        $c->post('/publication-searches', ['cpf' => '111.111.111-11'] + self::searchBody($user->id))->assertStatus(422)->assertJsonPath('error.details.fieldErrors.0.message', 'CPF inválido.');
        $this->assertSame(3, AuditLog::admin()->where('tenantId', $tenant->id)->where('entity', 'PublicationSearch')->where('entityId', $id)->count());
        $c->del("/publication-searches/$id")->assertStatus(204);
        $c->del("/publication-searches/$id")->assertStatus(404);
        $c->put("/publication-searches/$id", self::searchBody($user->id))->assertStatus(404);
    }

    /** OAB das boas-vindas: nome acompanhado sem a carência de 48h, com a captura começando 15 dias atrás. */
    public function test_oab_das_boas_vindas_acompanha_sem_carencia_e_recaptura_os_ultimos_15_dias(): void
    {
        ['client' => $c, 'user' => $user, 'tenant' => $tenant] = $this->createTenantWithOwner();
        $this->allowNames($tenant->id);
        $follow = fn (string $oab) => Ctx::runAsTenant($tenant->id, fn () => app(PublicationsService::class)->followWelcomeOab($oab, 'SP'), ['userId' => $user->id]);
        $this->assertNotNull($follow('12.345'));
        $search = PublicationSearch::admin()->where('tenantId', $tenant->id)->sole();
        $this->assertSame(['12345', 'SP', 'ALL', [$user->id], true], [$search->oabNumber, $search->oabUf, $search->scope, $search->recipientIds, (bool) $search->isActive]);
        $days = Carbon::parse($search->activeFrom)->diffInHours(Carbon::now(), false) / 24;
        $this->assertEqualsWithDelta(PublicationsService::WELCOME_BACKFILL_DAYS, $days, 0.1);
        $this->assertSame(15, PublicationsService::WELCOME_BACKFILL_DAYS);
        // Repetir a mesma OAB não cria outro nome nem mexe no início da captura.
        $this->assertNull($follow('12345'));
        $this->assertSame(1, PublicationSearch::admin()->where('tenantId', $tenant->id)->count());
        $this->assertEquals($search->activeFrom, PublicationSearch::admin()->find($search->id)->activeFrom);
        // A lista não mostra "Ativa a partir de": a captura já começou.
        $this->assertLessThan(0, Carbon::now()->diffInSeconds(Carbon::parse($c->get('/publication-searches')->json('items.0.activeFrom')), false));

        // Alterar os termos à mão volta a aplicar a carência de 48h.
        $renamed = $c->put("/publication-searches/{$search->id}", ['name' => 'Ana Ribeiro Prado Lima', 'oabNumber' => '12345'] + self::searchBody($user->id));
        $renamed->assertOk();
        $this->assertGreaterThan(47, Carbon::now()->diffInHours(Carbon::parse($renamed->json('activeFrom')), false));
    }

    public function test_plano_sem_nomes_de_publicacao_responde_402(): void
    {
        ['client' => $c, 'user' => $user, 'tenant' => $tenant] = $this->createTenantWithOwner();
        $c->post('/publication-searches', self::searchBody($user->id))->assertStatus(402)->assertJsonPath('error.code', 'PLAN_LIMIT_REACHED');
        // Pesquisa inativa não ocupa vaga; ativar depois volta a conferir o limite.
        $inactive = $c->post('/publication-searches', ['isActive' => false] + self::searchBody($user->id));
        $inactive->assertStatus(201);
        $c->put('/publication-searches/'.$inactive->json('id'), ['isActive' => true] + self::searchBody($user->id))->assertStatus(402);
        $this->allowNames($tenant->id, 1);
        $c->put('/publication-searches/'.$inactive->json('id'), ['isActive' => true] + self::searchBody($user->id))->assertOk();
        $c->post('/publication-searches', self::searchBody($user->id))->assertStatus(402);
    }

    public function test_importa_csv_vincula_o_processo_pelo_cnj_atribui_criando_prazo_e_gera_alertas(): void
    {
        ['client' => $c, 'user' => $user, 'tenant' => $tenant] = $this->createTenantWithOwner();
        $number = self::cnj();
        $matter = $this->makeMatter($tenant->id, $user->id, $number);
        $csv = "data;diario;conteudo;cnj\n20/10/2026;DJE-SP;\"Intimação: fica a parte autora intimada para, no prazo de 15 (quinze) dias, apresentar réplica à contestação.\";$number\n2026-10-21;DJE-SP;Publicação sem número de processo relacionada ao escritório.;\n";
        $imp = $c->post('/publications/import', ['csv' => $csv]);
        $imp->assertStatus(201);
        $this->assertSame(2, $imp->json('imported'));
        $this->assertSame(0, $imp->json('rejected'));
        $this->assertSame([], $imp->json('rejectedItems'));
        $this->assertGreaterThan(0, Alert::admin()->where('tenantId', $tenant->id)->where('userId', $user->id)->where('category', 'PUBLICATION')->count());

        $list = $c->get('/publications?status=RECEIVED');
        $list->assertOk();
        $this->assertSame(2, $list->json('total'));
        $withCnj = collect($list->json('items'))->firstWhere('cnjNumber', $number);
        $this->assertSame($matter->id, $withCnj['matter']['id']);
        $this->assertSame($matter->id, $withCnj['matterId']);
        $this->assertSame($matter->title, $withCnj['matter']['label']);
        $this->assertSame(Validators::formatCnj($number), $withCnj['matter']['sublabel']);
        $this->assertMatchesRegularExpression('/^\d{4}$/', $withCnj['matter']['recordNumber']);
        $this->assertSame(Validators::formatCnj($number), $withCnj['cnjFormatted']);
        $this->assertNull($withCnj['matterSuggestion']);
        $this->assertSame(0, $withCnj['activitiesCount']);
        $this->assertSame('IMPORT', $withCnj['source']);
        // Datas puras entram às 12h de Brasília.
        $this->assertSame('2026-10-20T15:00:00.000Z', $withCnj['publishedAt']);
        $this->assertCount(1, $c->get('/publications?q='.rawurlencode('RéPLICA à'))->json('items'));
        $this->assertCount(1, $c->get('/publications?q='.substr($number, 0, 9))->json('items'));
        $this->assertCount(2, $c->get('/publications?q=dje-sp&period=all')->json('items'));

        $sug = $c->get("/publications/{$withCnj['id']}/suggestions");
        $sug->assertOk();
        $deadline = collect($sug->json('suggestions'))->firstWhere('type', 'DEADLINE');
        $this->assertSame('Prazo para réplica', $deadline['title']);
        $this->assertStringStartsWith('2026-11-', $deadline['dueDate']);

        $asg = $c->post("/publications/{$withCnj['id']}/assign", ['matterId' => $matter->id, 'createActivities' => [['type' => 'DEADLINE', 'title' => $deadline['title'], 'dueDate' => $deadline['dueDate'], 'responsibleId' => $user->id]]]);
        $asg->assertStatus(200);
        $this->assertSame('ASSIGNED', $asg->json('status'));
        $this->assertCount(1, $asg->json('createdActivities'));
        $this->assertSame($deadline['dueDate'].'T00:00:00.000Z', $asg->json('createdActivities.0.dueDate'));
        $this->assertSame(1, $asg->json('activitiesCount'));
        $this->assertSame($user->name, $asg->json('treatedByName'));
        $act = Activity::admin()->where('sourcePublicationId', $withCnj['id'])->first();
        $this->assertSame('DEADLINE', $act->type);
        $this->assertSame($matter->id, $act->matterId);
        $this->assertSame('Criada a partir da publicação de 20/10/2026 (DJE-SP).', $act->description);
        $movements = Movement::admin()->where('matterId', $matter->id)->where('source', 'PUBLICATION')->get();
        $this->assertCount(1, $movements);
        $this->assertStringStartsWith('<p><strong>Publicação — DJE-SP</strong></p><p>Intimação: fica a parte autora', $movements[0]->contentHtml);
        $this->assertSame('2026-10-20T15:00:00.000Z', Matter::admin()->find($matter->id)->lastMovementAt->format('Y-m-d\TH:i:s.v\Z'));
        $c->post("/publications/{$withCnj['id']}/assign", ['matterId' => $matter->id])->assertStatus(409)->assertJsonPath('error.code', 'PUBLICATION_ALREADY_ASSIGNED');
        $this->assertSame(1, AuditLog::admin()->where('entityId', $withCnj['id'])->where('action', 'publication.assign')->count());

        $counts = $c->get('/publications/counts')->json();
        $this->assertSame(['RECEIVED' => 1, 'ASSIGNED' => 1, 'REJECTED' => 0, 'searches' => 0], $counts);
    }

    public function test_concluir_registra_no_processo_vinculado_e_excluir_impede_a_volta_pela_captura(): void
    {
        ['client' => $c, 'user' => $user, 'tenant' => $tenant] = $this->createTenantWithOwner();
        $number = self::cnj();
        // A publicação chega antes do processo; o vínculo acontece quando o processo é cadastrado.
        $c->post('/publications/import', ['items' => [
            $this->item('Intimação para ciência da sentença.', $number, '2026-10-22'),
            $this->item('Publicação sem processo.', null, '2026-10-23'),
            $this->item('Homônimo: não é deste escritório.', null, '2026-10-24'),
        ]])->assertStatus(201);
        $this->assertNull(collect($c->get('/publications')->json('items'))->firstWhere('cnjNumber', $number)['matter']);
        // Cadastro pela API: é o salvamento do processo que vincula as publicações anteriores (o GET não escreve).
        $contact = $c->post('/contacts', ['name' => 'Cliente '.self::uid()])->json('id');
        $role = StakeholderRole::admin()->create(['tenantId' => $tenant->id, 'name' => 'Reclamante']);
        $created = $c->post('/matters', ['type' => 'LAWSUIT', 'title' => 'Processo '.self::uid(), 'cnjNumber' => $number, 'responsibleId' => $user->id, 'parties' => [['contactId' => $contact, 'roleId' => $role->id, 'isClient' => true]]]);
        $created->assertStatus(201);
        $matterId = $created->json('id');
        $items = collect($c->get('/publications')->json('items'));
        $linked = $items->firstWhere('cnjNumber', $number);
        $this->assertSame($matterId, $linked['matter']['id']);

        $done = $c->post("/publications/{$linked['id']}/complete");
        $done->assertStatus(200);
        $this->assertSame('ASSIGNED', $done->json('status'));
        $this->assertSame($matterId, $done->json('matterId'));
        $this->assertSame([], $done->json('createdActivities'));
        $this->assertSame(1, Movement::admin()->where('matterId', $matterId)->where('source', 'PUBLICATION')->count());
        $c->post("/publications/{$linked['id']}/complete")->assertStatus(409);

        $loose = $items->firstWhere('content', 'Publicação sem processo.');
        $completed = $c->post("/publications/{$loose['id']}/complete");
        $this->assertSame('ASSIGNED', $completed->json('status'));
        $this->assertNull($completed->json('matterId'));
        $this->assertSame(1, AuditLog::admin()->where('entityId', $loose['id'])->where('action', 'publication.complete')->count());

        $wrong = $items->first(static fn (array $p) => str_starts_with($p['content'], 'Homônimo'));
        $c->post("/publications/{$wrong['id']}/exclude")->assertStatus(200)->assertExactJson(['id' => $wrong['id'], 'excluded' => true]);
        $row = Publication::admin()->findOrFail($wrong['id']);
        $this->assertSame(['EXCLUDED', '', null, null, null], [$row->status, $row->content, $row->journal, $row->cnjNumber, $row->matterId]);
        $c->get("/publications/{$wrong['id']}")->assertStatus(404);
        $c->get("/publications/{$wrong['id']}/suggestions")->assertStatus(404);
        $c->post("/publications/{$wrong['id']}/discard")->assertStatus(404);
        $c->post("/publications/{$wrong['id']}/exclude")->assertStatus(404);
        foreach (['RECEIVED', 'ASSIGNED', 'REJECTED'] as $status) {
            $this->assertNotContains($wrong['id'], array_column($c->get("/publications?status=$status")->json('items'), 'id'));
        }
        $counts = $c->get('/publications/counts')->json();
        $this->assertSame([0, 2, 0], [$counts['RECEIVED'], $counts['ASSIGNED'], $counts['REJECTED']]);
        // A captura grava pelo mesmo id: o registro mínimo impede a volta da comunicação excluída.
        $again = Publication::insertRows([['id' => $wrong['id'], 'tenantId' => $tenant->id, 'source' => 'DJEN', 'publishedAt' => Carbon::now(), 'content' => 'de novo']], 'admin', true);
        $this->assertSame(0, $again);
        $c->post("/publications/{$linked['id']}/exclude")->assertStatus(409);
        // Publicação excluída só responde à restauração com a regra de "não descartada".
        $c->post("/publications/{$wrong['id']}/restore")->assertStatus(422)->assertJsonPath('error.code', 'PUBLICATION_NOT_REJECTED');
    }

    public function test_descarta_e_restaura_validacoes_de_atribuicao_outro_escritorio_e_colaborador(): void
    {
        $a = $this->createTenantWithOwner();
        $b = $this->createTenantWithOwner();
        $a['client']->post('/publications/import', ['items' => [$this->item('Despacho: manifeste-se a parte em 5 dias sobre os documentos.')]])->assertStatus(201);
        $pub = $a['client']->get('/publications')->json('items.0');
        $a['client']->post("/publications/{$pub['id']}/assign", ['matterId' => ''])->assertStatus(422)->assertJsonPath('error.details.fieldErrors.0.message', 'Selecione o processo');
        $a['client']->post("/publications/{$pub['id']}/assign", [])->assertStatus(422)->assertJsonPath('error.details.fieldErrors.0.message', 'Selecione o processo');
        $own = $this->makeMatter($a['tenant']->id, $a['user']->id);
        $a['client']->post("/publications/{$pub['id']}/assign", ['matterId' => $own->id, 'createActivities' => [['type' => 'DEADLINE', 'title' => 'Prazo', 'responsibleId' => $a['user']->id]]])->assertStatus(422)->assertJsonPath('error.details.fieldErrors.0', ['path' => 'createActivities.0.dueDate', 'message' => 'Informe a data do prazo']);
        $a['client']->post("/publications/{$pub['id']}/assign", ['matterId' => $own->id, 'createActivities' => [['type' => 'HEARING', 'title' => 'Audiência', 'responsibleId' => $a['user']->id]]])->assertStatus(422)->assertJsonPath('error.details.fieldErrors.0.message', 'Informe data e hora');
        $a['client']->post("/publications/{$pub['id']}/assign", ['matterId' => $own->id, 'createActivities' => [['type' => 'TASK', 'title' => 'Tarefa', 'responsibleId' => $b['user']->id]]])->assertStatus(422)->assertJsonPath('error.details.fieldErrors.0.path', 'createActivities');
        $a['client']->post("/publications/{$pub['id']}/assign", ['matterId' => $own->id, 'workflowId' => 'inexistente'])->assertStatus(422)->assertJsonPath('error.details.fieldErrors.0.path', 'workflowId');

        $d = $a['client']->post("/publications/{$pub['id']}/discard");
        $d->assertStatus(200);
        $this->assertSame('REJECTED', $d->json('status'));
        $this->assertSame($a['user']->id, $d->json('treatedById'));
        $this->assertCount(1, $a['client']->get('/publications?status=REJECTED')->json('items'));
        $r = $a['client']->post("/publications/{$pub['id']}/restore");
        $this->assertSame('RECEIVED', $r->json('status'));
        $this->assertNull($r->json('treatedById'));
        $this->assertNull($r->json('treatedAt'));
        $a['client']->post("/publications/{$pub['id']}/restore")->assertStatus(422)->assertJsonPath('error.code', 'PUBLICATION_NOT_REJECTED');

        $b['client']->get("/publications/{$pub['id']}")->assertStatus(404);
        $b['client']->post("/publications/{$pub['id']}/discard")->assertStatus(404);
        $b['client']->post("/publications/{$pub['id']}/restore")->assertStatus(404);
        $matterB = $this->makeMatter($b['tenant']->id, $b['user']->id);
        $a['client']->post("/publications/{$pub['id']}/assign", ['matterId' => $matterB->id])->assertStatus(422)->assertJsonPath('error.details.fieldErrors.0.path', 'matterId');

        $col = $this->addMember($a['tenant']->id, 'COLLABORATOR');
        $col['client']->get('/publications')->assertStatus(403);
        $col['client']->get('/publications/counts')->assertStatus(403);
        $col['client']->post('/publications/import', ['items' => [$this->item('Publicação de teste do colaborador.')]])->assertStatus(403);
        $col['client']->post('/publication-searches', self::searchBody($col['user']->id))->assertStatus(403);
        $col['client']->get('/publication-searches')->assertStatus(403);
    }

    public function test_importacao_invalida_responde_422_com_erros_por_linha(): void
    {
        ['client' => $c, 'tenant' => $tenant] = $this->createTenantWithOwner();
        $r = $c->post('/publications/import', ['csv' => "data;diario;conteudo;cnj\nxx;DJE;curto;123\n"]);
        $r->assertStatus(422)->assertJsonPath('error.code', 'IMPORT_INVALID');
        $this->assertSame(2, $r->json('error.details.errors.0.line'));
        $this->assertSame('Data inválida (use AAAA-MM-DD ou DD/MM/AAAA); Conteúdo muito curto; Número do processo: Número CNJ inválido', $r->json('error.details.errors.0.message'));
        $c->post('/publications/import', [])->assertStatus(422)->assertJsonPath('error.details.fieldErrors.0', ['path' => 'csv', 'message' => 'Informe o arquivo ou as publicações']);
        $c->post('/publications/import', ['csv' => "data;diario;conteudo;cnj\n"])->assertStatus(422)->assertJsonPath('error.details.fieldErrors.0.message', 'Nenhuma publicação encontrada no arquivo.');
        $c->post('/publications/import', ['csv' => "20/10/2026;DJE;Publicação válida para importar.;\n", 'searchId' => 'inexistente'])->assertStatus(422)->assertJsonPath('error.details.fieldErrors.0.path', 'searchId');

        // Linhas válidas entram; as recusadas voltam para correção, com o número da linha do arquivo (o cabeçalho é a primeira).
        $mixed = $c->post('/publications/import', ['csv' => "data;diario;conteudo;cnj\n20/10/2026;DJE;Publicação válida para importar.;\n31/02/2026;DJE;Publicação com data que não existe.;\n"]);
        $mixed->assertStatus(201);
        $this->assertSame([1, 1], [$mixed->json('imported'), $mixed->json('rejected')]);
        $this->assertSame(3, $mixed->json('errors.0.line'));
        $this->assertSame('31/02/2026', $mixed->json('rejectedItems.0.publishedAt'));
        $this->assertSame(1, Publication::admin()->where('tenantId', $tenant->id)->count());
        $this->assertSame(1, AuditLog::admin()->where('tenantId', $tenant->id)->where('action', 'publication.import')->count());
    }

    public function test_alertas_da_importacao_vao_aos_destinatarios_da_pesquisa(): void
    {
        ['client' => $c, 'user' => $user, 'tenant' => $tenant] = $this->createTenantWithOwner();
        $this->allowNames($tenant->id);
        $lawyer = $this->addMember($tenant->id, 'AUTONOMOUS_LAWYER');
        $search = $c->post('/publication-searches', ['recipientIds' => [$lawyer['user']->id]] + self::searchBody($user->id))->json('id');
        $imp = $c->post('/publications/import', ['items' => [$this->item('Publicação vinculada à pesquisa cadastrada.')], 'searchId' => $search]);
        $imp->assertStatus(201);
        $alerts = static fn (string $userId) => Alert::admin()->where('tenantId', $tenant->id)->where('userId', $userId)->where('category', 'PUBLICATION');
        $this->assertSame(1, $alerts($lawyer['user']->id)->count());
        $this->assertSame('1 nova publicação recebida', $alerts($lawyer['user']->id)->value('title'));
        $this->assertSame(0, $alerts($user->id)->count());
        $this->assertSame($search, Publication::admin()->where('tenantId', $tenant->id)->value('searchId'));

        // Atribuição: avisa os destinatários da pesquisa e o responsável pelo processo, menos quem atribuiu.
        $matter = $this->makeMatter($tenant->id, $lawyer['user']->id, null, ['visibility' => 'PUBLIC']);
        $pub = Publication::admin()->where('tenantId', $tenant->id)->value('id');
        $c->post("/publications/$pub/assign", ['matterId' => $matter->id])->assertStatus(200);
        $this->assertSame(2, $alerts($lawyer['user']->id)->count());
        $this->assertSame(0, $alerts($user->id)->count());
        $this->assertSame(1, $alerts($lawyer['user']->id)->where('title', "Publicação atribuída ao processo {$matter->title}")->where('body', 'A publicação foi vinculada ao processo.')->count());
    }

    public function test_processo_oculto_nao_aparece_na_publicacao_nem_como_id(): void
    {
        $owner = $this->createTenantWithOwner();
        $lawyer = $this->addMember($owner['tenant']->id, 'AUTONOMOUS_LAWYER');
        $number = self::cnj();
        $matter = $this->makeMatter($owner['tenant']->id, $owner['user']->id, $number, ['visibility' => 'PRIVATE']);
        $assigned = Publication::admin()->create(['tenantId' => $owner['tenant']->id, 'source' => 'IMPORT', 'content' => 'Publicação de teste', 'publishedAt' => Carbon::now(), 'status' => 'ASSIGNED', 'matterId' => $matter->id]);
        $received = Publication::admin()->create(['tenantId' => $owner['tenant']->id, 'source' => 'IMPORT', 'content' => 'Publicação recebida', 'publishedAt' => Carbon::now(), 'status' => 'RECEIVED', 'cnjNumber' => $number]);
        $hidden = $lawyer['client']->get("/publications/{$assigned->id}");
        $hidden->assertOk();
        $this->assertNull($hidden->json('matter'));
        $this->assertNull($hidden->json('matterId'));
        $this->assertNull($lawyer['client']->get("/publications/{$received->id}")->json('matterSuggestion'));
        $lawyer['client']->post("/publications/{$received->id}/assign", ['matterId' => $matter->id])->assertStatus(422)->assertJsonPath('error.details.fieldErrors.0.path', 'matterId');
        $seen = $owner['client']->get("/publications/{$assigned->id}");
        $this->assertSame($matter->id, $seen->json('matterId'));
        $this->assertSame($matter->id, $owner['client']->get("/publications/{$received->id}")->json('matterSuggestion.id'));

        // Vínculo automático com processo que o usuário não vê: conclui sem registrar nele.
        Publication::admin()->where('id', $received->id)->update(['matterId' => $matter->id]);
        $done = $lawyer['client']->post("/publications/{$received->id}/complete");
        $done->assertStatus(200);
        $this->assertSame('ASSIGNED', $done->json('status'));
        $this->assertSame(0, Movement::admin()->where('matterId', $matter->id)->where('source', 'PUBLICATION')->count());
    }

    public function test_vinculo_automatico_so_com_um_processo_e_a_leitura_nao_escreve(): void
    {
        ['client' => $c, 'user' => $user, 'tenant' => $tenant] = $this->createTenantWithOwner();
        $one = self::cnj();
        $two = self::cnj();
        $pub = Publication::admin()->create(['tenantId' => $tenant->id, 'source' => 'IMPORT', 'content' => 'Intimação', 'publishedAt' => Carbon::now(), 'status' => 'RECEIVED', 'cnjNumber' => $one]);
        $duplicated = Publication::admin()->create(['tenantId' => $tenant->id, 'source' => 'IMPORT', 'content' => 'Intimação duplicada', 'publishedAt' => Carbon::now(), 'status' => 'REJECTED', 'cnjNumber' => $two]);
        $assigned = Publication::admin()->create(['tenantId' => $tenant->id, 'source' => 'IMPORT', 'content' => 'Já tratada', 'publishedAt' => Carbon::now(), 'status' => 'ASSIGNED', 'cnjNumber' => $one]);
        $matter = $this->makeMatter($tenant->id, $user->id, $one);
        $this->makeMatter($tenant->id, $user->id, $two);
        $this->makeMatter($tenant->id, $user->id, $two);
        $this->makeMatter($tenant->id, $user->id, $one, ['deletedAt' => Carbon::now()]);

        // A lista sugere o processo pelo número, mas não grava o vínculo.
        $listed = collect($c->get('/publications?status=RECEIVED')->json('items'))->firstWhere('id', $pub->id);
        $this->assertNull($listed['matter']);
        $this->assertSame($matter->id, $listed['matterSuggestion']['id']);
        $this->assertNull(Publication::admin()->find($pub->id)->matterId);

        // Outro escritório com o mesmo número não interfere.
        $other = $this->createTenantWithOwner();
        $this->makeMatter($other['tenant']->id, $other['user']->id, $one);
        $this->assertSame(0, PublicationLink::linkPublicationsToMatters($other['tenant']->id));
        // Qualquer situação menos "Não é do escritório" ganha o vínculo; número com dois processos fica sem.
        $this->assertSame(2, PublicationLink::linkPublicationsToMatters($tenant->id));
        $this->assertSame($matter->id, Publication::admin()->find($pub->id)->matterId);
        $this->assertNull(Publication::admin()->find($duplicated->id)->matterId);
        $this->assertSame($matter->id, Publication::admin()->find($assigned->id)->matterId);
        $this->assertSame(0, PublicationLink::linkPublicationsToMatters($tenant->id));
    }

    /** Caso AUTZ-08 de office-authorization: salvar processo com número faz o vínculo que não acontece na listagem. */
    public function test_salvar_processo_com_numero_vincula_as_publicacoes_ja_recebidas(): void
    {
        ['client' => $c, 'user' => $user, 'tenant' => $tenant] = $this->createTenantWithOwner();
        $contact = Contact::admin()->create(['tenantId' => $tenant->id, 'kind' => 'PERSON', 'name' => 'Cliente '.self::uid(), 'isClient' => true, 'createdById' => $user->id]);
        $role = StakeholderRole::admin()->create(['tenantId' => $tenant->id, 'name' => 'Autor '.self::uid()]);
        $body = ['type' => 'LAWSUIT', 'parties' => [['contactId' => $contact->id, 'roleId' => $role->id, 'isClient' => true, 'isMainClient' => true]], 'responsibleId' => $user->id];
        $publication = static fn (string $cnj) => Publication::admin()->create(['tenantId' => $tenant->id, 'source' => 'IMPORT', 'content' => 'Intimação recebida', 'publishedAt' => Carbon::now(), 'status' => 'RECEIVED', 'cnjNumber' => $cnj]);
        $linkedTo = static fn (Publication $p) => Publication::admin()->find($p->id)->matterId;

        // Criação com número.
        $createdNumber = self::cnj();
        $first = $publication($createdNumber);
        $created = $c->post('/matters', $body + ['title' => 'Criado com número', 'cnjNumber' => $createdNumber]);
        $created->assertStatus(201);
        $this->assertSame($created->json('id'), $linkedTo($first));

        // Edição que informa o número.
        $updatedNumber = self::cnj();
        $second = $publication($updatedNumber);
        $matter = $c->post('/matters', $body + ['title' => 'Sem número'])->assertStatus(201)->json();
        $this->assertNull($linkedTo($second));
        $c->put("/matters/{$matter['id']}", $body + ['title' => 'Sem número', 'cnjNumber' => $updatedNumber], ['If-Match' => '1'])->assertStatus(200);
        $this->assertSame($matter['id'], $linkedTo($second));

        // Edição que mantém o número não refaz o vínculo.
        $late = $publication($updatedNumber);
        $c->put("/matters/{$matter['id']}", $body + ['title' => 'Título novo', 'cnjNumber' => $updatedNumber], ['If-Match' => '2'])->assertStatus(200);
        $this->assertNull($linkedTo($late));
    }

    /** §10.7: audiência e evento criados ao tratar publicação recebem o dia de Brasília do início, como em POST /activities. */
    public function test_audiencia_e_evento_criados_pela_publicacao_tem_dia_e_entram_no_resumo(): void
    {
        ['client' => $c, 'user' => $user, 'tenant' => $tenant] = $this->createTenantWithOwner();
        $matter = $this->makeMatter($tenant->id, $user->id, null, ['visibility' => 'PUBLIC']);
        $pub = Publication::admin()->create(['tenantId' => $tenant->id, 'source' => 'IMPORT', 'content' => 'Designada audiência', 'publishedAt' => Carbon::parse('2026-11-20T15:00:00Z'), 'status' => 'RECEIVED']);

        $asg = $c->post("/publications/{$pub->id}/assign", ['matterId' => $matter->id, 'createActivities' => [
            // 14h de Brasília; e 23h30 de Brasília, que já é o dia seguinte em UTC.
            ['type' => 'HEARING', 'title' => 'Audiência de conciliação', 'startAt' => '2026-12-03T17:00:00.000Z', 'responsibleId' => $user->id],
            ['type' => 'EVENT', 'title' => 'Reunião de preparo', 'startAt' => '2026-12-04T02:30:00.000Z', 'responsibleId' => $user->id],
        ]]);
        $asg->assertStatus(200);
        $created = collect($asg->json('createdActivities'))->keyBy('type');
        $this->assertSame('2026-12-03', substr((string) $created['HEARING']['dueDate'], 0, 10));
        $this->assertSame('2026-12-03', substr((string) $created['EVENT']['dueDate'], 0, 10));
        $this->assertSame('2026-12-03', Activity::admin()->find($created['HEARING']['id'])->dueDate->format('Y-m-d'));

        app(ActivityJobsService::class)->dailyDigest(Carbon::parse('2026-12-03T09:00:00Z'), $tenant->id);
        $digest = OutboundMessage::admin()->where('to', $user->email)->where('template', 'alerts.dailyDigest')->first();
        $this->assertNotNull($digest, 'a audiência do dia entra no resumo diário');
        $this->assertStringContainsString('2 compromissos', (string) $digest->payload['html']);
    }

    /** Migration da §10.7: preenche o dia das audiências e eventos de publicação já gravados sem `dueDate`, e só deles. */
    public function test_migration_preenche_o_dia_das_audiencias_antigas_de_publicacao(): void
    {
        ['user' => $user, 'tenant' => $tenant] = $this->createTenantWithOwner();
        $matter = $this->makeMatter($tenant->id, $user->id);
        $pub = Publication::admin()->create(['tenantId' => $tenant->id, 'source' => 'IMPORT', 'content' => 'Antiga', 'publishedAt' => Carbon::now(), 'status' => 'ASSIGNED', 'matterId' => $matter->id]);
        $base = ['tenantId' => $tenant->id, 'title' => 'Audiência', 'status' => 'OPEN', 'responsibleId' => $user->id, 'createdById' => $user->id, 'matterId' => $matter->id];
        $old = Activity::admin()->create($base + ['type' => 'HEARING', 'startAt' => Carbon::parse('2026-12-04T02:30:00Z'), 'sourcePublicationId' => $pub->id]);
        $manual = Activity::admin()->create($base + ['type' => 'HEARING', 'startAt' => Carbon::parse('2026-12-04T02:30:00Z')]);
        $kept = Activity::admin()->create($base + ['type' => 'EVENT', 'startAt' => Carbon::parse('2026-12-04T02:30:00Z'), 'dueDate' => Carbon::parse('2026-12-10T00:00:00Z'), 'sourcePublicationId' => $pub->id]);

        (require database_path('migrations/2026_11_11_000000_backfill_publication_timed_due_date.php'))->up();

        $this->assertSame('2026-12-03', Activity::admin()->find($old->id)->dueDate->format('Y-m-d'), '23h30 de Brasília do dia 3');
        $this->assertNull(Activity::admin()->find($manual->id)->dueDate, 'atividade sem publicação não é tocada');
        $this->assertSame('2026-12-10', Activity::admin()->find($kept->id)->dueDate->format('Y-m-d'), 'dia já informado é mantido');
    }

    public function test_atribuicao_com_workflow_cria_as_atividades_das_etapas(): void
    {
        ['client' => $c, 'user' => $user, 'tenant' => $tenant] = $this->createTenantWithOwner();
        $lawyer = $this->addMember($tenant->id, 'AUTONOMOUS_LAWYER');
        $matter = $this->makeMatter($tenant->id, $lawyer['user']->id, null, ['visibility' => 'PUBLIC']);
        $workflow = Workflow::admin()->create(['tenantId' => $tenant->id, 'title' => 'Após publicação']);
        $step = static fn (int $position, array $data) => WorkflowStep::admin()->create($data + ['tenantId' => $tenant->id, 'workflowId' => $workflow->id, 'position' => $position, 'offsetSign' => 1, 'businessDays' => false, 'baseDate' => 'ACTIVITY_DATE', 'responsibleMode' => 'ACTIVITY_RESPONSIBLE']);
        $step(0, ['type' => 'TASK', 'title' => 'Avisar o cliente', 'offsetDays' => 2]);
        $step(1, ['type' => 'HEARING', 'title' => 'Audiência', 'offsetDays' => 10, 'responsibleMode' => 'CREATOR']);
        $step(2, ['type' => 'RECORD', 'title' => 'Registro ignorado', 'offsetDays' => 0]);
        // Sexta 23/10/2026 + 1 dia útil, a partir da publicação (sem atividade de base), em nome de um usuário específico.
        $step(3, ['type' => 'DEADLINE', 'title' => 'Conferir prazo', 'offsetDays' => 1, 'businessDays' => true, 'responsibleMode' => 'SPECIFIC_USER', 'responsibleUserId' => $lawyer['user']->id]);
        $pub = Publication::admin()->create(['tenantId' => $tenant->id, 'source' => 'IMPORT', 'content' => 'Publicação com <b>workflow</b>', 'publishedAt' => Carbon::parse('2026-10-23T15:00:00Z'), 'status' => 'RECEIVED']);

        $asg = $c->post("/publications/{$pub->id}/assign", ['matterId' => $matter->id, 'workflowId' => $workflow->id]);
        $asg->assertStatus(200);
        $created = collect($asg->json('createdActivities'))->keyBy('title');
        $this->assertCount(3, $created);
        // Sem atividade informada, a base é a data da publicação e o responsável é o do processo.
        $this->assertSame('2026-10-25T00:00:00.000Z', $created['Avisar o cliente']['dueDate']);
        $this->assertSame($lawyer['user']->id, $created['Avisar o cliente']['responsibleId']);
        // Audiência e evento entram às 9h de Brasília, com uma hora de duração.
        $this->assertSame('2026-11-02T12:00:00.000Z', $created['Audiência']['startAt']);
        // Com o dia de Brasília do início (§10.7; antes ficava nulo, como no original).
        $this->assertSame('2026-11-02T00:00:00.000Z', $created['Audiência']['dueDate']);
        $this->assertSame($user->id, $created['Audiência']['responsibleId']);
        $this->assertSame('2026-11-02T13:00:00.000Z', Activity::admin()->find($created['Audiência']['id'])->endAt->format('Y-m-d\TH:i:s.v\Z'));
        $this->assertSame('2026-10-26T00:00:00.000Z', $created['Conferir prazo']['dueDate']);
        $task = Activity::admin()->find($created['Avisar o cliente']['id']);
        $this->assertNotNull($task->titleItemId);
        $this->assertNotNull($task->taskListId);
        $this->assertSame($pub->id, $task->sourcePublicationId);
        $this->assertSame('Criada a partir da publicação de 23/10/2026.', $task->description);
        $this->assertSame(3, $asg->json('activitiesCount'));
        $this->assertSame('<p><strong>Publicação</strong></p><p>Publicação com workflow</p>', Movement::admin()->where('matterId', $matter->id)->value('contentHtml'));

        // Com atividade informada, a base das etapas passa a ser a data dela.
        $second = Publication::admin()->create(['tenantId' => $tenant->id, 'source' => 'IMPORT', 'content' => 'Segunda publicação', 'publishedAt' => Carbon::parse('2026-10-23T15:00:00Z'), 'status' => 'RECEIVED']);
        $withBase = $c->post("/publications/{$second->id}/assign", ['matterId' => $matter->id, 'workflowId' => $workflow->id, 'createActivities' => [['type' => 'DEADLINE', 'title' => 'Prazo informado', 'dueDate' => '2026-12-01', 'responsibleId' => $user->id]]]);
        $withBase->assertStatus(200);
        $byTitle = collect($withBase->json('createdActivities'))->keyBy('title');
        $this->assertCount(4, $byTitle);
        $this->assertSame('2026-12-03T00:00:00.000Z', $byTitle['Avisar o cliente']['dueDate']);
        $this->assertSame($user->id, $byTitle['Avisar o cliente']['responsibleId']);
    }

    public function test_regras_de_sugestao_a_partir_do_texto(): void
    {
        $published = Carbon::parse('2026-10-20T15:00:00Z');
        $today = Carbon::parse('2026-10-21T12:00:00Z');
        $suggest = static fn (string $text, array $holidays = []) => PublicationRules::suggestFromText($text, $published, $holidays, $today);

        // Disponibilizada na terça 20/10/2026: publicada na quarta 21/10 e contada a partir da quinta 22/10 (CPC, art. 224,
        // §§ 2º e 3º; Lei 11.419/2006, art. 4º). Sem feriados, o 15º dia útil é 11/11; com Finados, 12/11.
        $deadline = $suggest('Fica a parte autora intimada para, no prazo de 15 (quinze) dias, apresentar réplica à contestação.');
        $this->assertSame([['type' => 'DEADLINE', 'title' => 'Prazo para réplica', 'dueDate' => '2026-11-11', 'reason' => 'Publicação menciona "prazo de 15 dias", contados em dias úteis. Disponibilizada em 20/10/2026 e publicada em 21/10/2026; contagem a partir de 22/10/2026 (CPC, art. 224), com os feriados nacionais e os do escritório.']], $deadline);
        $this->assertSame('2026-11-12', $suggest('prazo de 15 dias para réplica', ['2026-11-02' => true])[0]['dueDate']);
        // Dias corridos: o 10º dia (sábado 31/10) passa para o 1º dia útil seguinte.
        $this->assertSame(['2026-11-02', 'Publicação menciona "prazo de 10 dias", contados em dias corridos. Disponibilizada em 20/10/2026 e publicada em 21/10/2026; contagem a partir de 22/10/2026 (CPC, art. 224), com os feriados nacionais e os do escritório.'], array_values(array_intersect_key($suggest('Prazo comum de dez dias corridos para pagamento.')[0], ['dueDate' => 1, 'reason' => 1])));
        // Suspensão de 20/12 a 20/01 (CPC, art. 220), configurável pelo escritório; e a publicação importada, cuja data é
        // tratada como a da publicação (o lado seguro quando não se sabe qual das duas veio).
        $december = PublicationRules::suggestFromText('prazo de 15 dias para réplica', Carbon::parse('2026-12-01T15:00:00Z'), ['2027-01-01' => true], $today);
        $this->assertSame('2027-01-25', $december[0]['dueDate']);
        $this->assertStringEndsWith('com os feriados nacionais e os do escritório e a suspensão de 20/12 a 20/01 (CPC, art. 220).', $december[0]['reason']);
        $this->assertSame('2026-12-23', PublicationRules::suggestFromText('prazo de 15 dias para réplica', Carbon::parse('2026-12-01T15:00:00Z'), [], $today, false, false)[0]['dueDate']);
        $imported = PublicationRules::suggestFromText('prazo de 15 dias para réplica', $published, ['2026-11-02' => true], $today, true);
        $this->assertSame('2026-11-11', $imported[0]['dueDate']);
        $this->assertStringContainsString('Data informada (20/10/2026) tratada como a da publicação; contagem a partir de 21/10/2026', $imported[0]['reason']);
        $this->assertSame('Prazo para pagamento', $suggest('Prazo comum de dez dias corridos para pagamento.')[0]['title']);
        $this->assertSame('Prazo para manifestação', $suggest('Prazo de 5 dias.')[0]['title']);
        // O mesmo número de dias só entra uma vez; número por extenso entre parênteses vale quando o primeiro não é número.
        $this->assertCount(1, $suggest('prazo de 5 dias para manifestação; prazo de 5 dias para recurso'));
        $this->assertSame([], $suggest('prazo de 400 dias; prazo de zero dias'));
        $this->assertSame('2026-10-26', $suggest('<p>Prazo&nbsp;de três dias úteis</p>')[0]['dueDate']);

        $hearing = $suggest('Designada audiência de conciliação para 15/12/2027 às 14h30, na sala 2.');
        $this->assertSame([['type' => 'HEARING', 'title' => 'Audiência de conciliação', 'startAt' => '2027-12-15T17:30:00.000Z', 'reason' => 'Data de audiência encontrada no texto (15/12/2027).']], $hearing);
        $this->assertSame('Audiência de instrução e julgamento', $suggest('Audiência de instrução designada para 10/03/2027 às 9:00.')[0]['title']);
        $this->assertSame('2027-03-10T12:00:00.000Z', $suggest('Audiência de instrução designada para 10/03/2027 às 9:00.')[0]['startAt']);
        // Sem horário no texto: 9h de Brasília, com o aviso no motivo.
        $this->assertSame(['type' => 'EVENT', 'title' => 'Perícia', 'startAt' => '2027-02-01T12:00:00.000Z', 'reason' => 'Data de perícia encontrada no texto (01/02/2027), sem o horário: 9h é só uma sugestão, confira a hora.'], $suggest('A perícia médica será realizada em 01/02/2027.')[0]);
        $this->assertSame(['type' => 'TASK', 'title' => 'Verificar compromisso de 05/01/2027', 'dueDate' => '2027-01-05', 'reason' => 'Data futura mencionada na publicação.'], $suggest('Comparecer ao cartório em 05/01/2027.')[0]);
        // Data passada, repetida ou impossível não vira sugestão; o total para em seis.
        $this->assertSame([], $suggest('Ato praticado em 01/10/2026 e em 40/13/2027.'));
        $this->assertCount(1, $suggest('Retorno em 05/01/2027 e novamente em 05/01/2027.'));
        $many = $suggest(implode(' ', array_map(static fn (int $d) => sprintf('Compromisso em %02d/01/2027.', $d), range(1, 9))));
        $this->assertCount(6, $many);

        $this->assertSame("Linha um\n Linha dois <ok> & \"fim\"", PublicationRules::stripHtml('<p>Linha um</p><div>Linha   dois &lt;ok&gt; &amp; &quot;fim&quot;</div>'));
        $this->assertSame("a\nb", PublicationRules::stripHtml('a<br/>b'));
    }

    public function test_leitura_de_csv_e_datas_da_importacao(): void
    {
        $rows = PublicationCsv::parseCsv("\u{FEFF}data;diario;conteudo\r\n20/10/2026;DJE;\"Texto com ; e \"\"aspas\"\"\nem duas linhas\"\r\n\r\n;;\n");
        $this->assertSame([['data', 'diario', 'conteudo'], ['20/10/2026', 'DJE', "Texto com ; e \"aspas\"\nem duas linhas"]], $rows);
        // O separador é o que mais aparece na primeira linha; no empate, ponto e vírgula.
        $this->assertSame([['a', 'b', 'c;d']], PublicationCsv::parseCsv('a,b,"c;d"'));
        $this->assertSame([['a', 'b,c']], PublicationCsv::parseCsv('a;b,c'));

        // Cabeçalho reconhecido em qualquer ordem, com acentos e caixa; o número fica só com dígitos.
        $items = PublicationCsv::csvToItems("Processo,Teor,Data de Publicação,Órgão\n0001234-56.2026.8.26.0100,Conteúdo da publicação,2026-10-20,\n");
        $this->assertSame([['publishedAt' => '2026-10-20', 'journal' => null, 'content' => 'Conteúdo da publicação', 'cnjNumber' => '00012345620268260100']], $items);
        // Sem cabeçalho: data;diário;conteúdo;CNJ.
        $plain = PublicationCsv::csvToItems("20/10/2026;DJE-SP;Publicação sem cabeçalho;\n");
        $this->assertSame([['publishedAt' => '20/10/2026', 'journal' => 'DJE-SP', 'content' => 'Publicação sem cabeçalho', 'cnjNumber' => null]], $plain);
        $this->assertSame([], PublicationCsv::csvToItems(''));

        $iso = static fn (string $v) => PublicationCsv::parsePubDate($v)?->format('Y-m-d\TH:i:s.v\Z');
        $this->assertSame('2026-10-20T15:00:00.000Z', $iso('20/10/2026'));
        $this->assertSame('2026-10-20T15:00:00.000Z', $iso(' 2026-10-20 '));
        $this->assertSame('2026-10-20T13:30:00.000Z', $iso('2026-10-20T10:30:00-03:00'));
        $this->assertNull($iso('xx'));

        $item = Schemas::publicationImportItem();
        $this->assertTrue($item->safeParse(['publishedAt' => '2026-10-20T10:30:00Z', 'content' => 'Publicação com data e hora'])['success']);
        $valid = self::cnj(123);
        $this->assertSame(['publishedAt' => '20/10/2026', 'journal' => null, 'content' => 'Publicação normalizada', 'cnjNumber' => $valid], $item->parse(['publishedAt' => ' 20/10/2026 ', 'journal' => ' ', 'content' => ' Publicação normalizada ', 'cnjNumber' => Validators::formatCnj($valid)]));
        $this->assertSame('cnjNumber', $item->safeParse(['publishedAt' => '2026-10-20', 'content' => 'Número com dígito verificador errado', 'cnjNumber' => '0001234-56.2026.8.26.0100'])['error']->fieldErrors()[0]['path']);
        $this->assertFalse($item->safeParse(['publishedAt' => '31/02/2026', 'content' => 'Publicação com data inexistente'])['success']);
        $query = Schemas::publicationListQuery()->parse([]);
        $this->assertSame(['status' => 'RECEIVED', 'kind' => 'ALL', 'period' => 'all', 'limit' => 20], $query);
        $this->assertFalse(Schemas::publicationListQuery()->safeParse(['status' => 'EXCLUDED'])['success']);
        $this->assertFalse(Schemas::publicationListQuery()->safeParse(['limit' => '101'])['success']);
    }

    public function test_provedor_de_publicacoes_le_o_djen_pelo_servico_node(): void
    {
        Http::fake(['*/v1/court/publications/fetchNew' => Http::response(['result' => [['publishedAt' => '2026-10-20T15:00:00.000Z', 'journal' => 'TJSP', 'content' => 'Intimação', 'cnjNumber' => null, 'externalId' => '42']]])]);
        $provider = app(PublicationProvider::class);
        $this->assertInstanceOf(EnginePublicationProvider::class, $provider);
        $this->assertSame(['DJEN', true], [$provider->name, $provider->automatic]);
        $search = ['id' => 's1', 'kind' => 'DIARIO', 'name' => 'Ana Ribeiro Prado', 'oabNumber' => '123456', 'oabUf' => 'SP', 'scope' => 'ALL', 'states' => [], 'personKind' => 'PF'];
        $found = $provider->fetchNew($search, Carbon::parse('2026-10-19T03:00:00Z'));
        $this->assertCount(1, $found);
        $this->assertSame('2026-10-20T15:00:00.000Z', $found[0]['publishedAt']->format('Y-m-d\TH:i:s.v\Z'));
        $this->assertSame(['TJSP', 'Intimação', null, '42'], [$found[0]['journal'], $found[0]['content'], $found[0]['cnjNumber'], $found[0]['externalId']]);
        Http::assertSent(static function ($request) use ($search) {
            $body = json_decode($request->body(), true);

            return str_ends_with($request->url(), '/v1/court/publications/fetchNew') && $body['search'] === $search && $body['since'] === '2026-10-19T03:00:00.000Z' && $request->hasHeader('Authorization');
        });
        $manual = new ManualPublicationProvider;
        $this->assertSame(['manual', false, []], [$manual->name, $manual->automatic, $manual->fetchNew($search, null)]);
    }

    public function test_filtro_de_periodo_e_paginacao(): void
    {
        ['client' => $c, 'tenant' => $tenant] = $this->createTenantWithOwner();
        $make = static fn (string $content, Carbon $at) => Publication::admin()->create(['tenantId' => $tenant->id, 'source' => 'IMPORT', 'content' => $content, 'publishedAt' => $at, 'status' => 'RECEIVED'])->id;
        $recent = $make('Recente', Carbon::now()->subDays(2));
        $month = $make('Do mês', Carbon::now()->subDays(20));
        $old = $make('Antiga', Carbon::now()->subDays(200));
        $ids = static fn (string $query) => array_column($c->get("/publications$query")->json('items'), 'id');
        $this->assertSame([$recent, $month, $old], $ids(''));
        $this->assertSame([$recent], $ids('?period=7d'));
        $this->assertSame([$recent, $month], $ids('?period=30d'));
        $this->assertSame([$recent, $month, $old], $ids('?period=365d'));
        $c->get('/publications?period=1d')->assertStatus(422);
        $first = $c->get('/publications?limit=2');
        $this->assertSame(3, $first->json('total'));
        $this->assertSame([$recent, $month], array_column($first->json('items'), 'id'));
        $this->assertSame([$old], $ids('?limit=2&cursor='.$first->json('nextCursor')));
        $this->call('GET', '/api/v1/publications', [], [], [], ['HTTP_ACCEPT' => 'application/json'])->assertStatus(401);
    }

    public function test_pagina_da_publicacao_traz_a_pesquisa_e_as_atividades_que_o_usuario_ve(): void
    {
        ['client' => $c, 'user' => $user, 'tenant' => $tenant] = $this->createTenantWithOwner();
        $this->allowNames($tenant->id);
        $lawyer = $this->addMember($tenant->id, 'AUTONOMOUS_LAWYER');
        $search = $c->post('/publication-searches', self::searchBody($user->id))->json('id');
        $pub = Publication::admin()->create(['tenantId' => $tenant->id, 'searchId' => $search, 'source' => 'DJEN', 'content' => 'Intimação para manifestação.', 'publishedAt' => Carbon::now(), 'status' => 'RECEIVED']);
        $public = $this->makeMatter($tenant->id, $user->id, null, ['visibility' => 'PUBLIC']);
        $private = $this->makeMatter($tenant->id, $user->id, null, ['visibility' => 'PRIVATE']);
        $activity = static fn (string $title, string $matterId, string $due, array $extra = []) => Activity::admin()->create($extra + ['tenantId' => $tenant->id, 'type' => 'DEADLINE', 'title' => $title, 'status' => 'OPEN', 'dueDate' => $due, 'responsibleId' => $user->id, 'createdById' => $user->id, 'matterId' => $matterId, 'sourcePublicationId' => $pub->id]);
        $later = $activity('Prazo no processo público', $public->id, '2026-12-20');
        $sooner = $activity('Prazo no processo privado', $private->id, '2026-12-10');
        $activity('Prazo excluído', $public->id, '2026-12-01', ['deletedAt' => Carbon::now()]);

        $seen = $c->get("/publications/{$pub->id}");
        $seen->assertOk();
        $this->assertSame(['id' => $search, 'name' => 'Ana Ribeiro Prado', 'oabNumber' => '123456', 'oabUf' => 'SP'], $seen->json('search'));
        // Pela data, sem as excluídas; o nome do responsável já vem pronto.
        $this->assertSame([$sooner->id, $later->id], array_column($seen->json('activities'), 'id'));
        $this->assertSame(['DEADLINE', 'Prazo no processo privado', 'OPEN', $user->name], [$seen->json('activities.0.type'), $seen->json('activities.0.title'), $seen->json('activities.0.status'), $seen->json('activities.0.responsibleName')]);
        $this->assertSame(2, $seen->json('activitiesCount'));

        // Quem não vê o processo privado não vê a atividade dele; a contagem segue a da lista.
        $hidden = $lawyer['client']->get("/publications/{$pub->id}");
        $hidden->assertOk();
        $this->assertSame([$later->id], array_column($hidden->json('activities'), 'id'));
        $this->assertSame(2, $hidden->json('activitiesCount'));

        // Importada, sem pesquisa.
        $imported = Publication::admin()->create(['tenantId' => $tenant->id, 'source' => 'IMPORT', 'content' => 'Publicação importada.', 'publishedAt' => Carbon::now(), 'status' => 'RECEIVED']);
        $plain = $c->get("/publications/{$imported->id}")->assertOk();
        $this->assertNull($plain->json('search'));
        $this->assertSame([], $plain->json('activities'));
    }

    public function test_vincula_a_processo_sem_concluir_e_a_conclusao_registra_nele(): void
    {
        ['client' => $c, 'user' => $user, 'tenant' => $tenant] = $this->createTenantWithOwner();
        $lawyer = $this->addMember($tenant->id, 'AUTONOMOUS_LAWYER');
        $make = static fn (string $content) => Publication::admin()->create(['tenantId' => $tenant->id, 'source' => 'IMPORT', 'content' => $content, 'publishedAt' => Carbon::now(), 'status' => 'RECEIVED']);
        $pub = $make('Intimação sem número de processo.');
        $matter = $this->makeMatter($tenant->id, $user->id, null, ['visibility' => 'PUBLIC']);
        $other = $this->makeMatter($tenant->id, $user->id, null, ['visibility' => 'PUBLIC']);
        $private = $this->makeMatter($tenant->id, $user->id, null, ['visibility' => 'PRIVATE']);

        $c->post("/publications/{$pub->id}/link", [])->assertStatus(422)->assertJsonPath('error.details.fieldErrors.0.path', 'matterId');
        $c->post("/publications/{$pub->id}/link", ['matterId' => 'inexistente'])->assertStatus(422)->assertJsonPath('error.details.fieldErrors.0.message', 'Processo não encontrado.');
        $lawyer['client']->post("/publications/{$pub->id}/link", ['matterId' => $private->id])->assertStatus(422)->assertJsonPath('error.details.fieldErrors.0.path', 'matterId');

        $linked = $c->post("/publications/{$pub->id}/link", ['matterId' => $other->id]);
        $linked->assertOk();
        $this->assertSame(['RECEIVED', $other->id, $other->id, []], [$linked->json('status'), $linked->json('matterId'), $linked->json('matter.id'), $linked->json('activities')]);
        $this->assertSame(1, Movement::admin()->where('matterId', $other->id)->where('source', 'PUBLICATION')->count());
        // Trocar o processo é vincular de novo; a publicação continua em Recebidas, e o andamento vai junto.
        $c->post("/publications/{$pub->id}/link", ['matterId' => $matter->id])->assertOk()->assertJsonPath('matter.id', $matter->id);
        $this->assertSame(2, AuditLog::admin()->where('tenantId', $tenant->id)->where('action', 'publication.link')->where('entityId', $pub->id)->count());
        $this->assertContains($pub->id, array_column($c->get('/publications?status=RECEIVED')->json('items'), 'id'));
        $this->assertSame(0, Movement::admin()->where('matterId', $other->id)->count());
        $this->assertSame(1, Movement::admin()->where('matterId', $matter->id)->where('source', 'PUBLICATION')->count());

        // Dispensar mantém o vínculo e o andamento; a conclusão não duplica; concluída, o vínculo não muda mais.
        $c->post("/publications/{$pub->id}/discard")->assertOk()->assertJsonPath('matterId', $matter->id);
        $c->post("/publications/{$pub->id}/restore")->assertOk()->assertJsonPath('matterId', $matter->id);
        $c->post("/publications/{$pub->id}/complete")->assertOk()->assertJsonPath('status', 'ASSIGNED');
        $this->assertSame(1, Movement::admin()->where('matterId', $matter->id)->where('source', 'PUBLICATION')->count());
        $c->post("/publications/{$pub->id}/link", ['matterId' => $other->id])->assertStatus(409)->assertJsonPath('error.code', 'PUBLICATION_ALREADY_ASSIGNED');
        $this->assertSame($matter->id, Publication::admin()->find($pub->id)->matterId);

        // Dispensada também pode ser vinculada; a excluída do aplicativo e a de outro escritório não existem para quem vincula.
        $rejected = $make('Publicação dispensada.');
        $c->post("/publications/{$rejected->id}/discard")->assertOk();
        $c->post("/publications/{$rejected->id}/link", ['matterId' => $matter->id])->assertOk()->assertJsonPath('status', 'REJECTED');
        $gone = $make('Publicação de homônimo.');
        $c->post("/publications/{$gone->id}/exclude")->assertOk();
        $c->post("/publications/{$gone->id}/link", ['matterId' => $matter->id])->assertStatus(404);
        $foreign = $this->createTenantWithOwner();
        $foreignMatter = $this->makeMatter($foreign['tenant']->id, $foreign['user']->id);
        $foreign['client']->post("/publications/{$rejected->id}/link", ['matterId' => $foreignMatter->id])->assertStatus(404);
        $c->post("/publications/{$rejected->id}/link", ['matterId' => $foreignMatter->id])->assertStatus(422);
    }

    public function test_navegacao_entre_publicacoes_segue_a_ordem_e_os_filtros_da_lista(): void
    {
        ['client' => $c, 'tenant' => $tenant] = $this->createTenantWithOwner();
        $at = Carbon::parse('2026-11-20T03:00:00.250Z');
        $make = static fn (string $content, Carbon $when, string $status = 'RECEIVED') => Publication::admin()->create(['tenantId' => $tenant->id, 'source' => 'IMPORT', 'content' => $content, 'publishedAt' => $when, 'status' => $status])->id;
        $make('Intimação mais recente', $at->copy()->addDays(2));
        // Mesmo instante, com milissegundos: o desempate é o id, como na lista.
        $make('Intimação do mesmo dia', $at->copy());
        $make('Intimação do mesmo dia, outra', $at->copy());
        $make('Sentença mais antiga', $at->copy()->subDays(3));
        $make('Intimação já concluída', $at->copy()->addDay(), 'ASSIGNED');
        $order = array_column($c->get('/publications?status=RECEIVED')->json('items'), 'id');
        $this->assertCount(4, $order);
        $nav = static fn (string $id, string $query = '') => $c->get("/publications/$id/neighbors$query")->assertOk()->json();

        $this->assertSame(['previousId' => null, 'nextId' => $order[1], 'position' => 1, 'total' => 4], $nav($order[0]));
        $this->assertSame(['previousId' => $order[0], 'nextId' => $order[2], 'position' => 2, 'total' => 4], $nav($order[1]));
        $this->assertSame(['previousId' => $order[1], 'nextId' => $order[3], 'position' => 3, 'total' => 4], $nav($order[2], '?status=RECEIVED&period=all'));
        $this->assertSame(['previousId' => $order[2], 'nextId' => null, 'position' => 4, 'total' => 4], $nav($order[3]));

        // A busca da lista vale na navegação; fora dela, a publicação não tem posição, mas segue como referência.
        $this->assertSame(['previousId' => $order[2], 'nextId' => null, 'position' => null, 'total' => 3], $nav($order[3], '?q=intima'));
        $this->assertSame(['previousId' => $order[0], 'nextId' => $order[2], 'position' => 2, 'total' => 3], $nav($order[1], '?q=intima'));

        // Tratada na página, sai das Recebidas: a próxima continua a partir dela.
        $c->post("/publications/{$order[1]}/complete")->assertOk();
        $this->assertSame(['previousId' => $order[0], 'nextId' => $order[2], 'position' => null, 'total' => 3], $nav($order[1]));
        $this->assertSame(2, $nav($order[1], '?status=ASSIGNED')['total']);

        $c->get("/publications/{$order[0]}/neighbors?status=EXCLUDED")->assertStatus(422);
        $c->post("/publications/{$order[3]}/exclude")->assertOk();
        $c->get("/publications/{$order[3]}/neighbors")->assertStatus(404);
        $other = $this->createTenantWithOwner();
        $other['client']->get("/publications/{$order[0]}/neighbors")->assertStatus(404);
    }

    public function test_abas_intimacao_e_publicacao_filtram_pelo_tipo_da_comunicacao(): void
    {
        ['client' => $c, 'tenant' => $tenant] = $this->createTenantWithOwner();
        $make = static fn (string $content, ?string $type, string $status = 'RECEIVED') => Publication::admin()->create(['tenantId' => $tenant->id, 'source' => 'DJEN', 'content' => $content, 'communicationType' => $type, 'publishedAt' => Carbon::now(), 'status' => $status]);
        $intimation = $make('Fica a parte intimada.', 'Intimação');
        $edital = $make('Edital de leilão.', 'Edital');
        $untyped = $make('Importada sem tipo.', null);
        $rejected = $make('Intimação dispensada.', 'INTIMAÇÃO', 'REJECTED');

        $ids = static fn (string $query) => array_column($c->get('/publications?'.$query)->json('items'), 'id');
        $this->assertEqualsCanonicalizing([$intimation->id], $ids('kind=INTIMATION'));
        $this->assertEqualsCanonicalizing([$edital->id, $untyped->id], $ids('kind=PUBLICATION'));
        // Sem `kind`, todas (quem já chamava a API não muda).
        $this->assertEqualsCanonicalizing([$intimation->id, $edital->id, $untyped->id], $ids(''));
        $this->assertSame([$rejected->id], $ids('status=REJECTED&kind=INTIMATION'));
        $this->assertSame('Intimação', collect($c->get('/publications?kind=INTIMATION')->json('items'))->first()['communicationType']);

        $counts = static fn (string $kind) => array_intersect_key($c->get('/publications/counts?kind='.$kind)->json(), ['RECEIVED' => 0, 'REJECTED' => 0]);
        $this->assertSame(['RECEIVED' => 1, 'REJECTED' => 1], $counts('INTIMATION'));
        $this->assertSame(['RECEIVED' => 2, 'REJECTED' => 0], $counts('PUBLICATION'));
        $this->assertSame(2, $c->get("/publications/{$edital->id}/neighbors?kind=PUBLICATION")->json('total'));
        $c->get('/publications?kind=OUTRO')->assertStatus(422);
    }
}
