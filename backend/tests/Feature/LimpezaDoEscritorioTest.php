<?php

namespace Tests\Feature;

use App\Core\Services\StorageService;
use App\Models\Bill;
use App\Models\CaptainChat;
use App\Models\CaptainChatMessage;
use App\Models\CaptainContactInsight;
use App\Models\CaptainPublicationTriage;
use App\Models\CaptainRun;
use App\Models\Contact;
use App\Models\DebtCalculation;
use App\Models\FinancialAccount;
use App\Models\FinancialCategory;
use App\Models\FinancialEntry;
use App\Models\HearingSuggestionFeedback;
use App\Models\Matter;
use App\Models\OdsignConnection;
use App\Models\OdsignEnvelope;
use App\Models\ProcessMonitoring;
use App\Models\ProviderCharge;
use App\Models\ProviderCustomerLink;
use App\Models\ProviderStatementLine;
use App\Models\Publication;
use App\Models\PublicationSearch;
use App\Models\RgpsCalculation;
use Illuminate\Support\Carbon;
use Tests\TestCase;

/** Limpezas de Configurações › Escritório: o que elas recusam e o que não pode sobrar. */
class LimpezaDoEscritorioTest extends TestCase
{
    use AcessoFixtures;

    protected function setUp(): void
    {
        parent::setUp();
        app(StorageService::class)->ensureBucket();
    }

    /** @param array{user: object, tenant: object} $o @param array<string, mixed> $extra */
    private static function lancamento(array $o, array $extra): FinancialEntry
    {
        $tenantId = $o['tenant']->id;

        return FinancialEntry::admin()->create($extra + [
            'tenantId' => $tenantId, 'direction' => 'IN', 'kind' => 'STANDALONE', 'dueDate' => Carbon::now()->addDays(5), 'description' => 'Parcela', 'value' => '100.00',
            'categoryId' => FinancialCategory::admin()->where('tenantId', $tenantId)->where('allowsEntries', true)->firstOrFail()->id,
            'accountId' => FinancialAccount::admin()->where('tenantId', $tenantId)->firstOrFail()->id, 'createdById' => $o['user']->id,
        ]);
    }

    public function test_cobranca_em_aberto_no_provedor_impede_as_duas_limpezas(): void
    {
        $o = $this->escritorio();
        ['agent' => $client, 'tenant' => $tenant, 'user' => $user] = $o;
        FinancialAccount::admin()->where('tenantId', $tenant->id)->update(['chargeEnabled' => true, 'chargeProvider' => 'ASAAS']);
        $cliente = Contact::admin()->create(['tenantId' => $tenant->id, 'kind' => 'PERSON', 'name' => 'Cliente', 'createdById' => $user->id]);
        $avulso = self::lancamento($o, ['chargeExternalId' => 'pay_1', 'chargeStatus' => 'PENDING']);
        // A fatura e o lançamento dela têm a mesma cobrança: conta uma vez.
        $daFatura = self::lancamento($o, ['chargeExternalId' => 'pay_2', 'chargeStatus' => 'OVERDUE']);
        $fatura = Bill::admin()->create(['tenantId' => $tenant->id, 'number' => 1, 'clientId' => $cliente->id, 'issueDate' => Carbon::now(), 'dueDate' => Carbon::now(), 'grossValue' => '100.00', 'taxes' => [],
            'netValue' => '100.00', 'status' => 'OVERDUE', 'entryId' => $daFatura->id, 'chargeExternalId' => 'pay_2', 'chargeStatus' => 'OVERDUE']);

        foreach (['cleanup-financial' => 'LIMPAR', 'cleanup-account' => $tenant->name] as $rota => $confirm) {
            $client->post("/office/maintenance/$rota", ['confirm' => $confirm])->assertStatus(409)
                ->assertJsonPath('error.code', 'CLEANUP_OPEN_CHARGES')
                ->assertJsonPath('error.message', 'Há 2 cobranças em aberto no provedor de cobrança. Cancele-as no Financeiro antes da limpeza, para o cliente não pagar uma cobrança que sumiu daqui.');
        }
        $this->assertNotNull(FinancialEntry::admin()->find($avulso->id));
        $this->assertNotNull(Bill::admin()->find($fatura->id));

        // Cancelada, paga ou de conta que já não está conectada (não há como cancelar por aqui): a limpeza segue.
        FinancialEntry::admin()->where('id', $avulso->id)->update(['chargeStatus' => 'RECEIVED']);
        FinancialEntry::admin()->where('id', $daFatura->id)->update(['chargeStatus' => 'CANCELED']);
        Bill::admin()->where('id', $fatura->id)->update(['chargeStatus' => 'CANCELED']);
        self::lancamento($o, ['chargeExternalId' => 'pay_3', 'chargeStatus' => 'PENDING', 'accountId' => FinancialAccount::admin()->create(['tenantId' => $tenant->id, 'name' => 'Antiga', 'kind' => 'CHECKING'])->id]);
        $client->post('/office/maintenance/cleanup-financial', ['confirm' => 'LIMPAR'])->assertOk()->assertJson(['entries' => 3, 'bills' => 1]);
    }

    public function test_limpeza_de_conta_nao_deixa_conversas_envelopes_calculos_nem_copias_do_provedor(): void
    {
        ['agent' => $client, 'tenant' => $tenant, 'user' => $user] = $this->escritorio();
        $outro = $this->escritorio();
        $storage = app(StorageService::class);
        $arquivos = [];
        foreach ([[$tenant->id, $user->id], [$outro['tenant']->id, $outro['user']->id]] as [$tid, $uid]) {
            $base = ['tenantId' => $tid];
            $conta = FinancialAccount::admin()->where('tenantId', $tid)->firstOrFail();
            $conta->update(['chargeEnabled' => true, 'chargeProvider' => 'EFI', 'chargeSyncedAt' => Carbon::now(), 'chargeSyncFrom' => '2026-01-01', 'statementSyncedAt' => Carbon::now()]);
            $contato = Contact::admin()->create($base + ['kind' => 'PERSON', 'name' => 'Cliente', 'createdById' => $uid]);
            $processo = Matter::admin()->create($base + ['type' => 'CASE', 'title' => 'Ação', 'responsibleId' => $uid, 'createdById' => $uid]);
            foreach (['chat', 'gerado', 'demonstrativo'] as $nome) {
                $arquivos[$tid][$nome] = $storage->key($tid, 'limpeza', "$nome.pdf");
                $storage->put($arquivos[$tid][$nome], 'pdf', 'application/pdf');
            }
            $chat = CaptainChat::admin()->create($base + ['userId' => $uid, 'title' => 'Conversa', 'lastMessageAt' => Carbon::now()]);
            CaptainChatMessage::admin()->create($base + ['chatId' => $chat->id, 'role' => 'USER', 'content' => 'Pergunta', 'parts' => [['type' => 'attachment', 'name' => 'a.pdf', 'mime' => 'application/pdf', 'size' => 3, 'key' => $arquivos[$tid]['chat']]]]);
            CaptainChatMessage::admin()->create($base + ['chatId' => $chat->id, 'role' => 'ASSISTANT', 'content' => 'Resposta', 'proposals' => [['files' => [['key' => $arquivos[$tid]['gerado']]]]]]);
            CaptainRun::admin()->create($base + ['userId' => $uid, 'kind' => 'PLAYGROUND', 'context' => ['question' => 'x']]);
            CaptainContactInsight::admin()->create($base + ['contactId' => $contato->id, 'userId' => $uid, 'result' => ['x' => 1]]);
            OdsignEnvelope::admin()->create($base + ['odsignId' => 'env-'.self::uid(), 'subject' => 'Contrato', 'status' => 'completed', 'contactId' => $contato->id]);
            OdsignConnection::admin()->create($base + ['syncedUntil' => Carbon::now()->subMinutes(5)]);
            DebtCalculation::admin()->create($base + ['matterId' => $processo->id, 'description' => 'Dívida', 'createdById' => $uid, 'updateDate' => '2026-11-01', 'indexCode' => 'NONE', 'interestRule' => ['kind' => 'NONE'], 'penalty' => ['kind' => 'NONE'], 'attorneyFee' => ['kind' => 'NONE']]);
            RgpsCalculation::admin()->create($base + ['contactId' => $contato->id, 'kind' => 'BENEFICIOS', 'createdById' => $uid, 'pdfs' => ['tempo' => ['key' => $arquivos[$tid]['demonstrativo'], 'name' => 'd.pdf']]]);
            ProviderCharge::admin()->create($base + ['accountId' => $conta->id, 'provider' => 'EFI', 'externalId' => 'c1', 'contactId' => $contato->id, 'status' => 'RECEIVED', 'billingType' => 'BOLETO', 'value' => '10.00', 'payment' => ['id' => 'c1']]);
            ProviderStatementLine::admin()->create($base + ['accountId' => $conta->id, 'provider' => 'EFI', 'source' => 'PIX_IN', 'externalId' => 'e1', 'direction' => 'IN', 'amount' => '10.00', 'occurredAt' => Carbon::now(), 'counterpartName' => 'Cliente']);
            ProviderCustomerLink::admin()->create($base + ['accountId' => $conta->id, 'provider' => 'EFI', 'contactId' => $contato->id, 'externalCustomerId' => '1']);
            ProcessMonitoring::admin()->create($base + ['cnjNumber' => '10000000020268260100']);
            HearingSuggestionFeedback::admin()->create($base + ['userId' => $uid, 'vote' => 'UP', 'source' => 'USER', 'rule' => 'R', 'action' => 'CREATE', 'signature' => 's', 'movementText' => 'Audiência designada', 'suggestion' => []]);
        }
        $modelos = [CaptainChat::class, CaptainChatMessage::class, CaptainRun::class, CaptainContactInsight::class, OdsignEnvelope::class, DebtCalculation::class, RgpsCalculation::class,
            ProviderCharge::class, ProviderStatementLine::class, ProviderCustomerLink::class, ProcessMonitoring::class, HearingSuggestionFeedback::class];

        $client->post('/office/maintenance/cleanup-account', ['confirm' => $tenant->name])->assertOk()
            ->assertJson(['captainChats' => 1, 'odsignEnvelopes' => 1, 'calculations' => 2]);

        $sobras = array_filter(array_combine($modelos, array_map(static fn (string $m) => $m::admin()->where('tenantId', $tenant->id)->count(), $modelos)));
        $this->assertSame([], $sobras);
        foreach ($modelos as $modelo) {
            $this->assertGreaterThan(0, $modelo::admin()->where('tenantId', $outro['tenant']->id)->count(), $modelo);
        }
        foreach ($arquivos[$tenant->id] as $nome => $key) {
            $this->assertNull($storage->size($key), $nome);
            $this->assertSame(3, $storage->size($arquivos[$outro['tenant']->id][$nome]), $nome);
        }
        // A conta segue conectada: a próxima leitura refaz a cópia inteira, em vez de mostrar uma lista pela metade.
        $conta = FinancialAccount::admin()->where('tenantId', $tenant->id)->firstOrFail();
        $this->assertTrue($conta->chargeEnabled);
        $this->assertSame([null, null, null], [$conta->chargeSyncedAt, $conta->chargeSyncFrom, $conta->statementSyncedAt]);
        // A conferência do ODSign continua de agora: o que já existia lá não volta sozinho.
        $this->assertTrue(OdsignConnection::admin()->where('tenantId', $tenant->id)->firstOrFail()->syncedUntil->isFuture());
    }

    /** A captura relê os últimos dias e grava pelo id: sem o registro mínimo, as publicações apagadas voltariam com aviso novo. */
    public function test_limpeza_de_conta_nao_deixa_a_captura_trazer_de_volta_as_publicacoes(): void
    {
        ['agent' => $client, 'tenant' => $tenant, 'user' => $user] = $this->escritorio();
        $pesquisa = PublicationSearch::admin()->create([
            'tenantId' => $tenant->id, 'personKind' => 'PF', 'name' => 'Ana Prado', 'homonymRisk' => false, 'oabNumber' => '123456', 'oabUf' => 'SP',
            'scope' => 'ALL', 'states' => [], 'recipientIds' => [$user->id], 'isActive' => true, 'activeFrom' => Carbon::now()->subYear(), 'lastSyncAt' => Carbon::now()->subHour(),
        ]);
        $id = static fn (string $nome) => "djen_{$tenant->id}_$nome";
        foreach (['ontem' => ['DJEN', 1], 'semana' => ['DJEN', 7], 'antiga' => ['DJEN', 40], 'importada' => ['IMPORT', 1]] as $nome => [$origem, $dias]) {
            Publication::admin()->create(['id' => $id($nome), 'tenantId' => $tenant->id, 'searchId' => $pesquisa->id, 'source' => $origem, 'status' => 'ASSIGNED', 'publishedAt' => Carbon::now()->subDays($dias)->startOfDay(),
                'journal' => 'DJEN — TJSP', 'content' => 'Intimação de Fulano', 'cnjNumber' => '10000000020268260100', 'communicationType' => 'Intimação']);
        }
        CaptainPublicationTriage::admin()->create(['tenantId' => $tenant->id, 'publicationId' => $id('ontem'), 'status' => 'OK', 'result' => ['resumo' => 'Fulano']]);

        $client->post('/office/maintenance/cleanup-account', ['confirm' => $tenant->name])->assertOk();

        $restantes = Publication::admin()->where('tenantId', $tenant->id)->orderBy('id')->get();
        $this->assertSame([$id('ontem'), $id('semana')], $restantes->pluck('id')->all());
        foreach ($restantes as $p) {
            $this->assertSame(['EXCLUDED', '', null, null, null, null], [$p->status, $p->content, $p->journal, $p->cnjNumber, $p->matterId, $p->communicationType]);
        }
        $this->assertSame(0, CaptainPublicationTriage::admin()->where('tenantId', $tenant->id)->count());
        // Nada aparece na tela, e a pesquisa segue lendo desde o mesmo ponto: publicação atrasada do tribunal não se perde.
        $client->get('/publications/counts')->assertOk()->assertJson(['RECEIVED' => 0, 'ASSIGNED' => 0, 'REJECTED' => 0]);
        $depois = PublicationSearch::admin()->findOrFail($pesquisa->id);
        $this->assertTrue($depois->isActive);
        $this->assertEquals($pesquisa->activeFrom, $depois->activeFrom);
    }
}
