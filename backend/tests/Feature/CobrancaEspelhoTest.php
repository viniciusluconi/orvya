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
