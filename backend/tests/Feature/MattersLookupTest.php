<?php

namespace Tests\Feature;

use App\Models\Contact;
use App\Models\Court;
use App\Models\FeatureFlag;
use App\Models\LawsuitMonitor;
use App\Models\Matter;
use App\Models\StakeholderRole;
use App\Models\Tenant;
use App\Modules\Matters\CourtDataProvider;
use Illuminate\Support\Carbon;
use Tests\TestCase;

/** Porte de apps/api/test/matter-lookup.api.test.ts. */
class MattersLookupTest extends TestCase
{
    private const CNJ = '1000123-64.2026.8.26.0100';

    private const FOUND = [
        'cnjNumber' => '10001236420268260100', 'courtCode' => 'TJSP', 'instance' => 'SECOND', 'title' => 'Maria x Empresa',
        'courtBranch' => '2ª Vara Cível', 'courtForum' => 'Foro Central', 'actionType' => 'Ação de cobrança', 'subject' => 'Contrato',
        'claimValue' => '15000', 'distributedAt' => '2026-10-15',
        'parties' => [['name' => 'Maria localizada', 'role' => 'Autor', 'pole' => 'ACTIVE'], ['name' => 'Empresa localizada', 'role' => 'Réu', 'pole' => 'PASSIVE']],
    ];

    private function fakeCourt(?array $found): object
    {
        $fake = new class($found) implements CourtDataProvider
        {
            public string $name = 'fake';

            public array $calls = [];

            public function __construct(public ?array $found) {}

            public function searchByCnj(string $cnjNumber, ?string $courtCode = null, ?array $options = null): ?array
            {
                $this->calls[] = [$cnjNumber, $courtCode];

                return $this->found;
            }

            public function searchByOab(string $oabNumber, string $oabUf, ?string $courtCode = null, ?Carbon $since = null, ?array $options = null): array
            {
                return [];
            }

            public function fetchMovements(string $cnjNumber, ?string $courtCode = null, ?Carbon $since = null, ?array $options = null): array
            {
                return [];
            }
        };
        $this->app->instance(CourtDataProvider::class, $fake);

        return $fake;
    }

    public function test_consulta_o_provedor_resolve_tribunal_e_partes_sem_criar_cadastros(): void
    {
        $owner = $this->createTenantWithOwner();
        $other = $this->createTenantWithOwner();
        $tenantId = $owner['tenant']->id;
        $court = Court::admin()->firstOrCreate(['code' => 'TJSP'], ['name' => 'Tribunal TJSP', 'kind' => 'JUSTICA_ESTADUAL']);
        $contact = Contact::admin()->create(['tenantId' => $tenantId, 'name' => 'Maria localizada', 'kind' => 'PERSON', 'isClient' => true, 'createdById' => $owner['user']->id]);
        Contact::admin()->create(['tenantId' => $other['tenant']->id, 'name' => 'Empresa localizada', 'kind' => 'PERSON', 'isClient' => true, 'createdById' => $other['user']->id]);
        StakeholderRole::admin()->create(['tenantId' => $tenantId, 'name' => 'Autor']);
        StakeholderRole::admin()->create(['tenantId' => $tenantId, 'name' => 'Réu']);
        $fake = $this->fakeCourt(self::FOUND);

        $result = $owner['client']->post('/matters/lookup', ['cnjNumber' => self::CNJ]);
        $this->assertSame(200, $result->getStatusCode(), $result->getContent());
        $this->assertSame([[self::FOUND['cnjNumber'], null]], $fake->calls);
        $body = $result->json();
        $this->assertSame(self::FOUND['cnjNumber'], $body['cnjNumber']);
        $this->assertSame(['id' => $court->id, 'code' => 'TJSP', 'name' => $court->name], $body['court']);
        $this->assertSame('SECOND', $body['instance']);
        // Juízo no formato do app: vara e foro num campo só, com a capital do Foro Central pela UF do número (CourtNames).
        $this->assertSame('2ª Vara Cível de São Paulo/SP', $body['courtDivision']);
        $this->assertSame('15000.00', $body['claimValue']);
        $this->assertSame('2026-10-15', $body['distributedAt']);
        $this->assertSame('Ação de cobrança', $body['actionType']);
        $this->assertSame('Contrato', $body['subject']);
        $this->assertSame([$contact->id, 'Maria localizada', 'Autor', true], [$body['parties'][0]['contactId'], $body['parties'][0]['contactName'], $body['parties'][0]['roleName'], $body['parties'][0]['isClient']]);
        $this->assertSame('Autor', StakeholderRole::admin()->find($body['parties'][0]['roleId'])->name);
        $this->assertSame([null, 'Empresa localizada', 'Réu', false], [$body['parties'][1]['contactId'], $body['parties'][1]['contactName'], $body['parties'][1]['roleName'], $body['parties'][1]['isClient']]);
        $this->assertSame('Réu', StakeholderRole::admin()->find($body['parties'][1]['roleId'])->name);
        // O polo de cada parte acompanha a busca (do tribunal ou, na falta, da qualificação).
        $this->assertSame(['ACTIVE', 'PASSIVE'], array_column($body['parties'], 'pole'));
        $this->assertSame(1, Contact::admin()->where('tenantId', $tenantId)->count());
        $this->assertSame(0, Matter::admin()->where('tenantId', $tenantId)->count());
        $this->assertSame(0, LawsuitMonitor::admin()->where('tenantId', $tenantId)->count());
    }

    public function test_recusa_numero_invalido_e_trata_ausencia_ou_outro_processo(): void
    {
        ['client' => $c] = $this->createTenantWithOwner();
        $fake = $this->fakeCourt(null);
        $c->post('/matters/lookup', ['cnjNumber' => '123'])->assertStatus(422);
        $this->assertSame([], $fake->calls);
        $c->post('/matters/lookup', ['cnjNumber' => self::CNJ])->assertStatus(404);
        $fake->found = ['cnjNumber' => 'outro processo'] + self::FOUND;
        $c->post('/matters/lookup', ['cnjNumber' => self::CNJ])->assertStatus(502);
        // Tribunal informado inexistente.
        $c->post('/matters/lookup', ['cnjNumber' => self::CNJ, 'courtId' => 'inexistente'])->assertStatus(422)->assertJsonPath('error.details.fieldErrors.0.path', 'courtId');
        // Valor inválido da fonte não preenche; instância desconhecida também não.
        $fake->found = ['claimValue' => 'abc', 'instance' => 'OUTRA', 'distributedAt' => '2026-13-45', 'parties' => [['name' => '  ', 'role' => 'Autor', 'pole' => 'ACTIVE']]] + self::FOUND;
        $partial = $c->post('/matters/lookup', ['cnjNumber' => self::CNJ]);
        $partial->assertOk();
        $this->assertNull($partial->json('claimValue'));
        $this->assertNull($partial->json('instance'));
        $this->assertNull($partial->json('distributedAt'));
        $this->assertSame([], $partial->json('parties'));
    }

    public function test_respeita_o_bloqueio_da_busca_automatica_e_o_somente_leitura(): void
    {
        ['client' => $c, 'tenant' => $tenant] = $this->createTenantWithOwner();
        $flag = FeatureFlag::admin()->find('lawsuitSearch');
        $overrides = $flag && is_array($flag->tenantOverrides) ? $flag->tenantOverrides : [];
        $overrides[$tenant->id] = false;
        FeatureFlag::upsertOne(['key' => 'lawsuitSearch'], ['enabledGlobal' => true, 'tenantOverrides' => $overrides], ['tenantOverrides' => $overrides], 'admin');
        $fake = $this->fakeCourt(self::FOUND);
        $c->post('/matters/lookup', ['cnjNumber' => self::CNJ])->assertStatus(403)->assertJsonPath('error.code', 'FEATURE_DISABLED');
        $this->assertSame([], $fake->calls);
        Tenant::admin()->where('id', $tenant->id)->update(['status' => 'SUSPENDED']);
        $c->post('/matters/lookup', ['cnjNumber' => self::CNJ])->assertStatus(403);
    }
}
