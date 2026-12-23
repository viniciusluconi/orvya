<?php

namespace Tests\Feature;

use App\Models\FinancialAccount;
use App\Modules\Charges\ChargeProviderRegistry;
use App\Modules\Charges\ProviderChargeMirrorService;
use Illuminate\Support\Facades\Redis;
use Tests\TestCase;

/** Espelho das cobranças da Efí: continua servindo quando a sincronização falha, está ocupada ou é grande demais. */
class CobrancaEspelhoTest extends TestCase
{
    use CobrancaListaFixtures;

    /** @return list<string> */
    private function calls(string $pattern): array
    {
        return array_values(array_filter(array_column($this->efi->requests, 'path'), static fn ($p) => (bool) preg_match($pattern, $p)));
    }

    public function test_periodo_absurdo_nao_percorre_mais_de_cinco_anos(): void
    {
        $t = $this->office();
        $this->list($t);
        $before = count($this->efi->requests);
        $this->list($t, ['from' => '1900-01-01']);
        $this->assertLessThan(60, count($this->efi->requests) - $before);
        $this->assertSame(self::day(-ProviderChargeMirrorService::MAX_COVER_DAYS), FinancialAccount::admin()->findOrFail($t['id'])->chargeSyncFrom);
        $before = count($this->efi->requests);
        $this->list($t, ['from' => '1900-01-01']);
        $this->assertCount($before, $this->efi->requests);
    }

    public function test_pagas_sem_data_nao_gastam_o_limite_de_consultas_para_sempre(): void
    {
        $t = $this->office();
        for ($i = 0; $i < 60; $i++) {
            $this->efi->addExternal(['total' => 5000, 'status' => 'settled', 'customer' => ['name' => 'Fora', 'cpf' => '52998224725']]);
        }
        $sync = function () use ($t): array {
            $this->efi->requests = [];
            $t['client']->post('/financial/charges/sync', ['accountId' => $t['id']])->assertStatus(200);

            return $this->calls('#^/v1/charge/\d+$#');
        };
        $first = $sync();
        $second = $sync();
        $this->assertSame([50, 10, 60, 0], [count($first), count($second), count(array_unique([...$first, ...$second])), count($sync())]);
    }

    public function test_so_o_dono_solta_a_trava_da_sincronizacao(): void
    {
        $t = $this->office();
        $key = "efi:mirror:lock:{$t['id']}";
        $gw = new class($key)
        {
            public function __construct(private string $key) {}

            public function listCreated(string $begin, string $end): array
            {
                Redis::connection()->set($this->key, 'outra', 'EX', 30);

                return [];
            }
        };
        $this->app->instance(ChargeProviderRegistry::class, new class($gw) extends ChargeProviderRegistry
        {
            public function __construct(private object $gw) {}

            public function forAccount(mixed $a): object
            {
                return $this->gw;
            }
        });
        app(ProviderChargeMirrorService::class)->sync(FinancialAccount::admin()->findOrFail($t['id']), 60);
        $this->assertSame('outra', Redis::connection()->get($key));
        Redis::connection()->del($key);
    }
}
