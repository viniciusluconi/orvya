<?php

namespace Tests\Feature;

use App\Core\Context\Ctx;
use App\Core\Database\Db;
use App\Core\Errors\AppError;
use App\Core\Jobs\JobsService;
use App\Core\Shared\Matters;
use App\Core\Shared\Validators;
use App\Models\Activity;
use App\Models\ActivityParticipant;
use App\Models\Alert;
use App\Models\AuditLog;
use App\Models\Consultation;
use App\Models\Contact;
use App\Models\Court;
use App\Models\Demand;
use App\Models\Document;
use App\Models\EconomicIndexValue;
use App\Models\FinancialAccount;
use App\Models\FinancialCategory;
use App\Models\FinancialEntry;
use App\Models\Matter;
use App\Models\MatterInstance;
use App\Models\MatterParty;
use App\Models\MatterRecordCounter;
use App\Models\Membership;
use App\Models\MonitoringTarget;
use App\Models\Movement;
use App\Models\Session;
use App\Models\StakeholderRole;
use App\Models\Team;
use App\Models\TeamMember;
use App\Models\Tenant;
use Illuminate\Database\QueryException;
use Illuminate\Support\Carbon;
use Illuminate\Support\Facades\Http;
use PhpOffice\PhpSpreadsheet\IOFactory;
use Tests\TestCase;

/** Porte de apps/api/test/matters.api.test.ts e dos casos de processos em list-bulk-actions, isolation, review e office-authorization. */
class MattersTest extends TestCase
{
    private const VALID_CNJ = '1000123-64.2026.8.26.0100';

    private function contact(array $t, ?string $name = null, bool $isClient = true): Contact
    {
        return Contact::admin()->create(['tenantId' => $t['tenant']->id, 'kind' => 'PERSON', 'name' => $name ?? 'Cliente '.self::uid(), 'isClient' => $isClient, 'createdById' => $t['user']->id]);
    }

    /** O banco de testes não traz o catálogo global: as qualificações do cenário ficam no próprio escritório. */
    private function roles(array $t): array
    {
        $tenantId = $t['tenant']->id;
        $autor = StakeholderRole::admin()->where('tenantId', $tenantId)->where('name', 'Autor')->first() ?? StakeholderRole::admin()->create(['tenantId' => $tenantId, 'name' => 'Autor']);
        $reu = StakeholderRole::admin()->where('tenantId', $tenantId)->where('name', 'Réu')->first() ?? StakeholderRole::admin()->create(['tenantId' => $tenantId, 'name' => 'Réu', 'oppositeId' => $autor->id]);
        if (! $autor->oppositeId) {
            $autor->update(['oppositeId' => $reu->id]);
        }

        return ['autor' => $autor, 'reu' => $reu];
    }

    /** @param list<string> $omit */
    private function newMatter(array $t, array $extra = [], array $omit = []): array
    {
        $c = $this->contact($t);
        $r = $this->roles($t);
        $body = array_merge([
            'type' => 'LAWSUIT',
            'title' => 'Ação de cobrança '.self::uid(),
            'parties' => [
                ['contactId' => $c->id, 'roleId' => $r['autor']->id, 'isClient' => true, 'isMainClient' => true],
                ['contactName' => 'Réu '.self::uid(), 'roleId' => $r['reu']->id, 'isClient' => false],
            ],
            'instance' => 'FIRST',
            'cnjNumber' => self::VALID_CNJ,
            'claimValue' => '15800.00',
            'distributedAt' => '2026-09-15',
            'responsibleId' => $t['user']->id,
            'visibility' => 'PUBLIC',
        ], $extra);
        foreach ($omit as $key) {
            unset($body[$key]);
        }
        $res = $t['client']->post('/matters', $body);
        $this->assertSame(201, $res->getStatusCode(), $res->getContent());

        return ['matter' => $res->json(), 'client' => $c];
    }

    private function partiesBody(array $matter): array
    {
        return array_map(static fn ($p) => ['contactId' => $p['contactId'], 'roleId' => $p['roleId'], 'isClient' => $p['isClient'], 'isMainClient' => $p['isMainClient']], $matter['parties']);
    }

    private function court(string $code = 'TJSP'): Court
    {
        return Court::admin()->firstOrCreate(['code' => $code], ['name' => "Tribunal $code", 'kind' => 'JUSTICA_ESTADUAL']);
    }

    private function limitMonitoring(string $tenantId, int $value = 10): void
    {
        Tenant::admin()->where('id', $tenantId)->update(['customLimits' => json_encode(['monitoredLawsuits' => ['value' => $value]])]);
    }

    private static function ids(array $items): array
    {
        return array_column($items, 'id');
    }

    public function test_gera_o_titulo_pelos_polos_e_mantem_buscas_e_vinculos_consistentes(): void
    {
        $t = $this->createTenantWithOwner();
        $r = $this->roles($t);
        ['matter' => $matter] = $this->newMatter($t, ['parties' => [
            ['contactName' => 'Banco Alfa', 'roleId' => $r['reu']->id, 'isClient' => true, 'isMainClient' => true],
            ['contactName' => 'Ana Silva', 'roleId' => $r['autor']->id],
            ['contactName' => 'Bruna Souza', 'roleId' => $r['autor']->id],
            ['contactName' => 'Banco Beta', 'roleId' => $r['reu']->id],
        ]], ['title']);
        $expected = 'Ana Silva e Outro x Banco Alfa e Outro';
        $this->assertSame($expected, $matter['title']);
        $this->assertSame($expected, Matter::admin()->find($matter['id'])->title);
        $found = collect($t['client']->post('/matters/search', ['q' => 'Ana Silva'])->json('items'))->firstWhere('id', $matter['id']);
        $this->assertSame($expected, $found['title']);
        $suggested = collect($t['client']->get('/suggest?type=matter&q=Ana%20Silva')->json())->firstWhere('id', $matter['id']);
        $this->assertSame($expected, $suggested['label']);
        $other = $this->createTenantWithOwner();
        $other['client']->get("/matters/{$matter['id']}")->assertStatus(404);
        $this->assertSame([], $other['client']->post('/matters/search', ['q' => 'Ana Silva'])->json('items'));
    }

    public function test_atualiza_o_titulo_ao_alterar_partes_e_renomear_contato(): void
    {
        $t = $this->createTenantWithOwner();
        $c = $t['client'];
        $r = $this->roles($t);
        ['matter' => $matter] = $this->newMatter($t, ['parties' => [['contactName' => 'Ana', 'roleId' => $r['autor']->id, 'isClient' => true, 'isMainClient' => true]]]);
        $id = $matter['id'];
        $this->assertSame('Ana', $matter['title']);
        $firstId = $matter['parties'][0]['id'];
        $added = $c->post("/matters/$id/parties", ['contactName' => 'Bruna', 'roleId' => $r['autor']->id]);
        $added->assertStatus(201);
        $secondId = collect($added->json())->firstWhere('contactName', 'Bruna')['id'];
        $this->assertSame('Ana e Outro', $c->get("/matters/$id")->json('title'));
        $edited = $c->put("/matters/$id/parties/$firstId", ['contactName' => 'Ana Atualizada', 'roleId' => $r['autor']->id, 'isClient' => true, 'isMainClient' => true]);
        $edited->assertOk();
        $this->assertSame($firstId, $edited->json('0.id'));
        $this->assertSame('Ana Atualizada', $edited->json('0.contactName'));
        $this->assertSame('Ana Atualizada e Outro', $c->get("/matters/$id")->json('title'));
        $c->del("/matters/$id/parties/$secondId")->assertOk();
        $this->assertSame('Ana Atualizada', $c->get("/matters/$id")->json('title'));
        $c->post("/matters/$id/parties", ['contactName' => 'Banco Alfa', 'roleId' => $r['reu']->id])->assertStatus(201);
        $this->assertSame('Ana Atualizada x Banco Alfa', $c->get("/matters/$id")->json('title'));
        $contactId = $edited->json('0.contactId');
        $c->put("/contacts/$contactId", ['kind' => 'PERSON', 'name' => 'Ana Renomeada', 'isClient' => true])->assertOk();
        $this->assertSame('Ana Renomeada x Banco Alfa', $c->get("/matters/$id")->json('title'));
        $attempted = Matter::admin()->find($id);
        $attempted->update(['title' => 'Título manual ignorado']);
        $this->assertSame('Ana Renomeada x Banco Alfa', $attempted->title);
    }

    public function test_classificacao_dos_pares_coerente_entre_sql_e_regra(): void
    {
        foreach (Matters::MATTER_ROLE_PAIRS as [$active, $passive]) {
            $row = Db::admin()->selectOne('SELECT matter_party_pole(?) AS active, matter_party_pole(?) AS passive', [$active, $passive]);
            $this->assertSame('ACTIVE', $row->active);
            $this->assertSame('PASSIVE', $row->passive);
        }
        $t = $this->createTenantWithOwner();
        ['matter' => $matter] = $this->newMatter($t);
        $this->assertSame(Matters::formatMatterTitle(array_map(static fn ($p) => ['name' => $p['contactName'], 'roleName' => $p['roleName']], $matter['parties'])), $matter['title']);
    }

    public function test_cria_processo_com_cliente_envolvido_creatable_e_ficha_automatica(): void
    {
        $t = $this->createTenantWithOwner();
        ['matter' => $matter] = $this->newMatter($t, ['courtForum' => 'Foro Central']);
        $this->assertSame(1, $matter['version']);
        $this->assertSame('ACTIVE', $matter['status']);
        $this->assertSame('FIRST', $matter['instance']);
        $this->assertSame('1º Grau', $matter['instanceLabel']);
        $this->assertSame('10001236420268260100', $matter['cnjNumber']);
        $this->assertSame(self::VALID_CNJ, $matter['cnjFormatted']);
        $this->assertCount(2, $matter['parties']);
        $this->assertTrue($matter['parties'][0]['isClient']);
        $this->assertTrue($matter['parties'][0]['isMainClient']);
        $this->assertSame('Autor', $matter['parties'][0]['roleName']);
        $this->assertFalse($matter['parties'][1]['isClient']);
        $this->assertSame('Réu', $matter['parties'][1]['roleName']);
        $this->assertSame('0001', $matter['recordNumber']);
        $this->assertSame(['canEdit' => true, 'canDelete' => true], $matter['permissions']);
        $this->assertSame('2026-09-15T00:00:00.000Z', $matter['distributedAt']);
        $this->assertMatchesRegularExpression('/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/', $matter['createdAt']);
        $got = $t['client']->get("/matters/{$matter['id']}");
        $got->assertOk();
        $this->assertSame('15800', $got->json('claimValue'));
        $this->assertSame($matter['parties'][0]['roleOppositeId'], $matter['parties'][1]['roleId']);
    }

    public function test_unifica_juizo_e_mantem_a_busca_por_dados_novos_e_legados(): void
    {
        $t = $this->createTenantWithOwner();
        $token = self::uid();
        // Os pedaços viram um juízo só (CourtNames): o ordinal começa o campo seguinte e o foro completa o anterior.
        ['matter' => $matter] = $this->newMatter($t, ['courtDivision' => '1ª', 'courtBranch' => 'Vara Cível', 'courtForum' => "Foro $token"]);
        $this->assertSame("1ª Vara Cível - Foro $token", $matter['courtDivision']);
        $this->assertNull($matter['courtBranch']);
        $this->assertNull($matter['courtForum']);
        $found = $t['client']->post('/matters/search', ['q' => $token]);
        $found->assertOk();
        $this->assertSame("1ª Vara Cível - Foro $token", collect($found->json('items'))->firstWhere('id', $matter['id'])['forum']);
        Matter::admin()->where('id', $matter['id'])->update(['courtDivision' => '2ª', 'courtBranch' => "Vara $token", 'courtForum' => 'Foro Regional']);
        $legacy = $t['client']->post('/matters/search', ['q' => "Vara $token"]);
        $this->assertSame("2ª / Vara $token / Foro Regional", collect($legacy->json('items'))->firstWhere('id', $matter['id'])['forum']);
    }

    public function test_numera_fichas_sequencialmente_sem_alteracao_ou_reutilizacao(): void
    {
        $t = $this->createTenantWithOwner();
        $c = $t['client'];
        ['matter' => $matter] = $this->newMatter($t, ['recordNumber' => '9999', 'folderName' => 'Ficha escolhida pelo usuário']);
        $this->assertSame('0001', $matter['recordNumber']);
        $this->assertNull($matter['folder']);
        $numbers = [];
        for ($i = 0; $i < 6; $i++) {
            $numbers[] = $this->newMatter($t, ['type' => $i % 2 ? 'CASE' : 'LAWSUIT'])['matter']['recordNumber'];
        }
        $this->assertSame(['0002', '0003', '0004', '0005', '0006', '0007'], $numbers);
        $edited = $c->put("/matters/{$matter['id']}", ['type' => 'CASE', 'title' => $matter['title'], 'parties' => $this->partiesBody($matter), 'responsibleId' => $t['user']->id, 'recordNumber' => '1234'], ['If-Match' => '1']);
        $edited->assertOk();
        $this->assertSame('0001', $edited->json('recordNumber'));
        $this->assertSame('CASE', $edited->json('type'));
        try {
            Matter::admin()->where('id', $matter['id'])->update(['recordNumber' => 1234]);
            $this->fail('A ficha não pode ser alterada.');
        } catch (QueryException $e) {
            $this->assertStringContainsString('MATTER_RECORD_NUMBER_IMMUTABLE', $e->getMessage());
        }
        $c->del("/matters/{$matter['id']}")->assertStatus(204);
        $next = $this->newMatter($t);
        $this->assertSame('0008', $next['matter']['recordNumber']);
        $this->assertSame([$next['matter']['id']], self::ids($c->post('/matters/search', ['q' => '0008'])->json('items')));
        $global = $c->get('/search?q=0008&type=lawsuit');
        $global->assertOk();
        $this->assertStringContainsString('Ficha 0008', collect($global->json())->firstWhere('id', $next['matter']['id'])['subtitle']);
        $this->assertStringContainsString('Ficha 0008', collect($c->get('/suggest?type=matter&q=0008')->json())->firstWhere('id', $next['matter']['id'])['sublabel']);
        $this->assertSame('0001', $this->newMatter($this->createTenantWithOwner())['matter']['recordNumber']);
    }

    public function test_informa_quando_a_sequencia_de_fichas_chega_a_9999(): void
    {
        $t = $this->createTenantWithOwner();
        ['matter' => $matter] = $this->newMatter($t);
        MatterRecordCounter::admin()->where('tenantId', $t['tenant']->id)->update(['value' => 9998]);
        $this->assertSame('9999', $this->newMatter($t)['matter']['recordNumber']);
        $res = $t['client']->post('/matters', ['type' => 'CASE', 'title' => 'Ficha excedente', 'parties' => array_map(static fn ($p) => ['contactId' => $p['contactId'], 'roleId' => $p['roleId'], 'isClient' => $p['isClient']], $matter['parties']), 'responsibleId' => $t['user']->id]);
        $res->assertStatus(422)->assertJsonPath('error.code', 'MATTER_RECORD_NUMBER_EXHAUSTED');
        $this->assertSame(2, Matter::admin()->where('tenantId', $t['tenant']->id)->count());
    }

    public function test_altera_a_classificacao_entre_judicial_e_extrajudicial(): void
    {
        $t = $this->createTenantWithOwner();
        ['matter' => $matter] = $this->newMatter($t, ['type' => 'CASE', 'subject' => 'Consultoria contratual']);
        $body = ['title' => $matter['title'], 'parties' => $this->partiesBody($matter), 'responsibleId' => $t['user']->id];
        $judicial = $t['client']->put("/matters/{$matter['id']}", $body + ['type' => 'LAWSUIT', 'courtDivision' => '3ª Vara Cível / Foro Central'], ['If-Match' => '1']);
        $judicial->assertOk();
        $this->assertSame([$matter['id'], 'LAWSUIT', '3ª Vara Cível / Foro Central', 'FIRST', 2], [$judicial->json('id'), $judicial->json('type'), $judicial->json('courtDivision'), $judicial->json('instance'), $judicial->json('version')]);
        $extra = $t['client']->put("/matters/{$matter['id']}", $body + ['type' => 'CASE', 'subject' => 'Acordo Extrajudicial'], ['If-Match' => '2']);
        $extra->assertOk();
        $this->assertSame(['CASE', null, 'Acordo Extrajudicial', 3], [$extra->json('type'), $extra->json('instance'), $extra->json('subject'), $extra->json('version')]);
        Matter::admin()->where('id', $matter['id'])->update(['type' => 'LAWSUIT', 'isMonitored' => true]);
        $monitored = $t['client']->put("/matters/{$matter['id']}", $body + ['type' => 'CASE'], ['If-Match' => '3']);
        $monitored->assertStatus(422);
        $this->assertContains('type', array_column($monitored->json('error.details.fieldErrors'), 'path'));
    }

    public function test_validacao_de_partes_cnj_e_cliente_obrigatorio(): void
    {
        $t = $this->createTenantWithOwner();
        $c = $this->contact($t);
        $r = $this->roles($t);
        $res = $t['client']->post('/matters', ['type' => 'LAWSUIT', 'title' => 'Teste', 'parties' => [['contactId' => $c->id, 'roleId' => $r['autor']->id, 'isClient' => true], ['roleId' => $r['reu']->id, 'isClient' => false]], 'responsibleId' => $t['user']->id]);
        $res->assertStatus(422);
        $this->assertSame('Revise os campos indicados', $res->json('error.message'));
        $this->assertContains(['path' => 'parties[1].contactId', 'message' => 'Informe o nome do envolvido'], $res->json('error.details.fieldErrors'));
        $bad = $t['client']->post('/matters', ['type' => 'LAWSUIT', 'title' => 'X', 'cnjNumber' => '1000123-00.2026.8.26.0100', 'parties' => [['contactId' => $c->id, 'roleId' => $r['autor']->id, 'isClient' => true]], 'responsibleId' => $t['user']->id]);
        $bad->assertStatus(422);
        $this->assertContains('cnjNumber', array_column($bad->json('error.details.fieldErrors'), 'path'));
        $noClient = $t['client']->post('/matters', ['type' => 'CASE', 'title' => 'X', 'parties' => [], 'responsibleId' => $t['user']->id]);
        $noClient->assertStatus(422);
        $this->assertContains('parties', array_column($noClient->json('error.details.fieldErrors'), 'path'));
        // Referências inexistentes, com o caminho em colchetes do contrato.
        $wrong = $t['client']->post('/matters', ['type' => 'CASE', 'parties' => [['contactId' => 'inexistente', 'roleId' => $r['autor']->id, 'isClient' => true]], 'responsibleId' => $t['user']->id]);
        $wrong->assertStatus(422)->assertJsonPath('error.details.fieldErrors.0.path', 'parties[0].contactId');
        $resp = $t['client']->post('/matters', ['type' => 'CASE', 'parties' => [['contactId' => $c->id, 'roleId' => $r['autor']->id, 'isClient' => true]], 'responsibleId' => 'ninguem']);
        $resp->assertStatus(422)->assertJsonPath('error.details.fieldErrors.0.path', 'responsibleId');
        $team = $t['client']->post('/matters', ['type' => 'CASE', 'visibility' => 'TEAM', 'parties' => [['contactId' => $c->id, 'roleId' => $r['autor']->id, 'isClient' => true]], 'responsibleId' => $t['user']->id]);
        $team->assertStatus(422)->assertJsonPath('error.details.fieldErrors.0.path', 'teamId');
    }

    public function test_caso_ignora_campos_de_processo_e_if_match_desatualizado_conflita(): void
    {
        $t = $this->createTenantWithOwner();
        ['matter' => $matter] = $this->newMatter($t, ['type' => 'CASE', 'subject' => 'Consultoria contratual']);
        $this->assertSame('CASE', $matter['type']);
        $this->assertNull($matter['cnjNumber']);
        $this->assertNull($matter['instance']);
        $this->assertNull($matter['claimValue']);
        $body = ['type' => 'CASE', 'title' => 'Caso editado', 'parties' => $this->partiesBody($matter), 'responsibleId' => $t['user']->id];
        $ok = $t['client']->put("/matters/{$matter['id']}", $body, ['If-Match' => '1']);
        $ok->assertOk();
        $this->assertSame(2, $ok->json('version'));
        $this->assertSame($matter['title'], $ok->json('title'));
        $stale = $t['client']->put("/matters/{$matter['id']}", $body, ['If-Match' => '1']);
        $stale->assertStatus(409)->assertJsonPath('error.code', 'VERSION_CONFLICT');
        // Aceita aspas e prefixo W/.
        $t['client']->put("/matters/{$matter['id']}", $body, ['If-Match' => 'W/"2"'])->assertOk();
    }

    public function test_edicao_sem_valores_monetarios_preserva_o_que_estava_gravado(): void
    {
        $t = $this->createTenantWithOwner();
        ['matter' => $matter] = $this->newMatter($t);
        $body = ['type' => 'LAWSUIT', 'parties' => $this->partiesBody($matter), 'responsibleId' => $t['user']->id, 'cnjNumber' => self::VALID_CNJ];
        $kept = $t['client']->put("/matters/{$matter['id']}", $body);
        $kept->assertOk();
        $this->assertSame('15800', $kept->json('claimValue'));
        $cleared = $t['client']->put("/matters/{$matter['id']}", $body + ['claimValue' => null]);
        $this->assertNull($cleared->json('claimValue'));
    }

    public function test_lista_com_filtros_contagem_e_visibilidade_privada(): void
    {
        $t = $this->createTenantWithOwner();
        $c = $t['client'];
        $a = $this->newMatter($t, ['title' => 'Alpha '.self::uid(), 'subject' => 'Cobrança de Serviços Prestados']);
        $b = $this->newMatter($t, ['title' => 'Privado '.self::uid(), 'visibility' => 'PRIVATE']);
        $aId = $a['matter']['id'];
        $bId = $b['matter']['id'];
        $c->patch("/matters/$aId/important", ['important' => true]);
        $c->post("/matters/$bId/close");

        $all = $c->post('/matters/search', ['status' => 'ALL']);
        $all->assertOk();
        $this->assertSame(2, $all->json('total'));
        $this->assertSame(2, $all->json('grandTotal'));
        $this->assertArrayHasKey('clientNames', $all->json('items.0'));
        $this->assertSame('Cobrança de Serviços Prestados', collect($all->json('items'))->firstWhere('id', $aId)['subject']);
        $this->assertSame([$aId], self::ids($c->post('/matters/search', [])->json('items')));
        $this->assertSame([$aId], self::ids($c->post('/matters/search', ['status' => 'ALL', 'important' => true])->json('items')));
        $this->assertSame([$bId], self::ids($c->post('/matters/search', ['status' => 'ALL', 'clientIds' => [$b['client']->id]])->json('items')));
        $this->assertSame([$aId], self::ids($c->post('/matters/search', ['status' => 'ALL', 'q' => $a['client']->name])->json('items')));
        $this->assertSame(2, $c->post('/matters/search', ['status' => 'ALL', 'lastMovement' => ['kind' => 'NO_MOVEMENT']])->json('total'));
        $this->assertSame(1, $c->post('/matters/search', ['status' => 'ALL', 'lastMovement' => ['kind' => 'CLOSED']])->json('total'));
        $this->assertSame(0, $c->post('/matters/search', ['status' => 'ALL', 'lastMovement' => ['kind' => 'LAST_MOVEMENT']])->json('total'));
        $this->assertSame(2, $c->post('/matters/search', ['status' => 'ALL', 'lastMovement' => ['kind' => 'DISTRIBUTED', 'from' => '2026-09-01', 'to' => '2026-09-30']])->json('total'));
        $this->assertSame(2, $c->post('/matters/search', ['status' => 'ALL', 'monitorStatus' => ['UNLINKED'], 'instances' => ['FIRST']])->json('total'));
        $this->assertSame(1, $c->post('/matters/search', ['status' => 'CLOSED', 'responsibleIds' => [$t['user']->id]])->json('total'));
        // O título vem das partes, com nomes aleatórios: confere a ordem contra a resposta completa.
        $byTitle = self::ids($c->post('/matters/search', ['status' => 'ALL', 'sort' => 'title:asc'])->json('items'));
        $this->assertSame(array_reverse($byTitle), self::ids($c->post('/matters/search', ['status' => 'ALL', 'sort' => 'title:desc'])->json('items')));
        $paged = $c->post('/matters/search', ['status' => 'ALL', 'limit' => 1, 'sort' => 'title:asc']);
        $this->assertSame([$byTitle[0]], self::ids($paged->json('items')));
        $this->assertNotNull($paged->json('nextCursor'));
        $last = $c->post('/matters/search', ['status' => 'ALL', 'limit' => 1, 'sort' => 'title:asc', 'cursor' => $paged->json('nextCursor')]);
        $this->assertSame([$byTitle[1]], self::ids($last->json('items')));
        $this->assertNull($last->json('nextCursor'));

        $other = $this->addMember($t['tenant']->id, 'AUTONOMOUS_LAWYER');
        $other['client']->get("/matters/$bId")->assertStatus(404);
        $other['client']->get("/matters/$aId")->assertOk();
        $this->assertSame([$aId], self::ids($other['client']->post('/matters/search', ['status' => 'ALL'])->json('items')));
        // Pai e apensos ocultos não aparecem na listagem nem pela contagem.
        $m3 = $this->newMatter($t);
        $c->post("/matters/$aId/attach", ['childId' => $bId])->assertOk();
        $c->post("/matters/$bId/attach", ['childId' => $m3['matter']['id']])->assertOk();
        $owner = collect($c->post('/matters/search', ['status' => 'ALL'])->json('items'));
        $this->assertSame(1, $owner->firstWhere('id', $aId)['attachedCount']);
        $this->assertSame($bId, $owner->firstWhere('id', $m3['matter']['id'])['parentMatterId']);
        $seen = collect($other['client']->post('/matters/search', ['status' => 'ALL'])->json('items'));
        $this->assertSame(0, $seen->firstWhere('id', $aId)['attachedCount']);
        $this->assertNull($seen->firstWhere('id', $m3['matter']['id'])['parentMatterId']);
    }

    public function test_marca_importante_segue_edicao_e_parte_nao_passa_a_contato_excluido(): void
    {
        $t = $this->createTenantWithOwner();
        ['matter' => $matter] = $this->newMatter($t);
        $id = $matter['id'];
        $col = $this->addMember($t['tenant']->id, 'COLLABORATOR');
        // A marca vale para o escritório: quem só vê o processo não a altera.
        $col['client']->get("/matters/$id")->assertOk();
        $col['client']->patch("/matters/$id/important", ['important' => true])->assertStatus(403);
        $t['client']->patch("/matters/$id/important", ['important' => true])->assertOk()->assertJson(['id' => $id, 'isImportant' => true]);
        $removed = $this->contact($t);
        Contact::admin()->where('id', $removed->id)->update(['deletedAt' => Carbon::now()]);
        $party = collect($matter['parties'])->firstWhere('isClient', true);
        $r = $this->roles($t);
        $moved = $t['client']->put("/matters/$id/parties/{$party['id']}", ['contactId' => $removed->id, 'roleId' => $r['autor']->id, 'isClient' => true, 'isMainClient' => true]);
        $moved->assertStatus(422);
        $this->assertContains('contactId', array_column($moved->json('error.details.fieldErrors'), 'path'));
        // Manter o mesmo contato segue permitido.
        $t['client']->put("/matters/$id/parties/{$party['id']}", ['contactId' => $party['contactId'], 'roleId' => $r['autor']->id, 'isClient' => true, 'isMainClient' => true])->assertOk();
    }

    public function test_regras_de_partes_cliente_obrigatorio_e_principal(): void
    {
        $t = $this->createTenantWithOwner();
        $r = $this->roles($t);
        ['matter' => $matter] = $this->newMatter($t);
        $id = $matter['id'];
        $party = collect($matter['parties'])->firstWhere('isClient', true);
        $t['client']->del("/matters/$id/parties/{$party['id']}")->assertStatus(422)->assertJsonPath('error.code', 'MATTER_NEEDS_CLIENT');
        $t['client']->del("/matters/$id/parties/inexistente")->assertStatus(404);
        $novo = $t['client']->post("/matters/$id/parties", ['contactName' => 'Novo Principal', 'roleId' => $r['autor']->id, 'isClient' => true, 'isMainClient' => true]);
        $novo->assertStatus(201);
        $list = collect($t['client']->get("/matters/$id/parties")->json());
        $this->assertFalse($list->firstWhere('id', $party['id'])['isMainClient']);
        $this->assertTrue($list->firstWhere('contactName', 'Novo Principal')['isMainClient']);
        $this->assertSame(4, $t['client']->get("/matters/$id")->json('version') + 2);
        // Excluir o principal promove outro cliente.
        $main = $list->firstWhere('contactName', 'Novo Principal');
        $t['client']->del("/matters/$id/parties/{$main['id']}")->assertOk();
        $this->assertTrue(collect($t['client']->get("/matters/$id/parties")->json())->firstWhere('id', $party['id'])['isMainClient']);
        // Qualificação criada na hora fica no escritório.
        $t['client']->post("/matters/$id/parties", ['contactName' => 'Perito', 'roleName' => 'Perito judicial'])->assertStatus(201);
        $this->assertSame(1, StakeholderRole::admin()->where('tenantId', $t['tenant']->id)->where('name', 'Perito judicial')->count());
        $t['client']->post("/matters/$id/parties", ['roleName' => 'Sem nome'])->assertStatus(422)->assertJsonPath('error.details.fieldErrors.0.path', 'contactId');
    }

    public function test_isolamento_entre_escritorios_e_permissao_de_colaborador(): void
    {
        $t = $this->createTenantWithOwner();
        ['matter' => $matter] = $this->newMatter($t);
        $id = $matter['id'];
        $other = $this->createTenantWithOwner();
        $other['client']->get("/matters/$id")->assertStatus(404);
        $other['client']->del("/matters/$id")->assertStatus(404);
        foreach (['overview', 'report', 'parties', 'instances', 'movements', 'demands'] as $sub) {
            $other['client']->get("/matters/$id/$sub")->assertStatus(404);
        }
        $col = $this->addMember($t['tenant']->id, 'COLLABORATOR');
        $col['client']->post("/matters/$id/close")->assertStatus(403);
        $col['client']->del("/matters/$id")->assertStatus(403);
    }

    public function test_acoes_em_lote_respondem_202_e_processam_o_job(): void
    {
        $t = $this->createTenantWithOwner();
        $c = $t['client'];
        $m1 = $this->newMatter($t)['matter']['id'];
        $m2 = $this->newMatter($t)['matter']['id'];
        $res = $c->post('/matters/bulk', ['action' => 'MARK_IMPORTANT', 'ids' => [$m1, $m2], 'params' => new \stdClass]);
        $res->assertStatus(202);
        $jobId = $res->json('jobId');
        $this->assertNotEmpty($jobId);
        $jobs = $this->app->make(JobsService::class);
        $job = $jobs->find($jobId);
        $this->assertSame($t['tenant']->id, $job['data']['__tenantId']);
        $result = $jobs->runNow('matters.bulk', $job['data']);
        $this->assertSame(['total' => 2, 'done' => 2, 'failed' => 0], ['total' => $result['total'], 'done' => $result['done'], 'failed' => $result['failed']]);
        $this->assertTrue($c->get("/matters/$m1")->json('isImportant'));
        $this->assertNotNull($jobs->status($jobId));
        $c->get("/jobs/$jobId")->assertOk();
        $this->createTenantWithOwner()['client']->get("/jobs/$jobId")->assertStatus(404);
        $jobs->forget($jobId);

        $close = $c->post('/matters/bulk', ['action' => 'CLOSE', 'ids' => [$m1]]);
        $jobs->runNow('matters.bulk', $jobs->find($close->json('jobId'))['data']);
        $jobs->forget($close->json('jobId'));
        $this->assertSame('CLOSED', $c->get("/matters/$m1")->json('status'));

        $c->post('/matters/bulk', ['action' => 'CHANGE_RESPONSIBLE', 'ids' => [$m1], 'params' => new \stdClass])->assertStatus(422);
        $other = $this->createTenantWithOwner();
        $other['client']->post('/matters/bulk', ['action' => 'CLOSE', 'ids' => [$m1], 'params' => new \stdClass])->assertStatus(404);

        foreach (['MARK_IMPORTANT' => true, 'UNMARK_IMPORTANT' => false] as $action => $expected) {
            $response = $c->post('/matters/bulk', ['action' => $action, 'ids' => [$m2], 'params' => new \stdClass]);
            $response->assertStatus(202);
            $out = $jobs->runNow('matters.bulk', $jobs->find($response->json('jobId'))['data']);
            $this->assertSame(1, $out['done']);
            $this->assertSame($expected, $c->get("/matters/$m2")->json('isImportant'));
            $jobs->forget($response->json('jobId'));
        }
    }

    public function test_lote_troca_responsavel_e_cliente_e_isola_falhas(): void
    {
        $t = $this->createTenantWithOwner();
        $c = $t['client'];
        ['matter' => $matter] = $this->newMatter($t);
        $id = $matter['id'];
        $lawyer = $this->addMember($t['tenant']->id, 'AUTONOMOUS_LAWYER');
        $novo = $this->contact($t, null, false);
        $jobs = $this->app->make(JobsService::class);
        $run = function (array $body) use ($c, $jobs) {
            $res = $c->post('/matters/bulk', $body);
            $res->assertStatus(202);
            $out = $jobs->runNow('matters.bulk', $jobs->find($res->json('jobId'))['data']);
            $jobs->forget($res->json('jobId'));

            return $out;
        };
        $this->assertSame(1, $run(['action' => 'CHANGE_RESPONSIBLE', 'ids' => [$id], 'params' => ['responsibleId' => $lawyer['user']->id]])['done']);
        $after = $c->get("/matters/$id");
        $this->assertSame($lawyer['user']->id, $after->json('responsibleId'));
        $this->assertSame(1, $run(['action' => 'CHANGE_CLIENT', 'ids' => [$id], 'params' => ['clientId' => $novo->id]])['done']);
        $parties = collect($c->get("/matters/$id")->json('parties'));
        $client = $parties->firstWhere('isClient', true);
        $this->assertSame($novo->id, $client['contactId']);
        $this->assertTrue($client['isMainClient']);
        $this->assertSame('Autor', $client['roleName']);
        $this->assertTrue(Contact::admin()->find($novo->id)->isClient);
        // Quem não pode editar falha item a item, sem derrubar o lote.
        $col = $this->addMember($t['tenant']->id, 'COLLABORATOR');
        $res = $col['client']->post('/matters/bulk', ['action' => 'CLOSE', 'ids' => [$id]]);
        $res->assertStatus(202);
        $out = $jobs->runNow('matters.bulk', $jobs->find($res->json('jobId'))['data']);
        $jobs->forget($res->json('jobId'));
        $this->assertSame([0, 1], [$out['done'], $out['failed']]);
        $this->assertSame($id, $out['errors'][0]['id']);
        $this->assertSame('ACTIVE', $c->get("/matters/$id")->json('status'));
    }

    public function test_job_revalida_vinculo_e_ids_no_consumo(): void
    {
        $a = $this->createTenantWithOwner();
        $b = $this->createTenantWithOwner();
        $jobs = $this->app->make(JobsService::class);
        $m = Matter::admin()->create(['tenantId' => $a['tenant']->id, 'type' => 'CASE', 'title' => 'Fila', 'responsibleId' => $a['user']->id, 'createdById' => $a['user']->id]);
        $matterB = Matter::admin()->create(['tenantId' => $b['tenant']->id, 'type' => 'CASE', 'title' => 'Outro', 'responsibleId' => $b['user']->id, 'createdById' => $b['user']->id]);
        $queued = $a['client']->post('/matters/bulk', ['action' => 'CLOSE', 'ids' => [$m->id]]);
        $queued->assertStatus(202);
        $id = $queued->json('jobId');
        $job = $jobs->find($id);
        $this->assertThrows(fn () => $jobs->runNow('matters.bulk', ['ids' => [$matterB->id]] + $job['data']), AppError::class);
        $this->assertThrows(fn () => $jobs->runNow('matters.bulk', ['action' => 'INEXISTENTE'] + $job['data']), AppError::class);
        Membership::admin()->where('tenantId', $a['tenant']->id)->where('userId', $a['user']->id)->update(['status' => 'INACTIVE']);
        // Snapshot falso de coordenador na fila não restaura autoridade revogada.
        $this->assertThrows(fn () => $jobs->runNow('matters.bulk', ['member' => ['userId' => $a['user']->id, 'profile' => 'COORDINATOR', 'isAdmin' => true, 'teamIds' => []]] + $job['data']), AppError::class);
        $this->assertSame('ACTIVE', Matter::admin()->find($m->id)->status);
        Membership::admin()->where('tenantId', $a['tenant']->id)->where('userId', $a['user']->id)->update(['status' => 'ACTIVE']);
        $result = $jobs->runNow('matters.bulk', $job['data']);
        $this->assertSame([1, 0], [$result['done'], $result['failed']]);
        $this->assertGreaterThan(0, AuditLog::admin()->where('tenantId', $a['tenant']->id)->where('action', 'matter.bulk.done')->count());
        $jobs->forget($id);
    }

    public function test_job_preserva_impersonacao_autorizada_e_rejeita_sessao_encerrada(): void
    {
        $a = $this->createTenantWithOwner();
        $sa = $this->createSuperAdmin('SUPER_ADMIN', ['CLIENTS', 'BILLING', 'PLATFORM', 'OPERATIONS']);
        $jobs = $this->app->make(JobsService::class);
        $matter = Matter::admin()->create(['tenantId' => $a['tenant']->id, 'type' => 'CASE', 'title' => 'Sessão', 'responsibleId' => $a['user']->id, 'createdById' => $a['user']->id]);
        Session::admin()->where('userId', $sa['user']->id)->update(['tenantId' => $a['tenant']->id, 'impersonatedBy' => $sa['user']->id, 'impersonationMode' => 'READ_WRITE', 'impersonationEndsAt' => Carbon::now()->addHour()]);
        $queued = $sa['client']->post('/matters/bulk', ['action' => 'CLOSE', 'ids' => [$matter->id]]);
        $queued->assertStatus(202);
        $job = $jobs->find($queued->json('jobId'));
        $this->assertNotEmpty($job['data']['impersonationSessionId']);
        $result = $jobs->runNow('matters.bulk', $job['data']);
        $this->assertSame([1, 0], [$result['done'], $result['failed']]);
        $this->assertSame(1, AuditLog::admin()->where('tenantId', $a['tenant']->id)->where('actorId', $sa['user']->id)->where('impersonatorId', $sa['user']->id)->where('action', 'matter.bulk.done')->count());
        Session::admin()->where('id', $job['data']['impersonationSessionId'])->update(['revokedAt' => Carbon::now()]);
        $this->assertThrows(fn () => $jobs->runNow('matters.bulk', $job['data']), AppError::class);
        $jobs->forget($queued->json('jobId'));
    }

    public function test_exclusao_bloqueada_com_lancamento_financeiro(): void
    {
        $t = $this->createTenantWithOwner();
        ['matter' => $matter] = $this->newMatter($t);
        $tenantId = $t['tenant']->id;
        $category = FinancialCategory::admin()->create(['tenantId' => $tenantId, 'name' => 'Honorários', 'color' => '#000']);
        $account = FinancialAccount::admin()->create(['tenantId' => $tenantId, 'name' => 'Caixa', 'kind' => 'CASH']);
        FinancialEntry::admin()->create(['tenantId' => $tenantId, 'direction' => 'IN', 'kind' => 'ENTRY', 'dueDate' => '2026-11-10', 'description' => 'Honorários', 'value' => '500.00', 'categoryId' => $category->id, 'accountId' => $account->id, 'matterId' => $matter['id'], 'createdById' => $t['user']->id]);
        $res = $t['client']->del("/matters/{$matter['id']}");
        $res->assertStatus(409);
        $this->assertSame('MATTER_HAS_FINANCIAL_ENTRIES', $res->json('error.code'));
        $this->assertSame('Não é possível excluir processos com lançamentos financeiros vinculados.', $res->json('error.message'));
    }

    public function test_exclusao_em_cascata_preserva_atendimentos_e_notifica_participantes(): void
    {
        $t = $this->createTenantWithOwner();
        $c = $t['client'];
        $tenantId = $t['tenant']->id;
        $userId = $t['user']->id;
        ['matter' => $matter] = $this->newMatter($t);
        $id = $matter['id'];
        ['matter' => $child] = $this->newMatter($t);
        $member = $this->addMember($tenantId, 'AUTONOMOUS_LAWYER');
        $deadline = Activity::admin()->create(['tenantId' => $tenantId, 'type' => 'DEADLINE', 'title' => 'Contestação', 'dueDate' => '2026-11-20', 'responsibleId' => $userId, 'createdById' => $userId, 'matterId' => $id]);
        ActivityParticipant::admin()->create(['activityId' => $deadline->id, 'userId' => $member['user']->id, 'tenantId' => $tenantId]);
        $task = Activity::admin()->create(['tenantId' => $tenantId, 'type' => 'TASK', 'title' => 'Ligar para cliente', 'responsibleId' => $userId, 'createdById' => $userId, 'matterId' => $id]);
        $cons = Consultation::admin()->create(['tenantId' => $tenantId, 'subject' => 'Reunião', 'responsibleId' => $userId, 'createdById' => $userId, 'matterId' => $id]);
        $doc = Document::admin()->create(['tenantId' => $tenantId, 'kind' => 'LINK', 'description' => 'Link', 'url' => 'https://example.com', 'matterId' => $id, 'responsibleId' => $userId, 'createdById' => $userId]);
        $c->post("/matters/$id/attach", ['childId' => $child['id']])->assertOk();
        $c->post("/matters/$id/movements", ['contentHtml' => '<p>Juntada</p>', 'date' => '2026-10-01', 'time' => '10:00'])->assertStatus(201);
        $c->post("/matters/$id/demands", ['subject' => 'Danos morais', 'originalValue' => '1000.00', 'baseDate' => '2026-01-10'])->assertStatus(201);

        $c->del("/matters/$id")->assertStatus(204);
        $c->get("/matters/$id")->assertStatus(404);
        $this->assertNotNull(Activity::admin()->find($deadline->id)->deletedAt);
        $task2 = Activity::admin()->find($task->id);
        $this->assertNull($task2->deletedAt);
        $this->assertNull($task2->matterId);
        $this->assertNull(Consultation::admin()->find($cons->id)->matterId);
        $this->assertNull(Document::admin()->find($doc->id)->matterId);
        $this->assertNull(Matter::admin()->find($child['id'])->parentMatterId);
        $this->assertSame(0, Movement::admin()->where('matterId', $id)->count());
        $this->assertSame(0, Demand::admin()->where('matterId', $id)->count());
        $this->assertSame(1, Alert::admin()->where('userId', $member['user']->id)->where('category', 'LAWSUIT')->count());
        $alert = Alert::admin()->where('userId', $member['user']->id)->where('category', 'LAWSUIT')->first();
        $this->assertNotNull($alert);
        $this->assertStringStartsWith('Processo judicial excluído: ', $alert->title);
        $this->assertStringContainsString(' excluiu o processo. Prazos e audiências vinculados também foram excluídos.', $alert->body);
    }

    public function test_exclusao_de_processo_privado_mantem_itens_restritos(): void
    {
        $t = $this->createTenantWithOwner();
        $tenantId = $t['tenant']->id;
        $creator = $this->addMember($tenantId, 'AUTONOMOUS_LAWYER');
        $restricted = Matter::admin()->create(['tenantId' => $tenantId, 'type' => 'CASE', 'title' => 'Restrito', 'visibility' => 'PRIVATE', 'responsibleId' => $creator['user']->id, 'createdById' => $creator['user']->id]);
        $doc = Document::admin()->create(['tenantId' => $tenantId, 'kind' => 'LINK', 'description' => 'Peça', 'url' => 'https://example.com', 'matterId' => $restricted->id, 'responsibleId' => $creator['user']->id, 'createdById' => $creator['user']->id]);
        $creator['client']->del("/matters/{$restricted->id}")->assertStatus(204);
        $row = Document::admin()->find($doc->id);
        $this->assertNull($row->matterId);
        $this->assertSame($restricted->id, $row->restrictedMatterId);
        $public = Matter::admin()->create(['tenantId' => $tenantId, 'type' => 'CASE', 'title' => 'Público', 'visibility' => 'PUBLIC', 'responsibleId' => $creator['user']->id, 'createdById' => $creator['user']->id]);
        $doc2 = Document::admin()->create(['tenantId' => $tenantId, 'kind' => 'LINK', 'description' => 'Peça', 'url' => 'https://example.com', 'matterId' => $public->id, 'responsibleId' => $creator['user']->id, 'createdById' => $creator['user']->id]);
        $creator['client']->del("/matters/{$public->id}")->assertStatus(204);
        $this->assertNull(Document::admin()->find($doc2->id)->restrictedMatterId);
    }

    public function test_autorizacao_de_edicao_por_perfil(): void
    {
        $owner = $this->createTenantWithOwner();
        $tenantId = $owner['tenant']->id;
        $creator = $this->addMember($tenantId, 'AUTONOMOUS_LAWYER');
        $colleague = $this->addMember($tenantId, 'AUTONOMOUS_LAWYER');
        $r = $this->roles($owner);
        $client = $this->contact($owner);
        $parties = [['contactId' => $client->id, 'roleId' => $r['autor']->id, 'isClient' => true]];
        $m = Matter::admin()->create(['tenantId' => $tenantId, 'type' => 'CASE', 'title' => 'Processo '.self::uid(), 'visibility' => 'PUBLIC', 'responsibleId' => $creator['user']->id, 'createdById' => $creator['user']->id]);
        $before = $colleague['client']->get("/matters/{$m->id}");
        $this->assertFalse($before->json('permissions.canEdit'));
        $colleague['client']->put("/matters/{$m->id}", ['type' => 'CASE', 'title' => 'Tomado', 'responsibleId' => $colleague['user']->id, 'visibility' => 'PUBLIC', 'parties' => $parties])->assertStatus(403);
        $colleague['client']->post("/matters/{$m->id}/close")->assertStatus(403);
        $body = fn (string $visibility) => ['type' => 'CASE', 'title' => $m->title, 'responsibleId' => $creator['user']->id, 'visibility' => $visibility, 'parties' => $parties];
        $this->assertTrue($creator['client']->get("/matters/{$m->id}")->json('permissions.canEdit'));
        $this->assertTrue($owner['client']->get("/matters/{$m->id}")->json('permissions.canEdit'));
        $colleague['client']->put("/matters/{$m->id}", $body('PRIVATE'))->assertStatus(403);
        $creator['client']->put("/matters/{$m->id}", $body('PRIVATE'))->assertOk();
        $owner['client']->put("/matters/{$m->id}", $body('PUBLIC'))->assertOk();
        // Andamento compartilhado exige editar o processo; interno, não.
        $mv = ['contentHtml' => '<p>Juntada</p>', 'date' => '2026-10-01', 'time' => '10:00'];
        $colleague['client']->post("/matters/{$m->id}/movements", $mv)->assertStatus(201);
        $colleague['client']->post("/matters/{$m->id}/movements", $mv + ['shareWithClient' => true])->assertStatus(403);
        $creator['client']->post("/matters/{$m->id}/movements", $mv + ['shareWithClient' => true])->assertStatus(201);
    }

    public function test_visibilidade_por_equipe_e_apensos_privados_nao_vazam(): void
    {
        $owner = $this->createTenantWithOwner();
        $tenantId = $owner['tenant']->id;
        $lawyer = $this->addMember($tenantId, 'AUTONOMOUS_LAWYER');
        $team = Team::admin()->create(['tenantId' => $tenantId, 'name' => 'Equipe '.self::uid()]);
        $private = Matter::admin()->create(['tenantId' => $tenantId, 'type' => 'CASE', 'title' => 'Privado '.self::uid(), 'visibility' => 'PRIVATE', 'responsibleId' => $owner['user']->id, 'createdById' => $owner['user']->id]);
        $parent = Matter::admin()->create(['tenantId' => $tenantId, 'type' => 'CASE', 'title' => 'Público '.self::uid(), 'responsibleId' => $owner['user']->id, 'createdById' => $owner['user']->id]);
        Matter::admin()->where('id', $private->id)->update(['parentMatterId' => $parent->id]);
        $result = $lawyer['client']->get("/matters/{$parent->id}");
        $result->assertOk();
        $this->assertSame([], $result->json('attached'));
        $overview = $lawyer['client']->get("/matters/{$parent->id}/overview");
        $overview->assertOk();
        $this->assertNull($overview->json('honoraries'));
        $this->assertNull($overview->json('expenses'));
        $this->assertNotNull($owner['client']->get("/matters/{$parent->id}/overview")->json('honoraries'));
        Matter::admin()->where('id', $private->id)->update(['visibility' => 'TEAM', 'teamId' => $team->id]);
        $lawyer['client']->get("/matters/{$private->id}")->assertStatus(404);
        TeamMember::admin()->create(['tenantId' => $tenantId, 'teamId' => $team->id, 'userId' => $lawyer['user']->id]);
        $lawyer['client']->get("/matters/{$private->id}")->assertOk();
    }

    public function test_andamentos_atualizam_a_ultima_movimentacao_e_a_lista_global(): void
    {
        $t = $this->createTenantWithOwner();
        $c = $t['client'];
        ['matter' => $matter] = $this->newMatter($t);
        $id = $matter['id'];
        $res = $c->post("/matters/$id/movements", ['contentHtml' => '<p>Audiência <b>designada</b><script>alert(1)</script></p>', 'date' => '2026-10-05', 'time' => '14:30']);
        $res->assertStatus(201);
        $this->assertStringNotContainsString('<script>', $res->json('contentHtml'));
        $this->assertSame('MANUAL', $res->json('source'));
        $this->assertSame('2026-10-05T17:30:00.000Z', $res->json('occurredAt'));
        $this->assertSame(['canEdit' => true, 'canDelete' => true], $res->json('permissions'));
        $this->assertArrayNotHasKey('linkedActivities', $res->json());
        $this->assertSame('2026-10-05T17:30:00.000Z', $c->get("/matters/$id")->json('lastMovementAt'));
        $c->post("/matters/$id/movements", ['contentHtml' => '<p></p>', 'date' => '2026-10-05'])->assertStatus(422);
        $c->post("/matters/$id/movements", ['contentHtml' => '<p>x</p>', 'date' => '2026-10-05', 'time' => '25:00'])->assertStatus(422);
        $mid = $res->json('id');
        $c->put("/matters/$id/movements/$mid", ['contentHtml' => '<p>Editado</p>', 'date' => '2026-10-06', 'time' => '09:00'])->assertOk();
        $list = $c->get("/matters/$id/movements");
        $this->assertCount(1, $list->json('items'));
        $this->assertSame([], $list->json('items.0.linkedActivities'));
        $global = $c->get('/movements?q=Editado');
        $this->assertContains($mid, array_column($global->json('items'), 'id'));
        $this->assertSame($id, $global->json('items.0.matter.id'));
        $c->del("/matters/$id/movements/$mid")->assertStatus(204);
        $this->assertNull($c->get("/matters/$id")->json('lastMovementAt'));
        // Andamento automático não é editável; responsável inválido e instância de outro processo são recusados.
        $auto = Movement::admin()->create(['tenantId' => $t['tenant']->id, 'matterId' => $id, 'source' => 'AUTOMATIC', 'contentHtml' => '<p>Auto</p>', 'occurredAt' => Carbon::now()]);
        $c->put("/matters/$id/movements/{$auto->id}", ['contentHtml' => '<p>x</p>', 'date' => '2026-10-06'])->assertStatus(422)->assertJsonPath('error.code', 'MOVEMENT_AUTOMATIC');
        $c->post("/matters/$id/movements", ['contentHtml' => '<p>x</p>', 'date' => '2026-10-06', 'responsibleId' => 'ninguem'])->assertStatus(422)->assertJsonPath('error.details.fieldErrors.0.path', 'responsibleId');
        $c->post("/matters/$id/movements", ['contentHtml' => '<p>x</p>', 'date' => '2026-10-06', 'instanceId' => 'ninguem'])->assertStatus(422)->assertJsonPath('error.details.fieldErrors.0.path', 'instanceId');
    }

    public function test_audiencia_criada_do_andamento_aparece_vinculada(): void
    {
        $t = $this->createTenantWithOwner();
        ['matter' => $matter] = $this->newMatter($t);
        $id = $matter['id'];
        $tenantId = $t['tenant']->id;
        $movement = $t['client']->post("/matters/$id/movements", ['contentHtml' => '<p>Designada</p>', 'date' => '2026-10-05'])->json();
        $unrelated = $t['client']->post("/matters/$id/movements", ['contentHtml' => '<p>Conclusos</p>', 'date' => '2026-10-06'])->json();
        $hearing = Activity::admin()->create(['tenantId' => $tenantId, 'matterId' => $id, 'type' => 'HEARING', 'title' => 'Conciliação', 'status' => 'OPEN', 'startAt' => '2030-12-18 17:30:00.000', 'responsibleId' => $t['user']->id, 'createdById' => $t['user']->id, 'sourceMovementId' => $movement['id']]);
        $of = fn (string $mid) => collect($t['client']->get("/matters/$id/movements?source=ALL&limit=10")->json('items'))->firstWhere('id', $mid)['linkedActivities'];
        $this->assertSame([['id' => $hearing->id, 'title' => 'Conciliação', 'status' => 'OPEN', 'startAt' => '2030-12-18T17:30:00.000Z', 'sourceMovementId' => $movement['id']]], $of($movement['id']));
        $this->assertSame([], $of($unrelated['id']));
        $overview = $t['client']->get("/matters/$id/overview");
        $this->assertSame($hearing->id, collect($overview->json('movements.items'))->firstWhere('id', $movement['id'])['linkedActivities'][0]['id']);
        Activity::admin()->where('id', $hearing->id)->update(['deletedAt' => Carbon::now()]);
        $this->assertSame([], $of($movement['id']));
    }

    public function test_posicao_do_andamento_segue_ordem_e_filtros_da_lista(): void
    {
        $t = $this->createTenantWithOwner();
        $c = $t['client'];
        ['matter' => $matter] = $this->newMatter($t);
        $id = $matter['id'];
        $other = $this->newMatter($t)['matter'];
        $occurredAt = Carbon::parse('2026-10-05T03:00:00.000Z');
        $createdAt = Carbon::parse('2026-10-05T12:00:00.000Z');
        foreach (['AUTOMATIC', 'AUTOMATIC', 'MANUAL', 'AUTOMATIC'] as $index => $source) {
            Movement::admin()->create(['tenantId' => $t['tenant']->id, 'matterId' => $id, 'source' => $source, 'contentHtml' => "<p>Andamento $index</p>", 'occurredAt' => $index === 3 ? Carbon::parse('2026-10-06T03:00:00.000Z') : $occurredAt, 'createdAt' => $createdAt]);
        }
        $list = $c->get("/matters/$id/movements")->json('items');
        $this->assertCount(4, $list);
        foreach ($list as $index => $movement) {
            $this->assertSame(['position' => $index], $c->get("/matters/$id/movements/{$movement['id']}/position")->json());
        }
        $automatic = $c->get("/matters/$id/movements?source=AUTOMATIC")->json('items');
        $last = end($automatic);
        $this->assertSame(['position' => 2], $c->get("/matters/$id/movements/{$last['id']}/position?source=AUTOMATIC")->json());
        $manual = collect($list)->firstWhere('source', 'MANUAL');
        $c->get("/matters/$id/movements/{$manual['id']}/position?source=AUTOMATIC")->assertStatus(404);
        $c->get("/matters/{$other['id']}/movements/{$manual['id']}/position")->assertStatus(404);
        $this->createTenantWithOwner()['client']->get("/matters/$id/movements/{$manual['id']}/position")->assertStatus(404);
    }

    public function test_valores_com_correcao_juros_e_exportacao(): void
    {
        $now = Carbon::now('UTC');
        $current = $now->copy()->startOfMonth();
        // Série fictícia do índice UFESP: 100 em 01/2025 e 110 no mês corrente.
        foreach ([[Carbon::create(2025, 1, 1, 0, 0, 0, 'UTC'), '100'], [$current, '110']] as [$month, $value]) {
            EconomicIndexValue::upsertOne(['indexCode' => 'UFESP', 'month' => $month], ['value' => $value], ['value' => $value], 'admin');
        }
        EconomicIndexValue::admin()->where('indexCode', 'UFESP')->where('month', '>', '2025-01-01')->where('month', '<', $current->format('Y-m-d'))->delete();

        $t = $this->createTenantWithOwner();
        $c = $t['client'];
        ['matter' => $matter] = $this->newMatter($t);
        $id = $matter['id'];
        $created = $c->post("/matters/$id/demands", ['subject' => 'Indenização', 'originalValue' => '10000.00', 'baseDate' => '2025-01-01', 'indexCode' => 'UFESP', 'interestPct' => '1', 'interestType' => 1, 'risk' => 1, 'provisionPct' => '50']);
        $this->assertSame(201, $created->getStatusCode(), $created->getContent());
        $months = ((int) $now->format('Y') - 2025) * 12 + (int) $now->format('n') - 1;
        $expected = number_format(11000 + 10000 * 0.01 * $months, 2, '.', '');
        $rec = $c->post("/matters/$id/demands/recalculate");
        $rec->assertOk();
        $this->assertSame($expected, number_format((float) $rec->json('items.0.correctedValue'), 2, '.', ''));
        $this->assertEqualsWithDelta(1.1, $rec->json('items.0.calc.factor'), 1e-12);
        $this->assertFalse($rec->json('items.0.calc.indexMissing'));
        $this->assertSame($months, $rec->json('items.0.calc.months'));
        $this->assertSame('5000.00', $rec->json('totals.provision'));
        $this->assertSame('Provável', $rec->json('items.0.riskLabel'));

        $noSeries = $c->post("/matters/$id/demands", ['subject' => 'Sem série', 'originalValue' => '500.00', 'baseDate' => '2025-01-01', 'indexCode' => 'UPF (RS)']);
        $this->assertTrue($noSeries->json('calc.indexMissing'));
        $persisted = $c->get("/matters/$id/demands");
        $items = collect($persisted->json('items'));
        $this->assertTrue($items->firstWhere('id', $noSeries->json('id'))['indexMissing']);
        $this->assertFalse($items->firstWhere('id', $created->json('id'))['indexMissing']);
        $this->assertTrue($persisted->json('matter.canEdit'));
        $this->assertSame(500.0, (float) $noSeries->json('correctedValue'));
        $bad = $c->post("/matters/$id/demands", ['subject' => '', 'originalValue' => 'abc', 'baseDate' => 'x']);
        $bad->assertStatus(422);
        $c->post("/matters/$id/demands", ['subject' => 'x', 'originalValue' => '1.00', 'baseDate' => '2025-01-01', 'indexCode' => 'Inexistente'])->assertStatus(422)->assertJsonPath('error.details.fieldErrors.0.path', 'indexCode');
        $c->post("/matters/$id/demands", ['subject' => 'x', 'originalValue' => '1.00', 'baseDate' => '2025-01-01', 'interestPct' => '1,5', 'interestType' => '', 'risk' => ''])->assertStatus(201)->assertJsonPath('interestPct', '1.5')->assertJsonPath('risk', null);

        $updated = $c->put("/matters/$id/demands/{$noSeries->json('id')}", ['subject' => 'Sem série editada', 'originalValue' => '600.00', 'baseDate' => '2025-01-01']);
        $updated->assertOk()->assertJsonPath('subject', 'Sem série editada')->assertJsonPath('correctedValue', '600');
        $c->del("/matters/$id/demands/{$noSeries->json('id')}")->assertStatus(204);
        $c->del("/matters/$id/demands/{$noSeries->json('id')}")->assertStatus(404);

        $xlsx = $c->get("/matters/$id/demands/export");
        $xlsx->assertOk();
        $this->assertStringContainsString('spreadsheetml', $xlsx->headers->get('Content-Type'));
        $types = $c->get('/reference/demand-types');
        $this->assertTrue(collect($types->json('economicIndexes'))->firstWhere('value', 'UFESP')['hasSeries']);
        $this->assertContains(['value' => 1, 'label' => 'Provável'], $types->json('riskTypes'));
        $this->assertSame([['value' => 1, 'label' => 'Original'], ['value' => 2, 'label' => 'Corrigido']], $types->json('chargeTypes'));
    }

    public function test_instancias_recurso_manual_desdobramento_automatico_e_apensos(): void
    {
        $t = $this->createTenantWithOwner();
        $this->limitMonitoring($t['tenant']->id);
        $c = $t['client'];
        ['matter' => $matter] = $this->newMatter($t);
        $id = $matter['id'];
        $court = $this->court();
        $manual = $c->post("/matters/$id/instances", ['kind' => 'APPEAL', 'mode' => 'MANUAL', 'instance' => 'SECOND', 'courtId' => $court->id]);
        $manual->assertStatus(201);
        $this->assertSame(0, $manual->json('creditsUsed'));
        $this->assertSame($court->code, $manual->json('court.code'));
        $c->post("/matters/$id/instances", ['kind' => 'APPEAL', 'mode' => 'MANUAL', 'instance' => 'FIRST', 'courtId' => $court->id])->assertStatus(422);
        $auto = $c->post("/matters/$id/instances", ['kind' => 'INCIDENT', 'mode' => 'AUTO', 'monitor' => true, 'instance' => 'FIRST', 'courtId' => $court->id, 'searchType' => 'ORIGIN']);
        $this->assertSame(201, $auto->getStatusCode(), $auto->getContent());
        $this->assertSame([0, true, true], [$auto->json('creditsUsed'), $auto->json('found'), $auto->json('isMonitored')]);
        // Campo de contrato sem uso: resto dos créditos de consulta, que não existem mais (não é a vaga de monitoramento).
        $this->assertSame(0, $auto->json('creditsRemaining'));
        $this->assertSame(1, MonitoringTarget::admin()->where('tenantId', $t['tenant']->id)->where('matterId', $id)->count());
        // Regras da inclusão de instância.
        $c->post("/matters/$id/instances", ['kind' => 'APPEAL', 'mode' => 'MANUAL', 'instance' => 'SECOND', 'courtId' => 'inexistente'])->assertStatus(422)->assertJsonPath('error.details.fieldErrors.0.path', 'courtId');
        $c->post("/matters/$id/instances", ['kind' => 'APPEAL', 'mode' => 'MANUAL', 'instance' => 'SECOND', 'courtId' => $court->id, 'parentId' => 'inexistente'])->assertStatus(422)->assertJsonPath('error.details.fieldErrors.0.path', 'parentId');
        $beforeManual = MatterInstance::admin()->where('matterId', $id)->count();
        $c->post("/matters/$id/instances", ['kind' => 'APPEAL', 'mode' => 'MANUAL', 'monitor' => true, 'instance' => 'SECOND', 'courtId' => $court->id])->assertStatus(422)->assertJsonPath('error.details.fieldErrors.0.path', 'cnjNumber');
        $this->assertSame($beforeManual, MatterInstance::admin()->where('matterId', $id)->count());
        $c->post("/matters/$id/instances", ['kind' => 'APPEAL', 'mode' => 'AUTO', 'instance' => 'SECOND', 'courtId' => $court->id])->assertStatus(422)->assertJsonPath('error.details.fieldErrors.0.path', 'searchType');
        $c->post("/matters/$id/instances", ['kind' => 'APPEAL', 'mode' => 'AUTO', 'instance' => 'SECOND', 'courtId' => $court->id, 'searchType' => 'CNJ'])->assertStatus(422)->assertJsonPath('error.details.fieldErrors.0.path', 'cnjNumber');
        // Número com origem 9999 simula processo não encontrado.
        $missing = $c->post("/matters/$id/instances", ['kind' => 'APPEAL', 'mode' => 'AUTO', 'instance' => 'SECOND', 'courtId' => $court->id, 'searchType' => 'CNJ', 'cnjNumber' => '1200000'.Validators::cnjCheckDigits('1200000', '2026', '8', '26', '9999').'20268269999']);
        $this->assertSame(201, $missing->getStatusCode(), $missing->getContent());
        $this->assertSame(['NOT_FOUND', false, false], [$missing->json('status'), $missing->json('found'), $missing->json('isMonitored')]);
        $c->del("/matters/$id/instances/{$missing->json('id')}/monitor")->assertOk();
        MatterInstance::admin()->where('id', $missing->json('id'))->delete();
        $semCnj = $c->post("/matters/$id/instances/{$manual->json('id')}/monitor");
        $semCnj->assertStatus(422)->assertJsonPath('error.details.fieldErrors.0.path', 'cnjNumber');
        $inst = $c->get("/matters/$id/instances");
        $this->assertCount(2, $inst->json('items'));
        $this->assertSame('ROOT', $inst->json('root.kind'));
        $this->assertTrue(collect($c->get("/matters/$id/movements")->json('items'))->contains('source', 'AUTOMATIC'));
        $ci = $c->patch("/matters/$id/current-instance", ['instance' => 'SECOND']);
        $this->assertSame('SECOND', $ci->json('instance'));
        $off = $c->del("/matters/$id/instances/{$auto->json('id')}/monitor");
        $off->assertOk();
        $this->assertFalse($off->json('isMonitored'));
        $this->assertArrayHasKey('quota', $off->json());

        ['matter' => $other] = $this->newMatter($t);
        $this->assertSame($id, $c->post("/matters/{$other['id']}/attach-to", ['parentId' => $id])->json('parentMatter.id'));
        $c->post("/matters/$id/attach-to", ['parentId' => $other['id']])->assertStatus(422);
        $c->post("/matters/$id/attach", ['childId' => $id])->assertStatus(422)->assertJsonPath('error.code', 'MATTER_ATTACH_SELF');
        $this->assertNull($c->del("/matters/{$other['id']}/attach")->json('parentMatter'));
        $c->del("/matters/{$other['id']}/attach")->assertStatus(422)->assertJsonPath('error.code', 'MATTER_NOT_ATTACHED');
    }

    public function test_vinculo_com_tribunal_ativa_desvincula_e_protege_identidade(): void
    {
        $t = $this->createTenantWithOwner();
        $this->limitMonitoring($t['tenant']->id);
        $c = $t['client'];
        ['matter' => $matter] = $this->newMatter($t);
        $id = $matter['id'];
        $linked = $c->post("/matters/$id/monitor");
        $linked->assertOk();
        $this->assertTrue($linked->json('isMonitored'));
        $this->assertSame('PENDING', $linked->json('monitorStatus'));
        $this->assertSame(1, $linked->json('quota.active'));
        $this->assertSame(1, MonitoringTarget::admin()->where('matterId', $id)->count());
        $changed = $c->put("/matters/$id", ['type' => 'LAWSUIT', 'parties' => $this->partiesBody($matter), 'responsibleId' => $t['user']->id, 'cnjNumber' => '0000001-45.2026.8.26.0100']);
        $changed->assertStatus(422);
        $this->assertContains('cnjNumber', array_column($changed->json('error.details.fieldErrors'), 'path'));
        $this->assertSame(1, $c->post('/matters/search', ['monitorStatus' => ['LINKED']])->json('total'));
        // Encerrar desliga o acompanhamento; reabrir não religa.
        $closed = $c->post("/matters/$id/close");
        $closed->assertOk();
        $this->assertSame('CLOSED', $closed->json('status'));
        $this->assertFalse($closed->json('isMonitored'));
        $this->assertNotNull($closed->json('closedAt'));
        $c->post("/matters/$id/monitor")->assertStatus(422)->assertJsonPath('error.code', 'MONITORING_INELIGIBLE');
        $this->assertNull($c->post("/matters/$id/reopen")->json('closedAt'));
        $c->post("/matters/$id/monitor")->assertOk();
        $unlinked = $c->del("/matters/$id/monitor");
        $unlinked->assertOk();
        $this->assertFalse($unlinked->json('isMonitored'));
        $this->assertNull($unlinked->json('monitorStatus'));
        $this->assertSame(0, MonitoringTarget::admin()->where('matterId', $id)->count());
        // Sem CNJ não há o que monitorar.
        ['matter' => $semCnj] = $this->newMatter($t, ['cnjNumber' => null]);
        $c->post("/matters/{$semCnj['id']}/monitor")->assertStatus(422)->assertJsonPath('error.code', 'MATTER_WITHOUT_CNJ');
    }

    public function test_sem_vaga_de_monitoramento_o_vinculo_e_recusado_e_a_instancia_automatica_segue_sem_monitorar(): void
    {
        $t = $this->createTenantWithOwner();
        $c = $t['client'];
        ['matter' => $matter] = $this->newMatter($t);
        $id = $matter['id'];
        $c->post("/matters/$id/monitor")->assertStatus(402)->assertJsonPath('error.code', 'PLAN_LIMIT_REACHED');
        $auto = $c->post("/matters/$id/instances", ['kind' => 'INCIDENT', 'mode' => 'AUTO', 'monitor' => true, 'instance' => 'FIRST', 'courtId' => $this->court()->id, 'searchType' => 'ORIGIN']);
        $this->assertSame(201, $auto->getStatusCode(), $auto->getContent());
        $this->assertSame([true, false], [$auto->json('found'), $auto->json('isMonitored')]);
        $case = $this->newMatter($t, ['type' => 'CASE'])['matter']['id'];
        $c->post("/matters/$case/instances", ['kind' => 'APPEAL', 'mode' => 'MANUAL', 'instance' => 'SECOND', 'courtId' => $this->court()->id])->assertStatus(422)->assertJsonPath('error.code', 'MATTER_NOT_LAWSUIT');
        $c->patch("/matters/$case/current-instance", ['instance' => 'SECOND'])->assertStatus(422)->assertJsonPath('error.code', 'MATTER_NOT_LAWSUIT');
        $this->limitMonitoring($t['tenant']->id);
        // Falha de coleta anterior: nova tentativa na mesma vaga.
        $this->assertSame('PENDING', $c->post("/matters/$id/monitor")->json('monitorStatus'));
    }

    public function test_banco_recusa_vinculos_entre_escritorios(): void
    {
        $a = $this->createTenantWithOwner();
        $b = $this->createTenantWithOwner();
        $mA = Matter::admin()->create(['tenantId' => $a['tenant']->id, 'type' => 'CASE', 'title' => 'A', 'responsibleId' => $a['user']->id, 'createdById' => $a['user']->id]);
        $mB = Matter::admin()->create(['tenantId' => $b['tenant']->id, 'type' => 'CASE', 'title' => 'B', 'responsibleId' => $b['user']->id, 'createdById' => $b['user']->id]);
        $contactA = $this->contact($a);
        $teamB = Team::admin()->create(['tenantId' => $b['tenant']->id, 'name' => 'Equipe B']);
        $tenantA = $a['tenant']->id;
        $inA = static fn (callable $fn) => Ctx::runAsTenant($tenantA, $fn);
        $this->assertThrows(fn () => $inA(static fn () => Db::tx(static fn () => MatterParty::query()->create(['tenantId' => $tenantA, 'matterId' => $mB->id, 'contactId' => $contactA->id]))), \PDOException::class);
        $this->assertThrows(fn () => $inA(static fn () => Matter::query()->where('id', $mA->id)->update(['teamId' => $teamB->id])), QueryException::class);
        $this->assertThrows(fn () => $inA(static fn () => Matter::query()->where('id', $mA->id)->update(['responsibleId' => $b['user']->id])), QueryException::class);
        $this->assertSame(0, MatterParty::admin()->where('matterId', $mB->id)->count());
        // Pelo escopo do escritório, o processo do outro não existe.
        $this->assertNull($inA(static fn () => Matter::query()->find($mB->id)));
    }

    public function test_responsavel_do_portal_nao_e_aceito(): void
    {
        $t = $this->createTenantWithOwner();
        ['matter' => $matter] = $this->newMatter($t);
        $portal = $this->addMember($t['tenant']->id, 'COLLABORATOR', ['isCustomerPortal' => true]);
        $id = $matter['id'];
        $t['client']->post("/matters/$id/movements", ['contentHtml' => '<p>x</p>', 'date' => '2026-10-06', 'responsibleId' => $portal['user']->id])->assertStatus(422)->assertJsonPath('error.details.fieldErrors.0.path', 'responsibleId');
        $body = ['type' => 'CASE', 'parties' => $this->partiesBody($matter), 'responsibleId' => $portal['user']->id];
        $t['client']->put("/matters/$id", $body)->assertStatus(422)->assertJsonPath('error.details.fieldErrors.0.path', 'responsibleId');
        $t['client']->post('/matters/bulk', ['action' => 'CHANGE_RESPONSIBLE', 'ids' => [$id], 'params' => ['responsibleId' => $portal['user']->id]])->assertStatus(422)->assertJsonPath('error.details.fieldErrors.0.path', 'params.responsibleId');
    }

    public function test_acompanhamento_do_resumo_conta_atividades_e_filtra_por_instancia(): void
    {
        $t = $this->createTenantWithOwner();
        $tenantId = $t['tenant']->id;
        ['matter' => $matter] = $this->newMatter($t);
        $id = $matter['id'];
        $past = Carbon::now('UTC')->subDays(7)->format('Y-m-d');
        $rows = [];
        for ($index = 0; $index < 106; $index++) {
            $rows[] = ['tenantId' => $tenantId, 'type' => 'TASK', 'title' => "Atividade $index", 'matterId' => $id, 'createdById' => $t['user']->id, 'responsibleId' => $t['user']->id, 'dueDate' => $past, 'priority' => $index % 2 ? 2 : 0, 'status' => $index < 100 ? 'OPEN' : ($index < 103 ? 'DONE' : 'CANCELED')];
        }
        Activity::insertRows($rows, 'admin');
        $overview = $t['client']->get("/matters/$id/overview");
        $overview->assertOk();
        $this->assertSame([100, 3, 3, 100], [$overview->json('nextActivities.open'), $overview->json('nextActivities.done'), $overview->json('nextActivities.canceled'), $overview->json('nextActivities.overdue')]);
        $this->assertCount(5, $overview->json('nextActivities.items'));
        $first = $t['client']->get("/activities?matterId=$id&status=OPEN&priority=2&limit=30");
        $this->assertSame(200, $first->getStatusCode(), $first->getContent());
        $this->assertSame(50, $first->json('total'));
        $this->assertCount(30, $first->json('items'));
        $this->assertSame([2], array_values(array_unique(array_column($first->json('items'), 'priority'))));
        $second = $t['client']->get("/activities?matterId=$id&status=OPEN&priority=2&limit=30&cursor=".urlencode($first->json('nextCursor')));
        $this->assertCount(20, $second->json('items'));
        $this->assertNull($second->json('nextCursor'));
        $this->assertCount(50, array_unique(array_column([...$first->json('items'), ...$second->json('items')], 'id')));
        $instance = MatterInstance::admin()->create(['tenantId' => $tenantId, 'matterId' => $id, 'kind' => 'APPEAL', 'instance' => 'SECOND']);
        foreach ([null, $instance->id] as $instanceId) {
            Movement::admin()->create(['tenantId' => $tenantId, 'matterId' => $id, 'instanceId' => $instanceId, 'source' => 'MANUAL', 'contentHtml' => '<p>Andamento de teste</p>', 'occurredAt' => Carbon::now(), 'createdById' => $t['user']->id, 'responsibleId' => $t['user']->id]);
        }
        $root = $t['client']->get("/matters/$id/movements?instanceId=ROOT");
        $appeal = $t['client']->get("/matters/$id/movements?instanceId={$instance->id}");
        $this->assertCount(1, $root->json('items'));
        $this->assertNull($root->json('items.0.instanceId'));
        $this->assertCount(1, $appeal->json('items'));
        $this->assertSame($instance->id, $appeal->json('items.0.instanceId'));
    }

    public function test_resumo_banner_relatorio_pdf_e_exportacoes(): void
    {
        Http::fake(['*' => Http::response('%PDF-1.4 sintetico', 200, ['Content-Type' => 'application/pdf'])]);
        $t = $this->createTenantWithOwner();
        $c = $t['client'];
        ['matter' => $matter] = $this->newMatter($t);
        $id = $matter['id'];
        $ov = $c->get("/matters/$id/overview");
        $ov->assertOk();
        $this->assertTrue($ov->json('honoraryBanner'));
        $this->assertArrayHasKey('items', $ov->json('nextActivities'));
        $this->assertSame(['0.00', '0.00', '0.00'], [$ov->json('honoraries.billed'), $ov->json('honoraries.toBill'), $ov->json('honoraries.total')]);
        $this->assertSame(0, $ov->json('demands.count'));
        $c->patch("/matters/$id/honorary-banner", ['dismissed' => true])->assertOk()->assertJson(['id' => $id, 'honoraryBannerDismissed' => true]);
        $this->assertFalse($c->get("/matters/$id/overview")->json('honoraryBanner'));
        // Após sete dias o banner volta a aparecer.
        AuditLog::admin()->where('tenantId', $t['tenant']->id)->where('action', 'matter.honorary_banner.dismiss')->update(['createdAt' => Carbon::now()->subDays(8)]);
        $this->assertTrue($c->get("/matters/$id/overview")->json('honoraryBanner'));

        $pdf = $c->get("/matters/$id/report");
        $pdf->assertOk();
        $this->assertSame('application/pdf', $pdf->headers->get('Content-Type'));
        $this->assertStringContainsString('%PDF', $pdf->getContent());
        Http::assertSent(static function ($request) {
            $data = $request->data();

            return str_ends_with($request->url(), '/v1/reports/pdf') && $data['subtitle'] === 'Judicial' && $data['blocks'][0]['kind'] === 'record' && $data['blocks'][0]['items'][0] === ['Tipo', 'Judicial'];
        });
        $x = $c->get('/matters/export?filters='.urlencode(json_encode(['status' => 'ALL'])));
        $x->assertOk();
        $this->assertStringContainsString('spreadsheetml', $x->headers->get('Content-Type'));
        $this->assertStringContainsString('processos-', $x->headers->get('Content-Disposition'));
        $path = tempnam(sys_get_temp_dir(), 'xlsx');
        file_put_contents($path, $x->getContent());
        $sheet = IOFactory::load($path)->getActiveSheet();
        unlink($path);
        $this->assertSame('Processos', $sheet->getTitle());
        $this->assertSame('Título', $sheet->getCell('A1')->getValue());
        $this->assertSame($matter['title'], $sheet->getCell('A2')->getValue());
        $this->assertSame('Judicial', $sheet->getCell('B2')->getValue());
        $this->assertSame('1º Grau', $sheet->getCell('D2')->getValue());
        $this->assertSame(self::VALID_CNJ, $sheet->getCell('E2')->getValue());
        $this->assertSame('0001', $sheet->getCell('G2')->getValue());

        foreach (['FICHA', 'LISTA', 'RESUMO'] as $kind) {
            $c->get("/matters/print?kind=$kind")->assertOk();
        }
        $parties = $c->get("/matters/$id/parties/export");
        $parties->assertOk();
        $this->assertStringContainsString('spreadsheetml', $parties->headers->get('Content-Type'));
        // Contrato do filtro textual: objetos e valores repetidos são recusados.
        foreach (['/matters/export?sort[x]=a', '/matters/print?sort=a&sort=b', '/matters/export?filters=invalido', '/matters/export?filters='.urlencode('[1]')] as $path) {
            $c->get($path)->assertStatus(422);
        }
        $c->get('/matters/export?sort=title:asc')->assertOk();
    }

    public function test_super_admin_importa_serie_de_indice(): void
    {
        $sa = $this->createSuperAdmin();
        $code = 'TJMG';
        $res = $sa['client']->post('/superadmin/economic-indexes/import', ['csv' => "indice;competencia;valor\n$code;2024-01;1,2345\n$code;02/2024;1.2400\n$code;13-2024;1"]);
        $res->assertOk();
        $this->assertSame(2, $res->json('imported'));
        $this->assertCount(1, $res->json('errors'));
        $this->assertSame([$code], $res->json('codes'));
        $this->assertSame('1.2345', EconomicIndexValue::admin()->where('indexCode', $code)->where('month', '2024-01-01')->first()->value);
        $list = $sa['client']->get('/superadmin/economic-indexes');
        $list->assertOk();
        $this->assertGreaterThanOrEqual(2, collect($list->json())->firstWhere('code', $code)['count']);
        $sa['client']->post('/superadmin/economic-indexes/import', ['csv' => "x;y\n"])->assertStatus(422)->assertJsonPath('error.code', 'INDEX_IMPORT_INVALID');
        $sa['client']->post('/superadmin/economic-indexes/import', ['csv' => '   '])->assertStatus(422)->assertJsonPath('error.details.fieldErrors.0.path', 'file');
        $upload = $sa['client']->upload('/superadmin/economic-indexes/import', 'file', "$code;2024-03;1,30\n", 'serie.csv');
        $upload->assertOk();
        $this->assertSame(1, $upload->json('imported'));
        $t = $this->createTenantWithOwner();
        $t['client']->get('/superadmin/economic-indexes')->assertStatus(404);
    }

    public function test_partes_com_polo_do_cadastro_e_equipe_como_responsavel(): void
    {
        $owner = $this->createTenantWithOwner();
        $tenantId = $owner['tenant']->id;
        $lawyer = $this->addMember($tenantId, 'AUTONOMOUS_LAWYER');
        $outsider = $this->addMember($tenantId, 'AUTONOMOUS_LAWYER');
        $team = Team::admin()->create(['tenantId' => $tenantId, 'name' => 'Equipe '.self::uid()]);
        $client = $this->contact($owner);
        // Qualificação sem polo conhecido: o polo vem do cadastro (cliente no polo passivo).
        $role = StakeholderRole::admin()->create(['tenantId' => $tenantId, 'name' => 'Interessado '.self::uid()]);
        $parties = [
            ['contactId' => $client->id, 'roleId' => $role->id, 'pole' => 'PASSIVE', 'isClient' => true, 'isMainClient' => true],
            ['contactName' => 'Requerente '.self::uid(), 'roleName' => 'Requerente', 'pole' => 'ACTIVE', 'isClient' => false],
        ];
        $body = ['type' => 'CASE', 'title' => 'Requerente x Cliente', 'parties' => $parties, 'responsibleTeamId' => $team->id, 'visibility' => 'PRIVATE'];

        // Equipe sem membros não responde pelo processo; sem usuário nem equipe, o responsável é obrigatório.
        $owner['client']->post('/matters', $body)->assertStatus(422)->assertJsonPath('error.details.fieldErrors.0.path', 'responsibleId');
        $missing = $owner['client']->post('/matters', ['responsibleTeamId' => null] + $body);
        $missing->assertStatus(422);
        $this->assertContains(['path' => 'responsibleId', 'message' => 'Selecione o responsável'], $missing->json('error.details.fieldErrors'));
        TeamMember::admin()->create(['tenantId' => $tenantId, 'teamId' => $team->id, 'userId' => $lawyer['user']->id]);

        $res = $owner['client']->post('/matters', $body);
        $this->assertSame(201, $res->getStatusCode(), $res->getContent());
        $matter = $res->json();
        $this->assertNull($matter['responsibleId']);
        $this->assertSame($team->id, $matter['responsibleTeamId']);
        $this->assertSame(['id' => $team->id, 'name' => $team->name], $matter['responsibleTeam']);
        $this->assertSame("Equipe {$team->name}", $matter['responsibleName']);
        $poles = array_column($matter['parties'], 'pole', 'isClient');
        $this->assertSame(['PASSIVE', 'ACTIVE'], [$poles[1], $poles[0]]);
        $this->assertSame('PASSIVE', MatterParty::admin()->where('matterId', $matter['id'])->where('isClient', true)->value('pole'));

        // A equipe responsável vê e edita o processo privado; quem é de fora, não.
        $seen = $lawyer['client']->get("/matters/{$matter['id']}");
        $seen->assertOk();
        $this->assertTrue($seen->json('permissions.canEdit'));
        $outsider['client']->get("/matters/{$matter['id']}")->assertStatus(404);
        // O filtro por responsável traz os processos das equipes da pessoa.
        $this->assertContains($matter['id'], self::ids($lawyer['client']->post('/matters/search', ['responsibleIds' => [$lawyer['user']->id]])->json('items')));
        $this->assertNotContains($matter['id'], self::ids($owner['client']->post('/matters/search', ['responsibleIds' => [$owner['user']->id]])->json('items')));

        // A equipe não pode ser excluída enquanto responder por processo ativo.
        $owner['client']->del("/office/teams/{$team->id}")->assertStatus(422)->assertJsonPath('error.code', 'TEAM_HAS_ACTIVE_MATTERS');

        // Voltar para um usuário limpa a equipe; a edição de parte pelo detalhe mantém o polo escolhido.
        $updated = $owner['client']->put("/matters/{$matter['id']}", ['responsibleId' => $owner['user']->id] + $body);
        $this->assertSame(200, $updated->getStatusCode(), $updated->getContent());
        $this->assertSame($owner['user']->id, $updated->json('responsibleId'));
        $this->assertNull($updated->json('responsibleTeamId'));
        $party = collect($updated->json('parties'))->firstWhere('isClient', true);
        $edited = $owner['client']->put("/matters/{$matter['id']}/parties/{$party['id']}", ['contactId' => $client->id, 'roleId' => $role->id, 'isClient' => true, 'isMainClient' => true]);
        $edited->assertOk();
        $this->assertSame('PASSIVE', collect($edited->json())->firstWhere('isClient', true)['pole']);
        $owner['client']->del("/office/teams/{$team->id}")->assertStatus(204);
    }
}
