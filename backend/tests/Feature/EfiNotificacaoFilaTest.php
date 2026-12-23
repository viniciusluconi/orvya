<?php

namespace Tests\Feature;

use App\Core\Jobs\HandlerJob;
use App\Core\Jobs\JobsService;
use App\Models\ProviderCharge;
use App\Modules\Efi\EfiClient;
use Illuminate\Http\Client\ConnectionException;
use Illuminate\Support\Facades\Http;
use Illuminate\Support\Facades\Queue;
use Tests\TestCase;

/** A notificação da Efí é confirmada na hora; a consulta, que pode levar minutos, roda na fila. */
class EfiNotificacaoFilaTest extends TestCase
{
    use EfiExtratoCenario;

    protected function setUp(): void
    {
        parent::setUp();
        EfiClient::resetTokens();
        $this->fakePix();
    }

    public function test_confirma_sem_consultar_a_efi_e_processa_na_fila(): void
    {
        $t = $this->office();
        $down = true;
        $calls = 0;
        $efi = new EfiFake('https://efi-fake.test');
        $charge = $efi->addExternal(['total' => 9000, 'customer' => ['name' => 'Pagador', 'cpf' => '52998224725']]);
        $token = $efi->transition($charge['charge_id'], 'paid', ['value' => 9000]);
        Http::fake(['cobrancas-h.api.efipay.com.br/*' => function ($r) use (&$down, &$calls, $efi) {
            $calls++;
            if ($down) {
                throw new ConnectionException('cURL error 28: Operation timed out');
            }

            return (fn () => $this->handle($r))->call($efi);
        }]);

        Queue::fake([HandlerJob::class]);
        $this->call('POST', "/api/v1/webhooks/efi/tenant/{$t['tenant']->id}/{$t['token']}", [], [], [], ['CONTENT_TYPE' => 'application/x-www-form-urlencoded'], "notification=$token")
            ->assertStatus(200)->assertJsonPath('received', true);
        self::assertSame(0, $calls);

        $jobs = Queue::pushed(HandlerJob::class, static fn (HandlerJob $j) => $j->jobName === 'efi.notification.fetch');
        self::assertCount(1, $jobs);
        self::assertSame(8, $jobs[0]->tries);
        self::assertNull($jobs[0]->delay);
        $down = false;
        app(JobsService::class)->execute($jobs[0]->jobId, $jobs[0]->jobName, $jobs[0]->data, 0, $jobs[0]->tries, []);
        self::assertSame('RECEIVED', ProviderCharge::admin()->where('accountId', $t['account']->id)->where('externalId', (string) $charge['charge_id'])->value('status'));
    }
}
