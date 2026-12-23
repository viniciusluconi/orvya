<?php

namespace Tests\Feature;

use App\Core\Context\Ctx;
use App\Core\Jobs\HandlerJob;
use App\Models\Bill;
use App\Models\Document;
use App\Models\FinancialAccount;
use App\Models\FinancialEntry;
use App\Models\Matter;
use App\Modules\Asaas\AsaasService;
use App\Modules\Asaas\ChargeSlipArchive;
use App\Modules\Asaas\SimulatedAsaasGateway;
use App\Modules\Asaas\TenantAsaasService;
use App\Modules\Asaas\TenantChargesService;
use App\Modules\Asaas\WebhooksService;
use Illuminate\Http\Client\Request as HttpRequest;
use Illuminate\Support\Facades\Http;
use Illuminate\Support\Facades\Queue;
use ReflectionMethod;
use Tests\TestCase;

/** O boleto guardado nos documentos acompanha a cobrança: mudou, o antigo fica marcado e o novo entra; cancelou, fica marcado. */
class BoletoArquivadoTest extends TestCase
{
    use AsaasFixtures;

    private int $done = 0;

    private function setupOffice(string $provider = 'ASAAS'): array
    {
        Queue::fake();
        Http::fake(['*/v1/pdf/boletos' => static fn (HttpRequest $q) => Http::response(['pdfBase64' => base64_encode('%PDF-1.7 '.json_encode($q['items'][0]['simulated']['payment'])), 'failed' => []])]);
        $t = $this->tenantWithCharge();
        $this->giveDocument($t);
        $t['client']->post("/financial/accounts/{$t['account']->id}/charge-provider/connect", ['provider' => $provider, 'environment' => 'SIMULATED'])->assertStatus(200);

        return $t;
    }

    private function issue(array $t, array $extra = []): array
    {
        $charge = $t['client']->post('/financial/charges', $extra + ['accountId' => $t['account']->id, 'contactId' => $t['contact']->id, 'billingType' => 'BOLETO', 'value' => '150.00', 'dueDate' => self::addDays(self::todaySP(), 5), 'description' => 'Consulta'])->assertStatus(201)->json();
        $this->runJobs($t);

        return $charge;
    }

    /** Roda os jobs de arquivamento que ainda não rodaram. */
    private function runJobs(array $t): void
    {
        $jobs = Queue::pushed(HandlerJob::class, static fn (HandlerJob $job) => $job->jobName === ChargeSlipArchive::JOB)->values();
        foreach ($jobs->slice($this->done) as $job) {
            Ctx::runAsTenant($t['tenant']->id, static fn () => app(ChargeSlipArchive::class)->run($job->data));
        }
        $this->done = $jobs->count();
    }

    /** @return list<string> */
    private function documents(array $t): array
    {
        return Document::admin()->where('tenantId', $t['tenant']->id)->orderBy('createdAt')->orderBy('description')->pluck('description')->all();
    }

    private static function br(int $days): string
    {
        return implode('/', array_reverse(explode('-', self::addDays(self::todaySP(), $days))));
    }

    public function test_alterar_a_cobranca_guarda_o_boleto_novo_e_marca_o_antigo(): void
    {
        $t = $this->setupOffice();
        $id = $this->issue($t)['id'];
        $this->assertSame(['Boleto: Consulta — vence '.self::br(5)], $this->documents($t));
        $t['client']->put("/financial/charges/$id", ['accountId' => $t['account']->id, 'billingType' => 'BOLETO', 'value' => '200.00', 'dueDate' => self::addDays(self::todaySP(), 9), 'description' => 'Consulta'])->assertStatus(200);
        $this->assertSame(['Boleto substituído: Consulta — vence '.self::br(5)], $this->documents($t));
        $this->runJobs($t);
        $this->assertSame(['Boleto substituído: Consulta — vence '.self::br(5), 'Boleto: Consulta — vence '.self::br(9)], $this->documents($t));
        [$old, $new] = Document::admin()->where('tenantId', $t['tenant']->id)->orderBy('createdAt')->get()->all();
        $this->assertStringStartsWith('Boleto substituído ', $old->fileName);
        $this->assertSame([$t['contact']->id, "boleto:asaas:$id"], [$new->contactId, $new->sourceKey]);

        // Alterada para Pix: não há boleto novo, e o que está guardado deixa de valer.
        $t['client']->put("/financial/charges/$id", ['accountId' => $t['account']->id, 'billingType' => 'PIX', 'value' => '200.00', 'dueDate' => self::addDays(self::todaySP(), 9), 'description' => 'Consulta'])->assertStatus(200);
        $this->runJobs($t);
        $this->assertSame(['Boleto substituído: Consulta — vence '.self::br(5), 'Boleto substituído: Consulta — vence '.self::br(9)], $this->documents($t));
    }

    /** Altera a cobrança (vencimento em 9 dias) e roda os jobs do boleto. */
    private function edit(array $t, string $id, string $billingType, string $description = 'Consulta'): void
    {
        $t['client']->put("/financial/charges/$id", ['accountId' => $t['account']->id, 'billingType' => $billingType, 'value' => '150.00', 'dueDate' => self::addDays(self::todaySP(), 9), 'description' => $description])->assertStatus(200);
        $this->runJobs($t);
    }

    public function test_cobranca_que_passa_a_ter_boleto_na_alteracao_tem_o_pdf_guardado(): void
    {
        $t = $this->setupOffice();
        $pix = $this->issue($t, ['billingType' => 'PIX'])['id'];
        $this->assertSame([], $this->documents($t));
        $this->edit($t, $pix, 'BOLETO', 'Parecer');
        $this->assertSame(['Boleto: Parecer — vence '.self::br(9)], $this->documents($t));
        $this->assertSame($t['contact']->id, Document::admin()->where('sourceKey', "boleto:asaas:$pix")->value('contactId'));

        // Boleto que virou Pix e voltou a ser boleto, mais de uma vez.
        $boleto = $this->issue($t)['id'];
        foreach ([1, 2] as $_) {
            $this->edit($t, $boleto, 'PIX');
            $this->assertSame(0, Document::admin()->where('sourceKey', "boleto:asaas:$boleto")->count());
            $this->edit($t, $boleto, 'BOLETO');
            $this->assertSame(['Boleto: Consulta — vence '.self::br(9)], Document::admin()->where('sourceKey', "boleto:asaas:$boleto")->pluck('description')->all());
        }
    }

    public function test_boleto_regravado_leva_a_descricao_nova_no_nome(): void
    {
        $t = $this->setupOffice();
        FinancialAccount::admin()->where('id', $t['account']->id)->update(['chargeSettings' => ['instructions' => 'Não receber após 30 dias.']]);
        $id = $this->issue($t, ['description' => 'Texto velho'])['id'];
        $current = static fn () => Document::admin()->where('sourceKey', "boleto:asaas:$id")->value('description');
        // O formulário de alteração traz a descrição já com as instruções da conta, que não entram no nome.
        $this->edit($t, $id, 'BOLETO', 'Texto novo — Não receber após 30 dias.');
        $this->assertSame('Boleto: Texto novo — vence '.self::br(9), $current());
        $this->edit($t, $id, 'BOLETO', '');
        $this->assertSame("Boleto: {$t['contact']->name} — vence ".self::br(9), $current());
        $this->edit($t, $id, 'BOLETO', 'Parecer');
        $this->assertSame('Boleto: Parecer — vence '.self::br(9), $current());

        // O nome que a pessoa deu ao documento fica.
        Document::admin()->where('sourceKey', "boleto:asaas:$id")->update(['description' => 'Cobrança da Maria']);
        $this->edit($t, $id, 'BOLETO', 'Outro texto');
        $this->assertSame('Cobrança da Maria — vence '.self::br(9), $current());
    }

    public function test_remover_a_cobranca_marca_o_boleto_como_cancelado(): void
    {
        $t = $this->setupOffice();
        $a = $this->issue($t)['id'];
        $b = $this->issue($t, ['description' => 'Parecer'])['id'];
        $t['client']->del("/financial/charges/$a?accountId={$t['account']->id}")->assertStatus(204);
        $t['client']->post('/financial/charges/bulk-delete', ['accountId' => $t['account']->id, 'ids' => [$b]])->assertStatus(200)->assertJsonPath('removed', 1);
        $this->assertEqualsCanonicalizing(['Boleto cancelado: Consulta — vence '.self::br(5), 'Boleto cancelado: Parecer — vence '.self::br(5)], $this->documents($t));
    }

    public function test_cancelar_pelo_lancamento_marca_o_boleto(): void
    {
        $t = $this->setupOffice();
        $t['client']->post("/financial/entries/{$t['entry']->id}/charge", ['billingType' => 'BOLETO'])->assertStatus(201);
        $this->runJobs($t);
        $t['client']->del("/financial/entries/{$t['entry']->id}/charge")->assertStatus(204);
        $this->assertStringStartsWith('Boleto cancelado: Honorários iniciais — vence ', $this->documents($t)[0]);
        // Emitida outra vez, o boleto novo entra sem marca.
        $t['client']->post("/financial/entries/{$t['entry']->id}/charge", ['billingType' => 'BOLETO'])->assertStatus(201);
        $this->runJobs($t);
        $this->assertStringStartsWith('Boleto: Honorários iniciais — vence ', $this->documents($t)[1]);
        $t['client']->del('/financial/charges/'.$t['client']->get("/financial/entries/{$t['entry']->id}/charge")->json('chargeExternalId')."?accountId={$t['account']->id}")->assertStatus(204);
        $this->assertStringStartsWith('Boleto cancelado: ', $this->documents($t)[1]);
    }

    public function test_carne_vencimento_da_parcela_e_cancelamento(): void
    {
        $t = $this->setupOffice('EFI');
        $first = $this->issue($t, ['billingType' => 'CARNET', 'value' => '90.00', 'installmentCount' => 3]);
        $this->assertCount(3, $this->documents($t));
        $t['client']->post("/financial/charges/{$first['id']}/due-date", ['accountId' => $t['account']->id, 'dueDate' => self::addDays(self::todaySP(), 8)])->assertStatus(200);
        $this->runJobs($t);
        $docs = $this->documents($t);
        $this->assertCount(4, $docs);
        $this->assertContains('Boleto substituído (parcela 1 de 3): Consulta — vence '.self::br(5), $docs);
        $this->assertContains('Boleto (parcela 1 de 3): Consulta — vence '.self::br(8), $docs);
        $this->assertSame(1, Document::admin()->where('tenantId', $t['tenant']->id)->where('fileName', 'Boleto parcela 1 '.str_replace('/', '-', self::br(8)).'.pdf')->count());

        $t['client']->post("/financial/charges/carnets/{$first['installment']}/cancel", ['accountId' => $t['account']->id])->assertStatus(200);
        $this->assertCount(3, array_filter($this->documents($t), static fn ($d) => str_starts_with($d, 'Boleto cancelado (parcela ')));
    }

    public function test_remover_o_carne_inteiro_marca_as_parcelas_em_aberto(): void
    {
        $t = $this->setupOffice('EFI');
        $first = $this->issue($t, ['billingType' => 'CARNET', 'value' => '90.00', 'installmentCount' => 3]);
        $t['client']->post("/financial/charges/{$first['id']}/settle", ['accountId' => $t['account']->id])->assertStatus(200);
        Ctx::runAsTenant($t['tenant']->id, static fn () => app(TenantChargesService::class)->remove("carnet:{$first['installment']}", $t['account']->id));
        $docs = $this->documents($t);
        $this->assertCount(2, array_filter($docs, static fn ($d) => str_starts_with($d, 'Boleto cancelado (parcela ')));
        $this->assertCount(1, array_filter($docs, static fn ($d) => str_starts_with($d, 'Boleto (parcela 1 de 3)')));
    }

    public function test_documento_renomeado_ou_na_lixeira(): void
    {
        $t = $this->setupOffice();
        $a = $this->issue($t)['id'];
        $b = $this->issue($t, ['description' => 'Parecer'])['id'];
        Document::admin()->where('sourceKey', "boleto:asaas:$a")->update(['description' => 'Cobrança da Maria']);
        Document::admin()->where('sourceKey', "boleto:asaas:$b")->update(['deletedAt' => now()]);
        foreach ([$a, $b] as $id) {
            $t['client']->del("/financial/charges/$id?accountId={$t['account']->id}")->assertStatus(204);
        }
        $this->assertEqualsCanonicalizing(['Boleto cancelado — Cobrança da Maria', 'Boleto: Parecer — vence '.self::br(5)], $this->documents($t));
    }

    private function event(array $t, string $event, array $payment): void
    {
        app(WebhooksService::class)->ingest(['scope' => 'TENANT', 'provider' => 'ASAAS', 'tenantId' => $t['tenant']->id, 'accountId' => $t['account']->id, 'payload' => TenantAsaasService::simulatedPayload($event, $payment)], ['inline' => 'await']);
    }

    private function gateway(array $t): SimulatedAsaasGateway
    {
        return app(AsaasService::class)->simulatedForAccount($t['account']->id);
    }

    /** Lançamento com boleto emitido e já guardado. */
    private function issuedEntry(array $t): string
    {
        $id = $t['client']->post("/financial/entries/{$t['entry']->id}/charge", ['billingType' => 'BOLETO'])->assertStatus(201)->json('chargeExternalId');
        $this->runJobs($t);

        return $id;
    }

    public function test_marcar_a_fatura_como_paga_cancelando_a_cobranca_marca_o_boleto(): void
    {
        $t = $this->setupOffice();
        $bill = Bill::admin()->create(['tenantId' => $t['tenant']->id, 'number' => 7, 'clientId' => $t['contact']->id, 'issueDate' => now(), 'dueDate' => self::addDays(self::todaySP(), 5), 'grossValue' => '1500.00', 'taxes' => [], 'netValue' => '1500.00', 'status' => 'OPEN', 'entryId' => $t['entry']->id]);
        FinancialEntry::admin()->where('id', $t['entry']->id)->update(['billId' => $bill->id]);
        $t['client']->post("/financial/bills/{$bill->id}/charge", ['billingType' => 'BOLETO'])->assertStatus(201);
        $this->runJobs($t);
        $this->assertStringStartsWith('Boleto: Fatura nº 7 — vence ', $this->documents($t)[0]);
        $t['client']->post("/financial/bills/{$bill->id}/mark-paid", ['date' => self::todaySP(), 'cancelCharge' => true])->assertStatus(200);
        $this->assertStringStartsWith('Boleto cancelado: Fatura nº 7 — vence ', $this->documents($t)[0]);
    }

    public function test_cancelada_e_restaurada_no_provedor_acompanham_o_boleto_guardado(): void
    {
        $t = $this->setupOffice();
        $id = $this->issuedEntry($t);
        $gw = $this->gateway($t);
        $payment = $gw->getPayment($id);
        $gw->deletePayment($id);
        $this->event($t, 'PAYMENT_DELETED', ['deleted' => true] + $payment);
        $this->assertStringStartsWith('Boleto cancelado: Honorários iniciais', $this->documents($t)[0]);
        (new ReflectionMethod(SimulatedAsaasGateway::class, 'write'))->invoke($gw, 'payment', $id, $payment);
        $this->event($t, 'PAYMENT_RESTORED', $payment);
        $this->runJobs($t);
        $this->assertStringStartsWith('Boleto: Honorários iniciais', $this->documents($t)[1]);

        // Cobrança avulsa: não há registro no Financeiro, mas o boleto também está guardado.
        $loose = $this->issue($t, ['description' => 'Parecer'])['id'];
        $this->event($t, 'PAYMENT_DELETED', ['deleted' => true] + $gw->getPayment($loose));
        $this->assertContains('Boleto cancelado: Parecer — vence '.self::br(5), $this->documents($t));
    }

    public function test_avulsa_cancelada_e_restaurada_no_provedor_volta_a_ter_o_boleto(): void
    {
        $t = $this->setupOffice();
        $gw = $this->gateway($t);
        $ida = function (string $id, int $vezes = 1) use ($t, $gw): void {
            $payment = $gw->getPayment($id);
            $gw->deletePayment($id);
            $this->event($t, 'PAYMENT_DELETED', ['deleted' => true] + $payment);
            (new ReflectionMethod(SimulatedAsaasGateway::class, 'write'))->invoke($gw, 'payment', $id, $payment);
            for ($i = 0; $i < $vezes; $i++) {
                $this->event($t, 'PAYMENT_RESTORED', $payment);
            }
            $this->runJobs($t);
        };
        $id = $this->issue($t, ['description' => 'Parecer'])['id'];
        $matter = Matter::admin()->create(['tenantId' => $t['tenant']->id, 'type' => 'LAWSUIT', 'title' => 'Processo', 'responsibleId' => $t['user']->id, 'createdById' => $t['user']->id]);
        Document::admin()->where('sourceKey', "boleto:asaas:$id")->update(['matterId' => $matter->id]);
        $ida($id, 2);
        $this->assertSame(['Boleto cancelado: Parecer — vence '.self::br(5), 'Boleto: Parecer — vence '.self::br(5)], $this->documents($t));
        $novo = Document::admin()->where('sourceKey', "boleto:asaas:$id")->firstOrFail();
        $this->assertSame([$t['contact']->id, $matter->id], [$novo->contactId, $novo->matterId]);
        // Outra vez, e com o nome que a pessoa deu ao documento.
        $novo->update(['description' => 'Cobrança da Maria']);
        $ida($id);
        $this->assertSame('Cobrança da Maria — vence '.self::br(5), Document::admin()->where('sourceKey', "boleto:asaas:$id")->value('description'));

        // O boleto que a pessoa mandou para a lixeira não volta.
        $outro = $this->issue($t)['id'];
        Document::admin()->where('sourceKey', "boleto:asaas:$outro")->update(['deletedAt' => now()]);
        $antes = count($this->documents($t));
        $ida($outro);
        $this->assertCount($antes, $this->documents($t));
    }

    public function test_alterada_no_provedor_o_boleto_novo_entra_uma_vez_so(): void
    {
        $t = $this->setupOffice();
        $id = $this->issuedEntry($t);
        $gw = $this->gateway($t);
        // Aviso de atualização sem mudança no boleto: o guardado continua valendo.
        $this->event($t, 'PAYMENT_UPDATED', $gw->getPayment($id));
        $this->runJobs($t);
        $this->assertCount(1, $this->documents($t));
        $gw->mutateSilently($id, ['value' => 1600]);
        foreach ([1, 2] as $_) {
            $this->event($t, 'PAYMENT_UPDATED', $gw->getPayment($id));
            $this->runJobs($t);
            $docs = $this->documents($t);
            $this->assertCount(2, $docs);
            $this->assertStringStartsWith('Boleto substituído: Honorários iniciais', $docs[0]);
            $this->assertStringStartsWith('Boleto: Honorários iniciais', $docs[1]);
        }
    }
}
