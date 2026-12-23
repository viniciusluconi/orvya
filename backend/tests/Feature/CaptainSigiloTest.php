<?php

namespace Tests\Feature;

use App\Core\Context\Ctx;
use App\Core\Services\SettingsService;
use App\Core\Services\StorageService;
use App\Models\Activity;
use App\Models\CaptainChat;
use App\Models\CaptainPublicationTriage;
use App\Models\CaptainRun;
use App\Models\Comment;
use App\Models\Consultation;
use App\Models\Contact;
use App\Models\DebtCalculation;
use App\Models\DebtCalculationResult;
use App\Models\Document;
use App\Models\FinancialAccount;
use App\Models\FinancialCategory;
use App\Models\FinancialEntry;
use App\Models\Folder;
use App\Models\Matter;
use App\Models\MatterInstance;
use App\Models\Membership;
use App\Models\OdsignConnection;
use App\Models\OdsignEnvelope;
use App\Models\Publication;
use App\Models\StakeholderRole;
use App\Modules\Captain\Office\FakeOfficeLlm;
use App\Modules\Captain\Office\OfficeContext;
use App\Modules\Captain\Office\OfficeLlm;
use App\Modules\Captain\Office\OfficeLlmClient;
use App\Modules\Captain\Office\OfficePolicy;
use App\Modules\Captain\Office\OfficeTasks;
use App\Modules\Publications\PublicationLink;
use App\Modules\Trash\TrashService;
use Illuminate\Support\Carbon;
use Tests\ApiClient;
use Tests\TestCase;

/**
 * O que o Assistente lê do escritório: nada de processo em segredo de justiça chega ao modelo, por nenhuma ferramenta
 * nem pela página aberta, também com o processo na lixeira; processo restrito não aparece para quem não o vê.
 */
class CaptainSigiloTest extends TestCase
{
    use AsaasFixtures;

    private const CNJ = '00012345620268160001';

    private FakeOfficeLlm $llm;

    protected function setUp(): void
    {
        parent::setUp();
        $this->llm = new FakeOfficeLlm;
        $this->app->instance(OfficeLlm::class, $this->llm);
        config(['orvya.captain.anthropic_key' => 'sk-ant-plataforma-'.str_repeat('x', 20)]);
        $sa = $this->createSuperAdmin();
        $sa['client']->put('/superadmin/captain/offices/policy', ['enabled' => true])->assertOk();
    }

    protected function tearDown(): void
    {
        app(SettingsService::class)->remove(OfficePolicy::KEY);
        parent::tearDown();
    }

    /** @param array<string, mixed> $t @param array<string, mixed> $data */
    private static function matter(array $t, string $title, array $data = []): Matter
    {
        return Matter::admin()->create($data + ['tenantId' => $t['tenant']->id, 'type' => 'LAWSUIT', 'title' => $title, 'visibility' => 'PUBLIC', 'responsibleId' => $t['user']->id, 'createdById' => $t['user']->id]);
    }

    /** @param array<string, mixed> $t */
    private static function calculation(array $t, string $description, ?string $matterId): DebtCalculation
    {
        return DebtCalculation::admin()->create(['tenantId' => $t['tenant']->id, 'matterId' => $matterId, 'description' => $description, 'createdById' => $t['user']->id, 'updateDate' => '2026-11-01',
            'indexCode' => 'NONE', 'interestRule' => ['kind' => 'NONE'], 'penalty' => ['kind' => 'NONE'], 'attorneyFee' => ['kind' => 'NONE']]);
    }

    /** @param array<string, mixed> $t @param array<string, mixed> $data */
    private static function entry(array $t, string $description, array $data = []): FinancialEntry
    {
        return FinancialEntry::admin()->create($data + ['tenantId' => $t['tenant']->id, 'direction' => 'IN', 'kind' => 'STANDALONE', 'dueDate' => self::todaySP(), 'description' => $description, 'value' => '900.00',
            'categoryId' => FinancialCategory::admin()->where('tenantId', $t['tenant']->id)->where('allowsEntries', true)->firstOrFail()->id,
            'accountId' => FinancialAccount::admin()->where('tenantId', $t['tenant']->id)->where('isDefault', true)->firstOrFail()->id, 'createdById' => $t['user']->id]);
    }

    /**
     * Roda as ferramentas pelo Copilot e devolve o resultado de cada uma, como o modelo recebe.
     *
     * @param  list<array{0: string, 1: array<string, mixed>}>  $tools
     * @return list<mixed>
     */
    private function ask(ApiClient $client, array $tools): array
    {
        $from = count($this->llm->toolResults);
        $this->llm->script = [['tools' => $tools, 'text' => 'ok']];
        $client->post('/captain/copilot', ['message' => 'Consulte'])->assertOk();

        return array_column(array_slice($this->llm->toolResults, $from), 'result');
    }

    /** O que o modelo recebeu com a página aberta no chat. */
    private function page(ApiClient $client, string $path): string
    {
        $this->llm->script = [['text' => 'ok']];
        $client->post('/captain/chat/messages', ['content' => 'O que é isto?', 'page' => ['path' => $path]])->assertOk()->streamedContent();

        return (string) json_encode(end($this->llm->calls)['messages'], JSON_UNESCAPED_UNICODE);
    }

    private static function text(mixed $data): string
    {
        return (string) json_encode($data, JSON_UNESCAPED_UNICODE);
    }

    public function test_calculos_de_processo_em_segredo_ficam_fora(): void
    {
        $t = $this->createTenantWithOwner();
        $this->setPlanFunctions($t['tenant']->id, []);
        $secret = self::matter($t, 'Guarda reservada', ['judicialSecrecy' => true]);
        $open = self::matter($t, 'Cobrança comum');
        $hidden = self::calculation($t, 'Alimentos atrasados da guarda', $secret->id);
        $shown = self::calculation($t, 'Dívida comum', $open->id);

        [$list, $byMatter, $one, $ok] = $this->ask($t['client'], [['listar_calculos', []], ['listar_calculos', ['processoId' => $secret->id]], ['ver_calculo', ['id' => $hidden->id]], ['ver_calculo', ['id' => $shown->id]]]);

        $this->assertStringContainsString('Dívida comum', self::text($list));
        $this->assertStringNotContainsString('guarda', mb_strtolower(self::text([$list, $byMatter, $one])));
        $this->assertSame(OfficeContext::SECRECY, $one['erro'] ?? null);
        $this->assertSame('Cobrança comum', $ok['processo']);
    }

    public function test_lancamento_de_processo_em_segredo_vai_sem_a_descricao(): void
    {
        $t = $this->office();
        $secret = self::matter($t, 'Guarda reservada', ['judicialSecrecy' => true]);
        self::entry($t, 'Honorários da guarda de Ana', ['matterId' => $secret->id, 'value' => '5000.00']);
        self::entry($t, 'Consultoria mensal', ['value' => '900.00']);

        [$r] = $this->ask($t['client'], [['resumo_financeiro', []]]);

        $this->assertStringNotContainsString('guarda', mb_strtolower(self::text($r)));
        // O valor continua na conta e na lista: só o texto, que identifica o caso, fica de fora.
        $this->assertEquals(5900, $r['aReceber']['emAberto']);
        $this->assertEquals([5000, 900], array_column($r['maioresEmAberto'], 'valor'));
        $this->assertSame(['Lançamento de processo em segredo de justiça', 'Consultoria mensal'], array_column($r['maioresEmAberto'], 'descricao'));
    }

    public function test_tarifa_de_cobranca_de_processo_em_segredo_nao_leva_a_descricao(): void
    {
        $t = $this->office();
        $secret = self::matter($t, 'Guarda reservada', ['judicialSecrecy' => true]);
        self::entry($t, 'Honorários da guarda de Ana', ['matterId' => $secret->id, 'settled' => true, 'chargeExternalId' => 'pay_sigilo']);
        $fee = self::entry($t, 'Tarifa Asaas — Honorários da guarda de Ana', ['direction' => 'OUT', 'documentNumber' => 'asaas-fee:pay_sigilo']);

        [$r] = $this->ask($t['client'], [['resumo_financeiro', []]]);

        $this->assertStringNotContainsString('guarda', mb_strtolower(self::text($r)));
        $this->assertStringNotContainsString('guarda', mb_strtolower($this->page($t['client'], "/app/financial/entries?entry={$fee->id}")));
    }

    public function test_cobranca_de_processo_em_segredo_vai_sem_a_descricao(): void
    {
        $t = $this->tenantWithCharge();
        $this->giveDocument($t);
        $this->connectSimulated($t);
        $secret = self::matter($t, 'Guarda reservada', ['judicialSecrecy' => true]);
        FinancialEntry::admin()->where('id', $t['entry']->id)->update(['matterId' => $secret->id, 'description' => 'Honorários da guarda de Ana']);
        $t['client']->post("/financial/entries/{$t['entry']->id}/charge", ['billingType' => 'BOLETO'])->assertSuccessful();
        $id = FinancialEntry::admin()->findOrFail($t['entry']->id)->chargeExternalId;
        $this->assertNotNull($id);

        [$list, $one, $contact] = $this->ask($t['client'], [
            ['buscar_cobrancas', ['conta' => $t['account']->id]], ['ver_cobranca', ['conta' => $t['account']->id, 'id' => $id]], ['cobrancas_do_contato', ['contatoId' => $t['contact']->id]],
        ]);

        $this->assertSame($id, $list['itens'][0]['id']);
        $this->assertSame($id, $one['id']);
        $this->assertStringNotContainsString('da guarda', mb_strtolower(self::text([$list, $one, $contact])));
        $this->assertSame('Lançamento de processo em segredo de justiça', $one['descricao']);
    }

    public function test_item_solto_de_processo_em_segredo_excluido_fica_fora(): void
    {
        $t = $this->createTenantWithOwner();
        $tid = $t['tenant']->id;
        $u = $t['user']->id;
        $secret = self::matter($t, 'Guarda reservada', ['judicialSecrecy' => true]);
        $client = Contact::admin()->create(['tenantId' => $tid, 'kind' => 'PERSON', 'name' => 'Ana', 'isClient' => true, 'createdById' => $u]);
        $task = Activity::admin()->create(['tenantId' => $tid, 'type' => 'TASK', 'title' => 'Estudo social da guarda', 'dueDate' => self::addDays(self::todaySP(), 2), 'matterId' => $secret->id, 'responsibleId' => $u, 'createdById' => $u]);
        $doc = Document::admin()->create(['tenantId' => $tid, 'kind' => 'STANDARD', 'description' => 'Laudo da guarda', 'contentHtml' => '<p>Laudo da guarda</p>', 'matterId' => $secret->id, 'responsibleId' => $u, 'createdById' => $u]);
        $cons = Consultation::admin()->create(['tenantId' => $tid, 'subject' => 'Atendimento da guarda', 'clientIds' => [$client->id], 'matterId' => $secret->id, 'responsibleId' => $u, 'createdById' => $u]);
        $t['client']->del("/matters/{$secret->id}")->assertStatus(204);

        // Solto, o item continua visível a quem o via, mas guarda de que processo veio.
        $t['client']->get("/documents/{$doc->id}")->assertOk();
        $this->assertSame([$secret->id, $secret->id, $secret->id], [Activity::admin()->findOrFail($task->id)->restrictedMatterId, Document::admin()->findOrFail($doc->id)->restrictedMatterId, Consultation::admin()->findOrFail($cons->id)->restrictedMatterId]);

        $r = $this->ask($t['client'], [['buscar_atividades', []], ['ver_atividade', ['id' => $task->id]], ['buscar_documentos', []], ['ver_documento', ['id' => $doc->id]]]);
        $this->assertStringNotContainsString('guarda', mb_strtolower(self::text($r)));
        $this->assertSame([OfficeContext::SECRECY, OfficeContext::SECRECY], [$r[1]['erro'] ?? null, $r[3]['erro'] ?? null]);
        $this->assertSame([], $t['client']->get('/captain/chat/mentions?q=guarda')->assertOk()->json());
        foreach (["/app/workspace?activity={$task->id}", "/app/documents/{$doc->id}/edit", "/app/consultations/{$cons->id}"] as $path) {
            $this->assertStringNotContainsString('da guarda', $this->page($t['client'], $path), $path);
        }
        // A alteração pelo chat também não o abre.
        $this->llm->script = [['tools' => [['mudar_situacao_atividade', ['id' => $task->id, 'situacao' => 'concluida']]], 'text' => 'ok']];
        $chat = $t['client']->post('/captain/chat/messages', ['content' => 'Conclua a tarefa'])->assertOk()->streamedContent();
        $this->assertStringNotContainsString('da guarda', (string) $chat);

        // Restaurado, tudo volta para o processo.
        $t['client']->post("/trash/MATTER/{$secret->id}/restore")->assertSuccessful();
        $this->assertSame([$secret->id, null], [Document::admin()->findOrFail($doc->id)->matterId, Document::admin()->findOrFail($doc->id)->restrictedMatterId]);
    }

    public function test_comando_marca_o_que_foi_solto_antes_da_correcao_e_por_padrao_so_simula(): void
    {
        $t = $this->createTenantWithOwner();
        $u = $t['user']->id;
        $secret = self::matter($t, 'Guarda reservada', ['judicialSecrecy' => true]);
        $make = static fn (string $description) => Document::admin()->create(['tenantId' => $t['tenant']->id, 'kind' => 'LINK', 'description' => $description, 'url' => 'https://example.com', 'matterId' => $secret->id, 'responsibleId' => $u, 'createdById' => $u]);
        [$loose, $relinked] = [$make('Solto'), $make('Já em outro processo')];
        $t['client']->del("/matters/{$secret->id}")->assertStatus(204);
        // Como a exclusão deixava antes: sem a marca. Um deles alguém já ligou a outro processo.
        Document::admin()->whereIn('id', [$loose->id, $relinked->id])->update(['restrictedMatterId' => null]);
        Document::admin()->where('id', $relinked->id)->update(['matterId' => self::matter($t, 'Outro')->id]);

        $this->artisan('orvya:segredo-na-lixeira', ['--escritorio' => $t['tenant']->id])->expectsOutputToContain('Simulação: itens a marcar: 1 ·')->assertExitCode(0);
        $this->assertNull(Document::admin()->findOrFail($loose->id)->restrictedMatterId);
        $this->artisan('orvya:segredo-na-lixeira', ['--escritorio' => $t['tenant']->id, '--executar' => true])->assertExitCode(0);
        $this->assertSame([$secret->id, null], [Document::admin()->findOrFail($loose->id)->restrictedMatterId, Document::admin()->findOrFail($relinked->id)->restrictedMatterId]);
    }

    public function test_atendimento_solto_de_processo_publico_em_segredo_ainda_vira_processo(): void
    {
        $t = $this->createTenantWithOwner();
        $u = $t['user']->id;
        $client = Contact::admin()->create(['tenantId' => $t['tenant']->id, 'kind' => 'PERSON', 'name' => 'Ana '.self::uid(), 'isClient' => true, 'createdById' => $u]);
        $secret = self::matter($t, 'Guarda reservada', ['judicialSecrecy' => true]);
        $cons = Consultation::admin()->create(['tenantId' => $t['tenant']->id, 'subject' => 'Atendimento', 'clientIds' => [$client->id], 'matterId' => $secret->id, 'responsibleId' => $u, 'createdById' => $u]);
        $t['client']->del("/matters/{$secret->id}")->assertStatus(204);

        $role = StakeholderRole::admin()->create(['tenantId' => $t['tenant']->id, 'name' => 'Autor']);
        $new = $t['client']->post('/matters', ['type' => 'CASE', 'title' => 'Novo caso', 'responsibleId' => $u, 'visibility' => 'PUBLIC', 'fromConsultationId' => $cons->id, 'parties' => [['contactId' => $client->id, 'roleId' => $role->id, 'isClient' => true]]]);
        $new->assertStatus(201);
        $this->assertSame($new->json('id'), Consultation::admin()->findOrFail($cons->id)->matterId);
    }

    public function test_item_do_atendimento_de_processo_em_segredo_fica_fora(): void
    {
        $t = $this->createTenantWithOwner();
        $tid = $t['tenant']->id;
        $u = $t['user']->id;
        $secret = self::matter($t, 'Guarda reservada', ['judicialSecrecy' => true]);
        $cons = Consultation::admin()->create(['tenantId' => $tid, 'subject' => 'Atendimento da guarda', 'clientIds' => [], 'matterId' => $secret->id, 'responsibleId' => $u, 'createdById' => $u]);
        $deadline = Activity::admin()->create(['tenantId' => $tid, 'type' => 'DEADLINE', 'title' => 'Prazo da guarda', 'dueDate' => self::addDays(self::todaySP(), 2), 'consultationId' => $cons->id, 'responsibleId' => $u, 'createdById' => $u]);
        $doc = Document::admin()->create(['tenantId' => $tid, 'kind' => 'STANDARD', 'description' => 'Relato da guarda', 'contentHtml' => '<p>Relato da guarda</p>', 'consultationId' => $cons->id, 'responsibleId' => $u, 'createdById' => $u]);

        $r = $this->ask($t['client'], [['listar_prazos', []], ['buscar_atividades', []], ['ver_atividade', ['id' => $deadline->id]], ['buscar_documentos', []], ['ver_documento', ['id' => $doc->id]]]);

        $this->assertStringNotContainsString('guarda', mb_strtolower(self::text($r)));
        $this->assertSame([], $t['client']->get('/captain/chat/mentions?q=guarda')->assertOk()->json());
        $this->assertStringNotContainsString('Prazo da guarda', $this->page($t['client'], "/app/calendar?activity={$deadline->id}"));
    }

    public function test_publicacao_de_processo_em_segredo_fica_fora_mesmo_com_ele_na_lixeira(): void
    {
        $t = $this->createTenantWithOwner();
        $tid = $t['tenant']->id;
        $secret = self::matter($t, 'Guarda reservada', ['judicialSecrecy' => true, 'cnjNumber' => self::CNJ]);
        $make = static fn (array $data) => Publication::admin()->create($data + ['tenantId' => $tid, 'source' => 'DJEN', 'publishedAt' => Carbon::now()->subDay(), 'content' => 'Intimação sobre a guarda da menor.', 'cnjNumber' => self::CNJ, 'status' => 'RECEIVED']);
        $linked = $make(['matterId' => $secret->id]);
        $t['client']->del("/matters/{$secret->id}")->assertStatus(204);
        // Chegou com o processo já na lixeira: não é vinculada, mas o número é o dele.
        $loose = $make([]);

        foreach ([$linked, $loose] as $p) {
            [$list, $one] = $this->ask($t['client'], [['listar_publicacoes', []], ['ver_publicacao', ['id' => $p->id]]]);
            $this->assertStringNotContainsString('guarda', mb_strtolower(self::text([$list, $one])));
            $this->assertSame(OfficeContext::SECRECY, $one['erro'] ?? null);
            $calls = count($this->llm->calls);
            $t['client']->post("/captain/tasks/publications/{$p->id}", [])->assertStatus(422)->assertJsonPath('error.code', 'CAPTAIN_SECRECY');
            $this->assertSame('SKIPPED', Ctx::runAsTenant($tid, static fn () => app(OfficeTasks::class)->autoTriage(Publication::query()->findOrFail($p->id))));
            $this->assertCount($calls, $this->llm->calls, 'A triagem automática não pode mandar o texto ao modelo.');
            $this->assertStringNotContainsString(Carbon::now()->subDay()->format('d/m/Y').'»', $this->page($t['client'], "/app/publications/{$p->id}"));
        }
        $this->assertSame(2, CaptainPublicationTriage::admin()->where('tenantId', $tid)->where('status', 'SKIPPED')->count());
        $this->assertSame([], $t['client']->get('/captain/chat/mentions?q=guarda')->assertOk()->json());
    }

    public function test_envelope_de_processo_em_segredo_fica_fora_mesmo_sem_acesso_ao_processo(): void
    {
        $t = $this->createTenantWithOwner();
        $tid = $t['tenant']->id;
        $this->setPlanFunctions($tid, ['odsign' => true]);
        OdsignConnection::admin()->create(['tenantId' => $tid, 'status' => 'DISCONNECTED']);
        $member = $this->addMember($tid, 'AUTONOMOUS_LAWYER');
        $private = self::matter($t, 'Guarda reservada', ['judicialSecrecy' => true, 'visibility' => 'PRIVATE']);
        $trashed = self::matter($t, 'Outra guarda', ['judicialSecrecy' => true, 'deletedAt' => Carbon::now()]);
        $make = static fn (string $subject, ?string $matterId) => OdsignEnvelope::admin()->create(['tenantId' => $tid, 'odsignId' => 'env-'.self::uid(), 'subject' => $subject, 'status' => 'completed', 'origin' => 'ORVYA', 'recipientsText' => 'Ana', 'recipients' => [], 'matterId' => $matterId]);
        $envelopes = [$make('Acordo da guarda', $private->id), $make('Termo da guarda', $trashed->id)];
        $make('Contrato comum', null);

        [$list, $a, $b] = $this->ask($member['client'], [['buscar_envelopes', ['periodo' => 'tudo']], ['ver_envelope', ['id' => $envelopes[0]->id]], ['ver_envelope', ['id' => $envelopes[1]->id]]]);

        $this->assertSame(['Contrato comum'], array_column($list['itens'] ?? [], 'assunto'));
        $this->assertStringNotContainsString('guarda', mb_strtolower(self::text([$list, $a, $b])));
        $this->assertStringNotContainsString('da guarda', $this->page($member['client'], "/app/odsign/envelopes/{$envelopes[1]->id}"));
    }

    public function test_processo_em_segredo_com_publicacao_ou_envelope_fica_oculto_depois_dos_30_dias(): void
    {
        $t = $this->createTenantWithOwner();
        $tid = $t['tenant']->id;
        $old = Carbon::now()->subDays(31);
        $withPublication = self::matter($t, 'Guarda A', ['judicialSecrecy' => true, 'deletedAt' => $old]);
        $withEnvelope = self::matter($t, 'Guarda B', ['judicialSecrecy' => true, 'deletedAt' => $old]);
        $alone = self::matter($t, 'Guarda C', ['judicialSecrecy' => true, 'deletedAt' => $old]);
        $p = Publication::admin()->create(['tenantId' => $tid, 'source' => 'DJEN', 'publishedAt' => Carbon::now()->subDays(40), 'content' => 'Intimação sobre a guarda da menor.', 'status' => 'RECEIVED', 'matterId' => $withPublication->id]);
        $e = OdsignEnvelope::admin()->create(['tenantId' => $tid, 'odsignId' => 'env-'.self::uid(), 'subject' => 'Acordo da guarda', 'status' => 'completed', 'origin' => 'ORVYA', 'recipientsText' => '', 'recipients' => [], 'matterId' => $withEnvelope->id]);

        app(TrashService::class)->purge(Carbon::now(), $tid);

        // Sem o registro do processo, ninguém mais saberia que a publicação e o envelope são sigilosos.
        $this->assertSame($withEnvelope->id, OdsignEnvelope::admin()->findOrFail($e->id)->matterId);
        [$one] = $this->ask($t['client'], [['ver_publicacao', ['id' => $p->id]]]);
        $this->assertSame(OfficeContext::SECRECY, $one['erro'] ?? null);
        $this->assertNull(Matter::admin()->find($alone->id));
    }

    public function test_publicacao_de_processo_restrito_nao_mostra_titulo_nem_id_a_quem_nao_o_ve(): void
    {
        $t = $this->createTenantWithOwner();
        $member = $this->addMember($t['tenant']->id, 'AUTONOMOUS_LAWYER');
        $private = self::matter($t, 'Societário reservado', ['visibility' => 'PRIVATE']);
        $p = Publication::admin()->create(['tenantId' => $t['tenant']->id, 'source' => 'DJEN', 'publishedAt' => Carbon::now()->subDay(), 'content' => 'Vista às partes.', 'status' => 'RECEIVED', 'matterId' => $private->id]);

        [$seen] = $this->ask($t['client'], [['ver_publicacao', ['id' => $p->id]]]);
        $this->assertSame([$private->id, 'Societário reservado'], [$seen['processoId'], $seen['processo']]);

        [$hidden] = $this->ask($member['client'], [['ver_publicacao', ['id' => $p->id]]]);
        $this->assertSame('Vista às partes.', $hidden['texto']);
        $this->assertStringNotContainsString($private->id, self::text($hidden));
        $this->assertStringNotContainsString('Societário', self::text($hidden));
        $this->assertStringContainsString('sem acesso', $hidden['processo']);
    }

    public function test_atendimento_solto_que_virou_caso_comum_e_documento_religado_voltam_ao_assistente(): void
    {
        $t = $this->createTenantWithOwner();
        $tid = $t['tenant']->id;
        $u = $t['user']->id;
        $client = Contact::admin()->create(['tenantId' => $tid, 'kind' => 'PERSON', 'name' => 'Ana '.self::uid(), 'isClient' => true, 'createdById' => $u]);
        $secret = self::matter($t, 'Guarda reservada', ['judicialSecrecy' => true]);
        $cons = Consultation::admin()->create(['tenantId' => $tid, 'subject' => 'Atendimento', 'clientIds' => [$client->id], 'matterId' => $secret->id, 'responsibleId' => $u, 'createdById' => $u]);
        $doc = Document::admin()->create(['tenantId' => $tid, 'kind' => 'STANDARD', 'description' => 'Contrato social', 'contentHtml' => '<p>Cláusula primeira</p>', 'matterId' => $secret->id, 'responsibleId' => $u, 'createdById' => $u]);
        $t['client']->del("/matters/{$secret->id}")->assertStatus(204);

        $role = StakeholderRole::admin()->create(['tenantId' => $tid, 'name' => 'Autor']);
        $new = $t['client']->post('/matters', ['type' => 'CASE', 'title' => 'Novo caso', 'responsibleId' => $u, 'visibility' => 'PUBLIC', 'fromConsultationId' => $cons->id, 'parties' => [['contactId' => $client->id, 'roleId' => $role->id, 'isClient' => true]]])->assertStatus(201)->json('id');
        $deadline = Activity::admin()->create(['tenantId' => $tid, 'type' => 'DEADLINE', 'title' => 'Prazo do novo caso', 'dueDate' => self::addDays(self::todaySP(), 2), 'matterId' => $new, 'consultationId' => $cons->id, 'responsibleId' => $u, 'createdById' => $u]);
        $t['client']->put("/documents/{$doc->id}", ['matterId' => $new])->assertOk();

        // O vínculo atual vale sobre a origem, como na visibilidade: o que é do processo comum não some do Assistente.
        [$list, $matter, $one, $document] = $this->ask($t['client'], [['listar_prazos', []], ['ver_processo', ['id' => $new]], ['ver_atividade', ['id' => $deadline->id]], ['ver_documento', ['id' => $doc->id]]]);
        $this->assertStringContainsString('Prazo do novo caso', self::text($list));
        $this->assertStringContainsString('Prazo do novo caso', self::text($matter));
        $this->assertStringContainsString('Prazo do novo caso', self::text($one));
        $this->assertStringContainsString('Cláusula primeira', self::text($document));

        // Excluído e restaurado o caso novo, o que era dele volta a ele, mesmo guardando a origem anterior.
        $t['client']->del("/matters/$new")->assertStatus(204);
        $t['client']->post("/trash/MATTER/$new/restore")->assertSuccessful();
        $this->assertSame([$new, $new], [Document::admin()->findOrFail($doc->id)->matterId, Consultation::admin()->findOrFail($cons->id)->matterId]);
    }

    public function test_publicacao_com_o_numero_do_recurso_de_processo_em_segredo_fica_fora(): void
    {
        $t = $this->createTenantWithOwner();
        $tid = $t['tenant']->id;
        $secret = self::matter($t, 'Guarda reservada', ['judicialSecrecy' => true, 'cnjNumber' => self::CNJ]);
        $common = self::matter($t, 'Cobrança comum');
        $appeal = static fn (string $matterId, string $number) => MatterInstance::admin()->create(['tenantId' => $tid, 'matterId' => $matterId, 'kind' => 'APPEAL', 'instance' => 'SECOND', 'cnjNumber' => $number]);
        $appeal($secret->id, '20012345620268260000');
        $appeal($common->id, '20099999920268260000');
        $make = static fn (string $number, string $content) => Publication::admin()->create(['tenantId' => $tid, 'source' => 'DJEN', 'publishedAt' => Carbon::now()->subDay(), 'content' => $content, 'cnjNumber' => $number, 'status' => 'RECEIVED']);
        $p = $make('20012345620268260000', 'Agravo: intimação sobre a guarda da menor.');
        $shown = $make('20099999920268260000', 'Apelação da cobrança: contrarrazões.');
        PublicationLink::linkPublicationsToMatters($tid);

        $hidden = function () use ($t, $tid, $p, $shown): void {
            [$list, $one, $ok] = $this->ask($t['client'], [['listar_publicacoes', []], ['ver_publicacao', ['id' => $p->id]], ['ver_publicacao', ['id' => $shown->id]]]);
            $this->assertStringNotContainsString('guarda', mb_strtolower(self::text([$list, $one])));
            $this->assertSame(OfficeContext::SECRECY, $one['erro'] ?? null);
            $this->assertStringContainsString('contrarrazões', self::text($list));
            $this->assertStringContainsString('contrarrazões', self::text($ok));
            $this->assertSame([], $t['client']->get('/captain/chat/mentions?q=guarda&type=publication')->assertOk()->json());
            $calls = count($this->llm->calls);
            CaptainPublicationTriage::admin()->where('publicationId', $p->id)->delete();
            $this->assertSame('SKIPPED', Ctx::runAsTenant($tid, static fn () => app(OfficeTasks::class)->autoTriage(Publication::query()->findOrFail($p->id))));
            $this->assertCount($calls, $this->llm->calls, 'A triagem automática não pode mandar o texto ao modelo.');
        };
        $hidden();

        // Na lixeira e depois dos 30 dias, o número do recurso segue com o registro do processo.
        $t['client']->del("/matters/{$secret->id}")->assertStatus(204);
        $hidden();
        app(TrashService::class)->purge(Carbon::now()->addDays(31), $tid);
        app(TrashService::class)->purge(Carbon::now()->addDays(60), $tid);
        $hidden();

        // Sem a publicação, o registro e os números dele saem de vez.
        Publication::admin()->where('id', $p->id)->delete();
        app(TrashService::class)->purge(Carbon::now()->addDays(61), $tid);
        $this->assertNull(Matter::admin()->find($secret->id));
        $this->assertSame(0, MatterInstance::admin()->where('matterId', $secret->id)->count());
    }

    public function test_processo_que_fica_oculto_depois_dos_30_dias_perde_o_que_identifica_o_caso(): void
    {
        $t = $this->createTenantWithOwner();
        $tid = $t['tenant']->id;
        $u = $t['user']->id;
        $folder = Folder::admin()->create(['tenantId' => $tid, 'name' => 'Família']);
        $data = ['judicialSecrecy' => true, 'visibility' => 'PRIVATE', 'cnjNumber' => self::CNJ, 'notes' => 'Relato sensível', 'subject' => 'Guarda', 'actionType' => 'Guarda e visitas', 'courtDivision' => '1ª Vara de Família', 'courtBranch' => 'Vara', 'courtForum' => 'Central',
            'tribunalUrl' => 'https://exemplo.jus.br/1', 'claimValue' => '1000.00', 'convictionValue' => '500.00', 'distributedAt' => '2026-01-10', 'folderId' => $folder->id, 'tagIds' => ['tag-familia'], 'deletedAt' => Carbon::now()->subDays(31)];
        // Ficam por motivos diferentes: um tem publicação; o outro, um documento solto que guarda a origem.
        $withPublication = self::matter($t, 'Ana x Bruno, guarda', $data);
        $withDocument = self::matter($t, 'Carla x Davi, guarda', ['cnjNumber' => null] + $data);
        Publication::admin()->create(['tenantId' => $tid, 'source' => 'DJEN', 'publishedAt' => Carbon::now()->subDays(40), 'content' => 'Intimação.', 'status' => 'RECEIVED', 'matterId' => $withPublication->id]);
        Document::admin()->create(['tenantId' => $tid, 'kind' => 'LINK', 'description' => 'Peça', 'url' => 'https://example.com', 'restrictedMatterId' => $withDocument->id, 'responsibleId' => $u, 'createdById' => $u]);
        Comment::admin()->create(['tenantId' => $tid, 'matterId' => $withPublication->id, 'authorId' => $u, 'text' => 'Comentário sobre a menor', 'mentions' => []]);

        $this->assertSame(['purged' => 0, 'kept' => 2], app(TrashService::class)->purge(Carbon::now(), $tid));

        foreach ([$withPublication, $withDocument] as $m) {
            $row = Matter::admin()->findOrFail($m->id);
            $this->assertSame('Processo excluído', $row->title);
            foreach (['notes', 'subject', 'actionType', 'courtDivision', 'courtBranch', 'courtForum', 'tribunalUrl', 'claimValue', 'convictionValue', 'distributedAt', 'folderId'] as $field) {
                $this->assertNull($row->$field, $field);
            }
            $this->assertSame([], $row->tagIds);
            // O que as regras de sigilo e de visibilidade usam continua.
            $this->assertSame([true, 'PRIVATE', $u, $u, $m->cnjNumber], [$row->judicialSecrecy, $row->visibility, $row->responsibleId, $row->createdById, $row->cnjNumber]);
            $this->assertNotNull($row->deletedAt);
        }
        $this->assertSame(0, Comment::admin()->where('matterId', $withPublication->id)->count());
    }

    public function test_editor_de_texto_recusa_o_andamento_de_processo_em_segredo(): void
    {
        $t = $this->createTenantWithOwner();
        $secret = self::matter($t, 'Guarda reservada', ['judicialSecrecy' => true]);
        $open = self::matter($t, 'Cobrança comum');
        $body = ['operation' => 'simple', 'text' => 'Relato da guarda da menor em segredo.'];

        $t['client']->post('/captain/tasks/rewrite', $body + ['matterId' => $secret->id])->assertStatus(422)->assertJsonPath('error.code', 'CAPTAIN_SECRECY');
        $this->assertCount(0, $this->llm->calls, 'O texto do andamento não pode ir ao modelo.');

        // De processo comum e sem o processo (versões anteriores do app), segue como antes.
        $this->llm->script = [['text' => 'Pronto.'], ['text' => 'Pronto.']];
        $t['client']->post('/captain/tasks/rewrite', $body + ['matterId' => $open->id])->assertOk()->assertJsonPath('text', 'Pronto.');
        $t['client']->post('/captain/tasks/rewrite', $body)->assertOk()->assertJsonPath('text', 'Pronto.');
    }

    public function test_resposta_antiga_sobre_processo_que_entrou_em_segredo_nao_volta_ao_modelo(): void
    {
        $t = $this->createTenantWithOwner();
        $m = self::matter($t, 'Guarda de Ana', ['cnjNumber' => self::CNJ]);
        $say = function (string $content, array $script, array $extra = []) use ($t): string {
            $this->llm->script = [$script];
            $body = (string) $t['client']->post('/captain/chat/messages', ['content' => $content, ...$extra])->assertOk()->streamedContent();
            preg_match('/event: start\ndata: (.*)/', $body, $d);

            return json_decode($d[1], true)['chat']['id'];
        };
        $chatId = $say('O que há neste processo?', ['tools' => [['ver_processo', ['id' => $m->id]]], 'text' => 'A guarda de Ana está com o pai.'], ['mentions' => [['type' => 'matter', 'id' => $m->id]]]);
        $say('E o número?', ['text' => 'É o 0001234-56.2026.8.16.0001, da guarda.'], ['chatId' => $chatId]);
        $say('Bom dia', ['text' => 'Bom dia! Como ajudo?'], ['chatId' => $chatId]);
        $sent = fn () => self::text(end($this->llm->calls)['messages']);
        $this->assertStringContainsString('está com o pai', $sent());

        Matter::admin()->where('id', $m->id)->update(['judicialSecrecy' => true]);
        $say('E agora?', ['text' => 'ok'], ['chatId' => $chatId]);
        $this->assertStringNotContainsString('guarda', mb_strtolower($sent()));
        $this->assertStringContainsString('segredo de justiça', $sent());
        // O resto da conversa continua, com as perguntas e respostas alternadas.
        $this->assertStringContainsString('Como ajudo?', $sent());
        $this->assertSame(['user', 'assistant', 'user', 'assistant', 'user', 'assistant', 'user'], array_column(end($this->llm->calls)['messages'], 'role'));
    }

    public function test_quem_perde_o_acesso_nao_recebe_de_volta_o_que_o_assistente_ja_leu(): void
    {
        $t = $this->office();
        $other = $this->addMember($t['tenant']->id, 'AUTONOMOUS_LAWYER', ['canAccessFinancial' => true]);
        $m = self::matter($t, 'Inventário de Rui');
        self::entry($t, 'Consultoria mensal');
        $this->llm->script = [['tools' => [['ver_processo', ['id' => $m->id]]], 'text' => 'O inventário corre.']];
        $chat = CaptainChat::admin()->where('userId', $other['user']->id);
        $other['client']->post('/captain/chat/messages', ['content' => 'Resuma'])->assertOk()->streamedContent();
        $chatId = $chat->sole()->id;
        $this->llm->script = [['tools' => [['resumo_financeiro', []]], 'text' => 'Há R$ 900,00 a receber.']];
        $other['client']->post('/captain/chat/messages', ['content' => 'E o financeiro?', 'chatId' => $chatId])->assertOk()->streamedContent();

        $m->update(['visibility' => 'PRIVATE']);
        Membership::admin()->where('tenantId', $t['tenant']->id)->where('userId', $other['user']->id)->update(['canAccessFinancial' => false]);
        $this->llm->script = [['text' => 'ok']];
        $other['client']->post('/captain/chat/messages', ['content' => 'E agora?', 'chatId' => $chatId])->assertOk()->streamedContent();
        $sent = self::text(end($this->llm->calls)['messages']);
        $this->assertStringNotContainsString('inventário', mb_strtolower($sent));
        $this->assertStringNotContainsString('900,00', $sent);
    }

    public function test_confirmar_depois_do_segredo_nao_leva_o_que_foi_lido_antes(): void
    {
        $t = $this->createTenantWithOwner();
        $m = self::matter($t, 'Guarda de Ana');
        $c = Contact::admin()->create(['tenantId' => $t['tenant']->id, 'kind' => 'PERSON', 'name' => 'Rui', 'createdById' => $t['user']->id]);
        $this->llm->script = [['tools' => [['ver_processo', ['id' => $m->id]], ['editar_contato', ['id' => $c->id, 'apelido' => 'Ruizinho']]]]];
        $body = (string) $t['client']->post('/captain/chat/messages', ['content' => 'Leia e ajuste o apelido'])->assertOk()->streamedContent();
        preg_match('/event: done\ndata: (.*)/', $body, $d);
        $message = json_decode($d[1], true)['message'];
        $callId = array_values(array_filter(array_map(static fn ($p) => $p['approval']['callId'] ?? null, $message['parts'])))[0];

        Matter::admin()->where('id', $m->id)->update(['judicialSecrecy' => true]);
        $this->llm->script = [['text' => 'Feito.']];
        $t['client']->post("/captain/chat/messages/{$message['id']}/decide", ['decisions' => [['callId' => $callId, 'approved' => true]]])->assertOk()->streamedContent();
        $this->assertSame('Ruizinho', Contact::admin()->findOrFail($c->id)->nickname);
        $sent = end($this->llm->calls)['messages'];
        $this->assertStringNotContainsString('guarda', mb_strtolower(self::text($sent)));
        // Cada pedido de ferramenta continua com o seu resultado.
        $this->assertSame(array_column($sent[1]['content'], 'id'), array_column($sent[2]['content'], 'tool_use_id'));
    }

    public function test_confirmar_depois_do_segredo_nao_leva_o_arquivo_citado(): void
    {
        $t = $this->createTenantWithOwner();
        [$open, $wire] = $this->confirmWithFile($t, false);
        $this->assertStringContainsString('LAUDO', $open);
        $this->assertStringContainsString('LAUDO', $wire);
        [$open, $wire] = $this->confirmWithFile($t, true);
        $this->assertStringNotContainsString('LAUDO', $open);
        $this->assertStringNotContainsString('LAUDO', $wire);
    }

    /**
     * Cita um PDF do processo, pede uma alteração e confirma. Devolve o que o modelo recebeu na continuação, com os
     * arquivos abertos: com o anexo ao lado do texto e nos blocos da Messages API.
     *
     * @param  array<string, mixed>  $t
     * @return array{0: string, 1: string}
     */
    private function confirmWithFile(array $t, bool $secret): array
    {
        $out = [];
        foreach ([false, true] as $blocks) {
            $m = self::matter($t, 'Guarda de Ana');
            $key = app(StorageService::class)->key($t['tenant']->id, 'documents', self::uid().'.pdf');
            app(StorageService::class)->put($key, "%PDF-1.7\nLAUDO\n%%EOF", 'application/pdf');
            $doc = Document::admin()->create(['tenantId' => $t['tenant']->id, 'kind' => 'STANDARD', 'description' => 'Laudo', 'storageKey' => $key, 'fileName' => 'laudo.pdf', 'mimeType' => 'application/pdf', 'sizeBytes' => 20, 'matterId' => $m->id, 'responsibleId' => $t['user']->id, 'createdById' => $t['user']->id]);
            $c = Contact::admin()->create(['tenantId' => $t['tenant']->id, 'kind' => 'PERSON', 'name' => 'Rui', 'createdById' => $t['user']->id]);
            $this->llm->script = [['tools' => [['editar_contato', ['id' => $c->id, 'apelido' => 'Ruizinho']]]]];
            $body = (string) $t['client']->post('/captain/chat/messages', ['content' => 'Leia e ajuste o apelido', 'mentions' => [['type' => 'document', 'id' => $doc->id]]])->assertOk()->streamedContent();
            preg_match('/event: done\ndata: (.*)/', $body, $d);
            $message = json_decode($d[1], true)['message'];
            $callId = array_values(array_filter(array_map(static fn ($p) => $p['approval']['callId'] ?? null, $message['parts'])))[0];
            if ($blocks) {
                $run = CaptainRun::admin()->where('tenantId', $t['tenant']->id)->where('status', 'AWAITING_APPROVAL')->sole();
                $wire = new \ReflectionMethod(OfficeLlmClient::class, 'content');
                $run->update(['transcript' => array_map(static fn (array $x) => ['role' => $x['role'], 'content' => $wire->invoke(null, $x)], $run->transcript)]);
            }
            Matter::admin()->where('id', $m->id)->update(['judicialSecrecy' => $secret]);
            $this->llm->script = [['text' => 'Feito.']];
            $t['client']->post("/captain/chat/messages/{$message['id']}/decide", ['decisions' => [['callId' => $callId, 'approved' => true]]])->assertOk()->streamedContent();
            $sent = end($this->llm->calls)['messages'];
            $this->assertSame($secret, str_contains(self::text($sent[0]['content']), 'Conteúdo omitido'));
            $files = $blocks ? array_column(array_filter($sent[0]['content'], static fn ($b) => $b['type'] === 'document'), 'source') : ($sent[0]['attachments'] ?? []);
            $out[] = implode("\n", array_map(static fn ($f) => base64_decode($f['data']), $files));
        }

        return $out;
    }

    public function test_confirmar_depois_do_segredo_nao_leva_o_que_o_assistente_pensou_e_escreveu_sobre_o_item(): void
    {
        $t = $this->createTenantWithOwner();
        $m = self::matter($t, 'Guarda de Ana');
        $c = Contact::admin()->create(['tenantId' => $t['tenant']->id, 'kind' => 'PERSON', 'name' => 'Rui', 'createdById' => $t['user']->id]);
        $decide = function (string $body) use ($t): string {
            preg_match('/event: done\ndata: (.*)/', $body, $d);
            $message = json_decode($d[1], true)['message'];
            $callId = array_values(array_filter(array_map(static fn ($p) => ($p['approval']['state'] ?? null) === 'requested' ? $p['approval']['callId'] : null, $message['parts'])))[0];

            return (string) $t['client']->post("/captain/chat/messages/{$message['id']}/decide", ['decisions' => [['callId' => $callId, 'approved' => true]]])->assertOk()->streamedContent();
        };
        $run = static fn () => CaptainRun::admin()->where('tenantId', $t['tenant']->id)->sole();
        $thinking = static fn (string $text) => ['type' => 'thinking', 'thinking' => $text, 'signature' => 'abc'];
        $this->llm->script = [['tools' => [['ver_processo', ['id' => $m->id]], ['editar_contato', ['id' => $c->id, 'apelido' => 'Ruizinho']]]]];
        $body = (string) $t['client']->post('/captain/chat/messages', ['content' => 'Leia e ajuste o apelido'])->assertOk()->streamedContent();
        // Como no motor de verdade: leu numa volta e, na seguinte, pensou, escreveu e pediu a alteração.
        [$question, $asked] = $run()->transcript;
        [$read, $edit] = $asked['content'];
        $run()->update(['context' => ['results' => []] + $run()->context, 'transcript' => [
            $question,
            ['role' => 'assistant', 'content' => [$thinking('Vou ler o processo.'), ['type' => 'text', 'text' => 'Vou ler.'], $read]],
            ['role' => 'user', 'content' => $run()->context['results']],
            ['role' => 'assistant', 'content' => [$thinking('A menor mora com o pai.'), ['type' => 'redacted_thinking', 'data' => 'xyz'], ['type' => 'text', 'text' => 'A menor mora com o pai.'], $edit]],
        ]]);

        Matter::admin()->where('id', $m->id)->update(['judicialSecrecy' => true]);
        $this->llm->script = [['tools' => [['editar_contato', ['id' => $c->id, 'profissao' => 'Médico']]]]];
        $body = $decide($body);
        $sent = end($this->llm->calls)['messages'];
        $this->assertStringNotContainsString('menor', self::text($sent));
        $this->assertStringNotContainsString('thinking', self::text($sent));
        $this->assertSame(['text', 'tool_use'], array_column($sent[1]['content'], 'type'));
        $this->assertSame('Vou ler.', $sent[1]['content'][0]['text']);
        $this->assertSame(['text', 'tool_use'], array_column($sent[3]['content'], 'type'));

        // O que ele pensou depois, já sem o item, fica na confirmação seguinte.
        $transcript = $run()->transcript;
        array_unshift($transcript[array_key_last($transcript)]['content'], $thinking('Falta a profissão.'), ['type' => 'text', 'text' => 'Agora a profissão.']);
        $run()->update(['transcript' => $transcript]);
        $this->llm->script = [['text' => 'Feito.']];
        $decide($body);
        $sent = self::text(end($this->llm->calls)['messages']);
        $this->assertStringContainsString('Falta a profissão.', $sent);
        $this->assertStringContainsString('Agora a profissão.', $sent);
        $this->assertStringNotContainsString('menor', $sent);
    }

    public function test_arroba_de_atividade_comeca_no_dia_de_brasilia(): void
    {
        // 23h de 10/03 em Brasília: já é dia 11 em UTC, e a audiência das 9h ainda é de hoje.
        Carbon::setTestNow('2027-03-11T02:00:00Z');
        try {
            $t = $this->createTenantWithOwner();
            Activity::admin()->create(['tenantId' => $t['tenant']->id, 'type' => 'EVENT', 'title' => 'Audiência da manhã', 'startAt' => '2027-03-10T12:00:00Z', 'endAt' => '2027-03-10T13:00:00Z', 'responsibleId' => $t['user']->id, 'createdById' => $t['user']->id]);
            $t['client']->get('/captain/chat/mentions?type=activity')->assertOk()->assertJsonPath('0.label', 'Audiência da manhã');
        } finally {
            Carbon::setTestNow();
        }
    }

    public function test_envelope_de_processo_restrito_nao_entra_pela_pagina_aberta(): void
    {
        $t = $this->createTenantWithOwner();
        $this->setPlanFunctions($t['tenant']->id, []);
        OdsignConnection::admin()->create(['tenantId' => $t['tenant']->id, 'status' => 'DISCONNECTED']);
        $m = self::matter($t, 'Societário reservado', ['visibility' => 'PRIVATE']);
        $e = OdsignEnvelope::admin()->create(['tenantId' => $t['tenant']->id, 'odsignId' => 'env-'.self::uid(), 'subject' => 'Acordo de sócios', 'status' => 'sent', 'matterId' => $m->id]);
        $other = $this->addMember($t['tenant']->id, 'AUTONOMOUS_LAWYER');
        $this->assertStringContainsString('Acordo de sócios', $this->page($t['client'], "/app/odsign/envelopes/{$e->id}"));
        $this->assertStringNotContainsString('Acordo de sócios', $this->page($other['client'], "/app/odsign/envelopes/{$e->id}"));
    }

    public function test_calculo_em_rascunho_vai_sem_o_total_do_resultado_anterior(): void
    {
        $t = $this->createTenantWithOwner();
        $this->setPlanFunctions($t['tenant']->id, []);
        $c = self::calculation($t, 'Dívida comum', null);
        $old = self::calculation($t, 'Dívida antiga', null);
        $old->update(['updateDate' => '1990-05-01']);
        foreach ([$c, $old] as $x) {
            DebtCalculationResult::admin()->create(['tenantId' => $t['tenant']->id, 'calculationId' => $x->id, 'grandTotalDisplay' => '1000.00', 'engineVersion' => 'teste', 'inputSnapshot' => ['v' => 1], 'resultJson' => ['v' => 1], 'indexVersions' => ['v' => 1], 'grandTotal' => '1000']);
            $x->update(['status' => 'COMPUTED']);
        }
        $ask = fn () => $this->ask($t['client'], [['ver_calculo', ['id' => $c->id]], ['ver_calculo', ['id' => $old->id]], ['listar_calculos', []]]);
        [$one, $before] = $ask();
        $this->assertSame([['1000.00', 'R$'], ['1000.00', 'Cr$']], [[$one['total'], $one['moeda']], [$before['total'], $before['moeda']]]);

        $c->update(['status' => 'DRAFT']);
        [$one, , $list] = $ask();
        $this->assertArrayNotHasKey('total', $one);
        $this->assertArrayNotHasKey('total', collect($list['itens'])->firstWhere('id', $c->id));
    }
}
