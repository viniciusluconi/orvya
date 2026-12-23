<?php

namespace Tests\Feature;

use App\Core\Context\Ctx;
use App\Core\Database\Db;
use App\Core\Jobs\JobsService;
use App\Models\Activity;
use App\Models\Consultation;
use App\Models\Contact;
use App\Models\DebtCalculation;
use App\Models\Document;
use App\Models\FinancialAccount;
use App\Models\FinancialCategory;
use App\Models\FinancialEntry;
use App\Models\Honorary;
use App\Models\Matter;
use App\Models\MatterParty;
use App\Models\Membership;
use App\Models\Movement;
use App\Models\StakeholderRole;
use App\Modules\Tenants\TenantProvisioningService;
use App\Modules\Trash\TrashModule;
use App\Modules\Trash\TrashService;
use Illuminate\Support\Carbon;
use Tests\TestCase;

/** Contatos repetidos (aviso no cadastro e na importação, possíveis duplicados) e a lixeira de 30 dias. */
class TrashDuplicatesTest extends TestCase
{
    private function contact(array $t, string $name, array $extra = []): Contact
    {
        return Contact::admin()->create($extra + ['tenantId' => $t['tenant']->id, 'kind' => 'PERSON', 'name' => $name, 'createdById' => $t['user']->id]);
    }

    public function test_aviso_de_documento_email_ou_telefone_ja_usados(): void
    {
        $t = $this->createTenantWithOwner();
        $other = $this->createTenantWithOwner();
        $ana = $this->contact($t, 'Ana Souza', ['documents' => ['cpf' => '52998224725'], 'emails' => [['type' => 'PERSONAL', 'address' => 'ana@exemplo.com.br']], 'phones' => [['type' => 'MOBILE', 'number' => '(11) 98765-4321']]]);
        $this->contact($other, 'Ana de outro escritório', ['documents' => ['cpf' => '52998224725']]);

        $hit = $t['client']->get('/contacts/duplicates?'.http_build_query(['document' => '529.982.247-25', 'email' => 'ANA@exemplo.com.br', 'phone' => '11 98765 4321']))->assertOk()->json();
        $this->assertSame([['id' => $ana->id, 'name' => 'Ana Souza', 'matches' => ['document', 'email', 'phone']]], $hit);
        // A própria ficha (na edição) não conta; dado curto demais não compara.
        $this->assertSame([], $t['client']->get('/contacts/duplicates?'.http_build_query(['document' => '52998224725', 'excludeId' => $ana->id]))->json());
        $this->assertSame([], $t['client']->get('/contacts/duplicates?phone=4321')->json());
        // Outro escritório não vê os contatos deste.
        $this->assertSame([], $other['client']->get('/contacts/duplicates?email=ana@exemplo.com.br')->json());

        // Importação: avisa e cadastra mesmo assim (repetido no escritório e repetido dentro da planilha).
        $csv = "nome;tipo;email;telefone\nAna S.;PF;ana@exemplo.com.br;\nBeto;PF;;(21) 3333-4444\nBeto Lima;PF;;21 3333-4444\n";
        $res = $t['client']->upload('/contacts/import', 'file', $csv, 'contatos.csv')->assertOk();
        $this->assertSame(3, $res->json('created'));
        $this->assertSame([
            ['line' => 2, 'contactId' => $ana->id, 'name' => 'Ana Souza', 'matches' => ['email']],
            ['line' => 4, 'contactId' => null, 'name' => 'Beto', 'matches' => ['phone']],
        ], $res->json('duplicates'));
    }

    public function test_possiveis_duplicados_lista_pares_parecidos(): void
    {
        $t = $this->createTenantWithOwner();
        $a = $this->contact($t, 'José da Silva', ['emails' => [['type' => 'PERSONAL', 'address' => 'jose@exemplo.com.br']]]);
        $b = $this->contact($t, 'Jose  da Silva', ['emails' => [['type' => 'BUSINESS', 'address' => 'JOSE@exemplo.com.br']]]);
        $this->contact($t, 'Maria Lima');
        $removed = $this->contact($t, 'José da Silva', ['deletedAt' => Carbon::now()]);

        $items = $t['client']->get('/contacts/duplicate-pairs')->assertOk()->json('items');
        $this->assertCount(1, $items);
        $this->assertSame([$a->id, $b->id], [$items[0]['a']['id'], $items[0]['b']['id']]);
        $this->assertSame(['email', 'name'], $items[0]['matches']);
        $this->assertNotContains($removed->id, [$items[0]['a']['id'], $items[0]['b']['id']]);

        // Muitos pares: a lista traz os 200 mais fortes e diz quantos são.
        Contact::insertRows(array_map(static fn () => ['tenantId' => $t['tenant']->id, 'kind' => 'PERSON', 'name' => 'Repetido Souza', 'createdById' => $t['user']->id], range(1, 22)), 'admin');
        $page = $t['client']->get('/contacts/duplicate-pairs')->assertOk()->json();
        $this->assertSame([232, 200], [$page['total'], count($page['items'])]);
    }

    public function test_lixeira_de_contato_e_atendimento_com_restaurar(): void
    {
        $t = $this->createTenantWithOwner();
        $intern = $this->addMember($t['tenant']->id, 'COLLABORATOR');
        $c = $this->contact($t, 'Carlos Pereira');
        $t['client']->del("/contacts/{$c->id}")->assertStatus(204);
        $t['client']->get("/contacts/{$c->id}")->assertStatus(404);

        $items = $t['client']->get('/trash?type=CONTACT')->assertOk()->json();
        $this->assertSame([[$c->id, 'Carlos Pereira', $t['user']->name]], array_map(static fn ($i) => [$i['id'], $i['title'], $i['deletedByName']], $items));
        $this->assertSame(Carbon::parse($items[0]['deletedAt'])->addDays(30)->toIso8601String(), Carbon::parse($items[0]['purgeAt'])->toIso8601String());
        // Quem não pode excluir o contato não o vê na lixeira nem o restaura.
        $this->assertSame([], $intern['client']->get('/trash?type=CONTACT')->assertOk()->json());
        $intern['client']->post("/trash/CONTACT/{$c->id}/restore")->assertStatus(404);
        $t['client']->post("/trash/CONTACT/{$c->id}/restore")->assertOk();
        $t['client']->get("/contacts/{$c->id}")->assertOk();
        $this->assertSame([], $t['client']->get('/trash?type=CONTACT')->json());

        $cid = $t['client']->post('/consultations', ['clientIds' => [$c->id], 'subject' => 'Divórcio', 'noteHtml' => '<p>Primeiro</p>'])->assertStatus(201)->json('id');
        $t['client']->del("/consultations/$cid")->assertStatus(204);
        $this->assertSame(['Divórcio'], array_column($t['client']->get('/trash?type=CONSULTATION')->json(), 'title'));
        $t['client']->post("/trash/CONSULTATION/$cid/restore")->assertOk();
        $t['client']->get("/consultations/$cid")->assertOk()->assertJsonPath('notes.0.contentHtml', '<p>Primeiro</p>');
        $t['client']->get('/trash?type=NOPE')->assertStatus(422);
    }

    public function test_processo_volta_com_partes_andamentos_e_vinculos(): void
    {
        $t = $this->createTenantWithOwner();
        $tenantId = $t['tenant']->id;
        $u = $t['user']->id;
        $client = $this->contact($t, 'Cliente do processo');
        $m = Matter::admin()->create(['tenantId' => $tenantId, 'type' => 'LAWSUIT', 'title' => 'Ação de cobrança', 'responsibleId' => $u, 'createdById' => $u, 'visibility' => 'PUBLIC']);
        MatterParty::admin()->create(['tenantId' => $tenantId, 'matterId' => $m->id, 'contactId' => $client->id, 'roleId' => StakeholderRole::admin()->create(['tenantId' => $tenantId, 'name' => 'Autor'])->id, 'isClient' => true]);
        Movement::admin()->create(['tenantId' => $tenantId, 'matterId' => $m->id, 'source' => 'MANUAL', 'occurredAt' => Carbon::now(), 'contentHtml' => '<p>Despacho</p>']);
        $deadline = Activity::admin()->create(['tenantId' => $tenantId, 'type' => 'DEADLINE', 'title' => 'Contestação', 'dueDate' => Carbon::today(), 'matterId' => $m->id, 'responsibleId' => $u, 'createdById' => $u]);
        $task = Activity::admin()->create(['tenantId' => $tenantId, 'type' => 'TASK', 'title' => 'Ligar', 'dueDate' => Carbon::today(), 'matterId' => $m->id, 'responsibleId' => $u, 'createdById' => $u]);
        $consultation = Consultation::admin()->create(['tenantId' => $tenantId, 'subject' => 'Cobrança', 'clientIds' => [$client->id], 'matterId' => $m->id, 'responsibleId' => $u, 'createdById' => $u]);
        $doc = Document::admin()->create(['tenantId' => $tenantId, 'kind' => 'LINK', 'description' => 'Procuração', 'url' => 'https://exemplo.com.br/p', 'matterId' => $m->id, 'responsibleId' => $u, 'createdById' => $u]);

        $t['client']->del("/matters/{$m->id}")->assertStatus(204);
        // Partes e andamentos ficam com o processo na lixeira; o resto se solta, como antes.
        $this->assertSame([1, 1], [MatterParty::admin()->where('matterId', $m->id)->count(), Movement::admin()->where('matterId', $m->id)->count()]);
        $this->assertNull(Activity::admin()->find($task->id)->matterId);
        $this->assertSame([Matter::admin()->findOrFail($m->id)->title], array_column($t['client']->get('/trash?type=MATTER')->json(), 'title'));

        $out = $t['client']->post("/trash/MATTER/{$m->id}/restore")->assertOk()->json();
        $this->assertSame([1, 3], [$out['restoredActivities'], $out['relinked']]);
        $t['client']->get("/matters/{$m->id}")->assertOk()->assertJsonPath('parties.0.contactId', $client->id);
        $this->assertNull(Activity::admin()->find($deadline->id)->deletedAt);
        $this->assertSame([$m->id, $m->id, $m->id], [Activity::admin()->find($task->id)->matterId, Consultation::admin()->find($consultation->id)->matterId, Document::admin()->find($doc->id)->matterId]);
        $this->assertSame(1, Movement::admin()->where('matterId', $m->id)->count());
    }

    public function test_rotina_apaga_de_vez_depois_de_30_dias_e_isola_escritorios(): void
    {
        $t = $this->createTenantWithOwner();
        $other = $this->createTenantWithOwner();
        $tenantId = $t['tenant']->id;
        $old = $this->contact($t, 'Antigo', ['deletedAt' => Carbon::now()->subDays(31)]);
        $recent = $this->contact($t, 'Recente', ['deletedAt' => Carbon::now()->subDays(10)]);
        $m = Matter::admin()->create(['tenantId' => $tenantId, 'type' => 'CASE', 'title' => 'Velho', 'responsibleId' => $t['user']->id, 'createdById' => $t['user']->id, 'visibility' => 'PUBLIC', 'deletedAt' => Carbon::now()->subDays(40)]);
        Movement::admin()->create(['tenantId' => $tenantId, 'matterId' => $m->id, 'source' => 'MANUAL', 'occurredAt' => Carbon::now(), 'contentHtml' => '<p>x</p>']);
        // O que passou de 30 dias some da lixeira e não pode mais ser restaurado.
        $this->assertSame(['Recente'], array_column($t['client']->get('/trash?type=CONTACT')->json(), 'title'));
        $t['client']->post("/trash/CONTACT/{$old->id}/restore")->assertStatus(404);
        // Outro escritório não vê a lixeira deste.
        $this->assertSame([], $other['client']->get('/trash?type=CONTACT')->json());
        $other['client']->post("/trash/CONTACT/{$recent->id}/restore")->assertStatus(404);

        $this->assertContains(['name' => TrashModule::CRON, 'pattern' => '45 4 * * *'], app(JobsService::class)->listCrons());
        $result = app(TrashService::class)->purge(Carbon::now(), $tenantId);
        $this->assertGreaterThanOrEqual(2, $result['purged']);
        $this->assertNull(Contact::admin()->find($old->id));
        $this->assertNotNull(Contact::admin()->find($recent->id));
        $this->assertSame(0, Movement::admin()->where('matterId', $m->id)->count());
        $this->assertNull(Matter::admin()->find($m->id));
        Ctx::runAsTenant($other['tenant']->id, fn () => $this->assertSame(0, Contact::query()->where('id', $recent->id)->count()));
    }

    public function test_registro_de_processo_privado_sai_junto_e_retido_nao_trava_a_rotina(): void
    {
        $t = $this->createTenantWithOwner();
        $tenantId = $t['tenant']->id;
        $u = $t['user']->id;
        $member = $this->addMember($tenantId, 'AUTONOMOUS_LAWYER');
        $private = Matter::admin()->create(['tenantId' => $tenantId, 'type' => 'CASE', 'title' => 'Sigiloso', 'responsibleId' => $u, 'createdById' => $u, 'visibility' => 'PRIVATE']);
        $record = Activity::admin()->create(['tenantId' => $tenantId, 'type' => 'RECORD', 'title' => 'Conversa reservada', 'startAt' => Carbon::now(), 'matterId' => $private->id, 'responsibleId' => $u, 'createdById' => $u]);
        $t['client']->del("/matters/{$private->id}")->assertStatus(204);
        Matter::admin()->where('id', $private->id)->update(['deletedAt' => Carbon::now()->subDays(31)]);
        // Contato excluído mas ainda usado num processo encerrado: fica oculto; o outro sai normalmente.
        $kept = $this->contact($t, 'Ainda referenciado', ['deletedAt' => Carbon::now()->subDays(40)]);
        $closed = Matter::admin()->create(['tenantId' => $tenantId, 'type' => 'CASE', 'title' => 'Encerrado', 'status' => 'CLOSED', 'responsibleId' => $u, 'createdById' => $u, 'visibility' => 'PUBLIC']);
        MatterParty::admin()->create(['tenantId' => $tenantId, 'matterId' => $closed->id, 'contactId' => $kept->id, 'roleId' => StakeholderRole::admin()->create(['tenantId' => $tenantId, 'name' => 'Autor'])->id, 'isClient' => true]);
        $gone = $this->contact($t, 'Pode sair', ['deletedAt' => Carbon::now()->subDays(35)]);

        $result = app(TrashService::class)->purge(Carbon::now(), $tenantId);
        $this->assertGreaterThanOrEqual(1, $result['kept']);
        $this->assertNull(Activity::admin()->find($record->id), 'O registro do processo privado não fica solto e visível');
        $this->assertNull(Matter::admin()->find($private->id));
        $this->assertNotNull(Contact::admin()->find($kept->id));
        $this->assertNull(Contact::admin()->find($gone->id));

        // Quem não coordena vê na lixeira o que ele mesmo excluiria (o que criou).
        $own = Contact::admin()->create(['tenantId' => $tenantId, 'kind' => 'PERSON', 'name' => 'Do membro', 'createdById' => $member['user']->id, 'deletedAt' => Carbon::now()]);
        $this->contact($t, 'Do titular', ['deletedAt' => Carbon::now()]);
        $this->assertSame([$own->id], array_column($member['client']->get('/trash?type=CONTACT')->assertOk()->json(), 'id'));
    }

    public function test_atendimento_de_processo_privado_passa_a_restricao_e_contato_citado_fica(): void
    {
        $t = $this->createTenantWithOwner();
        $tenantId = $t['tenant']->id;
        $u = $t['user']->id;
        $member = $this->addMember($tenantId, 'AUTONOMOUS_LAWYER');
        $private = Matter::admin()->create(['tenantId' => $tenantId, 'type' => 'CASE', 'title' => 'Sigiloso', 'responsibleId' => $u, 'createdById' => $u, 'visibility' => 'PRIVATE']);
        $client = $this->contact($t, 'Cliente citado', ['deletedAt' => Carbon::now()->subDays(40)]);
        $old = Carbon::now()->subDays(40);
        $c = Consultation::admin()->create(['tenantId' => $tenantId, 'subject' => 'Reservado', 'clientIds' => [$client->id], 'matterId' => $private->id, 'responsibleId' => $u, 'createdById' => $u, 'deletedAt' => $old]);
        $note = Activity::admin()->create(['tenantId' => $tenantId, 'type' => 'TASK', 'title' => 'Tarefa do atendimento', 'startAt' => Carbon::now(), 'consultationId' => $c->id, 'responsibleId' => $u, 'createdById' => $u]);
        $doc = Document::admin()->create(['tenantId' => $tenantId, 'kind' => 'LINK', 'description' => 'Parecer', 'url' => 'https://exemplo.com.br/p', 'consultationId' => $c->id, 'responsibleId' => $u, 'createdById' => $u]);
        // Honorário sem processo, só do atendimento restrito: o atendimento fica.
        $withFee = Consultation::admin()->create(['tenantId' => $tenantId, 'subject' => 'Com honorário', 'clientIds' => [$client->id], 'matterId' => $private->id, 'responsibleId' => $u, 'createdById' => $u, 'deletedAt' => $old]);
        $other = $this->contact($t, 'Outro');
        Honorary::admin()->create(['tenantId' => $tenantId, 'kind' => 'FIXED', 'description' => 'Consulta', 'value' => '100.00', 'consultationId' => $withFee->id, 'clientId' => $other->id, 'responsibleId' => $u]);

        app(TrashService::class)->purge(Carbon::now(), $tenantId);
        $this->assertNull(Consultation::admin()->find($c->id));
        $this->assertSame($private->id, Activity::admin()->findOrFail($note->id)->restrictedMatterId);
        $this->assertSame($private->id, Document::admin()->findOrFail($doc->id)->restrictedMatterId);
        $member['client']->get("/documents/{$doc->id}")->assertStatus(404);
        $this->assertNotNull(Consultation::admin()->find($withFee->id));
        // Documento ligado também a um processo público: a restrição do atendimento não cabe nele, o atendimento fica.
        $public = Matter::admin()->create(['tenantId' => $tenantId, 'type' => 'CASE', 'title' => 'Público', 'responsibleId' => $u, 'createdById' => $u, 'visibility' => 'PUBLIC']);
        $dual = Consultation::admin()->create(['tenantId' => $tenantId, 'subject' => 'Duplo', 'clientIds' => [], 'matterId' => $private->id, 'responsibleId' => $u, 'createdById' => $u, 'deletedAt' => $old]);
        $both = Document::admin()->create(['tenantId' => $tenantId, 'kind' => 'LINK', 'description' => 'Dos dois', 'url' => 'https://exemplo.com.br/d', 'matterId' => $public->id, 'consultationId' => $dual->id, 'responsibleId' => $u, 'createdById' => $u]);
        app(TrashService::class)->purge(Carbon::now(), $tenantId);
        $this->assertNotNull(Consultation::admin()->find($dual->id));
        $member['client']->get("/documents/{$both->id}")->assertStatus(404);
        // O atendimento que ficou ainda cita o contato: ele não sai de vez.
        $this->assertNotNull(Contact::admin()->find($client->id));
    }

    public function test_restaurar_nao_fecha_ciclo_de_apensos(): void
    {
        $t = $this->createTenantWithOwner();
        $tenantId = $t['tenant']->id;
        $u = $t['user']->id;
        $new = static fn (string $title, ?string $parent = null) => Matter::admin()->create(['tenantId' => $tenantId, 'type' => 'CASE', 'title' => $title, 'responsibleId' => $u, 'createdById' => $u, 'visibility' => 'PUBLIC', 'parentMatterId' => $parent]);
        $p = $new('Pai');
        $a = $new('Meio', $p->id);
        $c = $new('Filho', $a->id);
        $t['client']->del("/matters/{$a->id}")->assertStatus(204);
        // Na lixeira: o antigo pai vai para baixo do antigo filho.
        Matter::admin()->where('id', $p->id)->update(['parentMatterId' => $c->id]);
        $t['client']->post("/trash/MATTER/{$a->id}/restore")->assertOk();
        $chain = Matter::admin()->whereIn('id', [$p->id, $a->id, $c->id])->pluck('parentMatterId', 'id');
        $this->assertSame([$p->id => $c->id, $a->id => $p->id, $c->id => null], [$p->id => $chain[$p->id], $a->id => $chain[$a->id], $c->id => $chain[$c->id]]);
    }

    public function test_processo_com_calculo_salvo_nao_sai_de_vez(): void
    {
        $t = $this->createTenantWithOwner();
        $tenantId = $t['tenant']->id;
        $u = $t['user']->id;
        $private = Matter::admin()->create(['tenantId' => $tenantId, 'type' => 'CASE', 'title' => 'Com cálculo', 'responsibleId' => $u, 'createdById' => $u, 'visibility' => 'PRIVATE', 'deletedAt' => Carbon::now()->subDays(40)]);
        $movement = Movement::admin()->create(['tenantId' => $tenantId, 'matterId' => $private->id, 'source' => 'MANUAL', 'occurredAt' => Carbon::now()->subDays(50), 'contentHtml' => '<p>x</p>']);
        $calc = DebtCalculation::admin()->create(['tenantId' => $tenantId, 'matterId' => $private->id, 'createdById' => $u, 'updateDate' => '2026-11-01', 'indexCode' => 'NONE', 'interestRule' => ['kind' => 'NONE'], 'penalty' => ['kind' => 'NONE'], 'attorneyFee' => ['kind' => 'NONE']]);
        $result = app(TrashService::class)->purge(Carbon::now(), $tenantId);
        $this->assertGreaterThanOrEqual(1, $result['kept']);
        $this->assertNotNull(Matter::admin()->find($private->id));
        $this->assertSame($private->id, DebtCalculation::admin()->findOrFail($calc->id)->matterId, 'O cálculo segue preso ao processo restrito');
        $this->assertNotNull(Movement::admin()->find($movement->id), 'Os dados do processo retido ficam');
    }

    public function test_contato_de_lancamento_ou_calculo_nao_sai_de_vez(): void
    {
        $t = $this->createTenantWithOwner();
        $tenantId = $t['tenant']->id;
        $u = $t['user']->id;
        Db::adminTx(static fn () => app(TenantProvisioningService::class)->provision($tenantId, $u));
        $old = Carbon::now()->subDays(40);
        [$paying, $calculated, $documented, $loose] = array_map(static fn ($name) => Contact::admin()->create(['tenantId' => $tenantId, 'kind' => 'PERSON', 'name' => $name, 'createdById' => $u, 'deletedAt' => $old]), ['Pagador', 'Calculado', 'Documentado', 'Solto']);
        $entry = FinancialEntry::admin()->create([
            'tenantId' => $tenantId, 'direction' => 'IN', 'kind' => 'STANDALONE', 'dueDate' => Carbon::parse('2026-12-30'), 'description' => 'Honorários', 'value' => '100.00',
            'categoryId' => FinancialCategory::admin()->where('tenantId', $tenantId)->where('allowsEntries', true)->value('id'),
            'accountId' => FinancialAccount::admin()->where('tenantId', $tenantId)->value('id'), 'counterpartId' => $paying->id, 'createdById' => $u,
        ]);
        DebtCalculation::admin()->create(['tenantId' => $tenantId, 'contactId' => $calculated->id, 'createdById' => $u, 'updateDate' => '2026-11-01', 'indexCode' => 'NONE', 'interestRule' => ['kind' => 'NONE'], 'penalty' => ['kind' => 'NONE'], 'attorneyFee' => ['kind' => 'NONE']]);

        $doc = Document::admin()->create(['tenantId' => $tenantId, 'kind' => 'LINK', 'description' => 'Procuração', 'url' => 'https://exemplo.com.br/p', 'contactId' => $documented->id, 'responsibleId' => $u, 'createdById' => $u]);

        app(TrashService::class)->purge(Carbon::now(), $tenantId);
        $this->assertNotNull(Contact::admin()->find($documented->id), 'O documento continua com o cliente');
        $this->assertSame($documented->id, Document::admin()->findOrFail($doc->id)->contactId);
        // O recebimento e o cálculo continuam sabendo de quem são; o contato sem vínculo sai de vez.
        $this->assertNotNull(Contact::admin()->find($paying->id));
        $this->assertSame($paying->id, FinancialEntry::admin()->findOrFail($entry->id)->counterpartId);
        $this->assertNotNull(Contact::admin()->find($calculated->id));
        $this->assertNull(Contact::admin()->find($loose->id));
    }

    public function test_gestor_de_conta_e_contato_do_portal_nao_saem_de_vez(): void
    {
        $t = $this->createTenantWithOwner();
        $tenantId = $t['tenant']->id;
        $u = $t['user']->id;
        Db::adminTx(static fn () => app(TenantProvisioningService::class)->provision($tenantId, $u));
        $old = Carbon::now()->subDays(40);
        [$manager, $portal, $loose] = array_map(static fn ($name) => Contact::admin()->create(['tenantId' => $tenantId, 'kind' => 'PERSON', 'name' => $name, 'createdById' => $u, 'deletedAt' => $old]), ['Gestor', 'Do Portal', 'Solto']);
        $account = FinancialAccount::admin()->where('tenantId', $tenantId)->firstOrFail();
        FinancialAccount::admin()->where('id', $account->id)->update(['managerContactId' => $manager->id]);
        $member = $this->addMember($tenantId, 'COLLABORATOR');
        Membership::admin()->where('tenantId', $tenantId)->where('userId', $member['user']->id)->update(['contactId' => $portal->id]);

        app(TrashService::class)->purge(Carbon::now(), $tenantId);
        // A conta continua com o gestor e o acesso continua ligado ao contato; o contato sem vínculo sai de vez.
        $this->assertNotNull(Contact::admin()->find($manager->id));
        $this->assertSame($manager->id, FinancialAccount::admin()->findOrFail($account->id)->managerContactId);
        $this->assertNotNull(Contact::admin()->find($portal->id));
        $this->assertSame($portal->id, Membership::admin()->where('tenantId', $tenantId)->where('userId', $member['user']->id)->value('contactId'));
        $this->assertNull(Contact::admin()->find($loose->id));
    }

    public function test_lixeira_paginada_mostra_todos_e_so_o_que_a_pessoa_via(): void
    {
        $t = $this->createTenantWithOwner();
        $tenantId = $t['tenant']->id;
        $u = $t['user']->id;
        $lawyer = $this->addMember($tenantId, 'COORDINATOR');
        $rows = [];
        for ($i = 1; $i <= 230; $i++) {
            $rows[] = ['tenantId' => $tenantId, 'type' => 'CASE', 'title' => "Processo $i", 'recordNumber' => $i, 'responsibleId' => $u, 'createdById' => $u, 'visibility' => $i <= 5 ? 'PRIVATE' : 'PUBLIC', 'deletedAt' => Carbon::now()->subMinutes($i)->format('Y-m-d H:i:s.v')];
        }
        Matter::insertRows($rows, 'admin');

        $seen = [];
        $cursor = null;
        do {
            $page = $t['client']->get('/trash?'.http_build_query(array_filter(['type' => 'MATTER', 'limit' => 100, 'cursor' => $cursor])))->assertOk()->json();
            $this->assertSame(230, $page['total']);
            array_push($seen, ...array_column($page['items'], 'id'));
            $cursor = $page['nextCursor'];
        } while ($cursor !== null);
        $this->assertCount(230, array_unique($seen));
        // Coordenador sem administração não vê os processos privados dos outros, nem na contagem.
        $page = $lawyer['client']->get('/trash?type=MATTER&limit=30')->assertOk()->json();
        $this->assertSame([225, 30], [$page['total'], count($page['items'])]);
        $hidden = Matter::admin()->where('tenantId', $tenantId)->where('visibility', 'PRIVATE')->value('id');
        $lawyer['client']->post("/trash/MATTER/$hidden/restore")->assertStatus(404);
    }
}
