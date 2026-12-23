<?php

namespace Tests\Feature;

use App\Models\FinancialAccount;
use App\Models\ProviderCharge;
use App\Modules\Charges\ChargeProviderRegistry;
use App\Modules\Charges\ProviderChargeMirrorService;
use Illuminate\Support\Carbon;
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

    /** 02-1b-14: a Efí fora do ar não esconde as cobranças que o Orvya já tem. */
    public function test_efi_fora_do_ar_serve_o_que_ja_foi_sincronizado_e_avisa(): void
    {
        $t = $this->office();
        $this->charge($t);
        $ok = $this->list($t);
        $this->assertSame([1, null], [$ok['total'], $ok['mirror']['problem']]);
        $this->charge($t);
        $this->efi->failNext['/v1/charges'] = ['status' => 429];
        $list = $this->list($t);
        $this->assertSame([1, 'UNAVAILABLE'], [$list['total'], $list['mirror']['problem']]);
        $this->assertNotEmpty($list['mirror']['message']);
        $this->assertEqualsWithDelta(strtotime($ok['mirror']['syncedAt']), strtotime($list['mirror']['syncedAt']), 1);

        // Os cartões, a planilha e a ficha do contato saem do mesmo espelho, sem insistir na Efí a cada consulta.
        $before = count($this->calls('#^/v1/charges$#'));
        $summary = $t['client']->get("/financial/charges/summary?accountId={$t['id']}")->assertStatus(200);
        $this->assertSame([1, 'UNAVAILABLE'], [$summary->json('groups.PENDING.count'), $summary->json('mirror.problem')]);
        // A planilha segue para fora do Orvya (e vira o PDF do relatório): o aviso vai dentro dela.
        [$notice, $row] = $this->sheet($t);
        $this->assertSame(['Aviso', '', '90,00'], [$notice['Situação'], $notice['Valor'], $row['Valor']]);
        $this->assertStringContainsString($list['mirror']['message'], $notice['Descrição']);
        $this->assertStringContainsString(Carbon::parse($list['mirror']['syncedAt'])->setTimezone('America/Sao_Paulo')->format('d/m/Y \à\s H:i'), $notice['Descrição']);
        $contact = $t['client']->get("/financial/charges/contacts/{$t['contact']->id}")->assertStatus(200);
        $this->assertSame([1, 'UNAVAILABLE'], [count($contact->json('items')), $contact->json('accounts.0.mirror.problem')]);
        $this->assertCount($before, $this->calls('#^/v1/charges$#'));

        // Sincronizar tenta na hora; dando certo, o aviso sai e a cobrança nova aparece.
        $t['client']->post('/financial/charges/sync', ['accountId' => $t['id']])->assertStatus(200);
        $list = $this->list($t);
        $this->assertSame([2, null], [$list['total'], $list['mirror']['problem']]);
        $this->assertSame(['90,00', '90,00'], array_column($this->sheet($t), 'Valor'));
    }

    public function test_conta_nunca_sincronizada_mostra_o_erro_da_efi(): void
    {
        $t = $this->office();
        ProviderCharge::admin()->where('accountId', $t['id'])->delete();
        FinancialAccount::admin()->where('id', $t['id'])->update(['chargeSyncedAt' => null, 'chargeSyncFrom' => null]);
        $this->efi->failNext['/v1/charges'] = ['status' => 429];
        $t['client']->get("/financial/charges?accountId={$t['id']}")->assertStatus(429);
        $this->assertSame(0, $this->list($t)['total']);
    }

    /** 02-1b-16: com outra sincronização em andamento, a leitura não prende a tela e diz que a lista pode estar incompleta. */
    public function test_sincronizacao_em_andamento_serve_o_espelho_e_avisa(): void
    {
        if (! function_exists('App\Modules\Charges\usleep')) {
            eval('namespace App\Modules\Charges; function usleep(int $us): void { if (empty($GLOBALS["orvyaChargesNoSleep"])) { \usleep($us); } }');
        }
        $t = $this->office();
        $this->charge($t);
        $this->list($t);
        $this->charge($t);
        Redis::connection()->set("efi:mirror:lock:{$t['id']}", 'outra', 'EX', 30);
        $GLOBALS['orvyaChargesNoSleep'] = true;
        try {
            $list = $this->list($t);
            $sheet = $this->sheet($t);
        } finally {
            $GLOBALS['orvyaChargesNoSleep'] = false;
            Redis::connection()->del("efi:mirror:lock:{$t['id']}");
        }
        $this->assertSame([1, 'BUSY'], [$list['total'], $list['mirror']['problem']]);
        $this->assertSame([2, 'Aviso'], [count($sheet), $sheet[0]['Situação']]);
        $this->assertStringContainsString('em andamento', $sheet[0]['Descrição']);
        $this->assertSame([2, null], [($after = $this->list($t))['total'], $after['mirror']['problem']]);
    }

    /** 02-1b-15 e 02-T2-41: "Todo o período" cobre as emitidas desde uma data, que a tela precisa dizer. */
    public function test_lista_cartoes_e_ficha_do_contato_dizem_desde_quando_ha_cobrancas(): void
    {
        $t = $this->office();
        $from = $this->list($t)['mirror']['from'];
        $this->assertSame(self::day(-ProviderChargeMirrorService::FULL_SYNC_DAYS), $from);
        $this->assertSame($from, $t['client']->get("/financial/charges/summary?accountId={$t['id']}")->json('mirror.from'));
        $this->assertSame($from, $t['client']->get("/financial/charges/contacts/{$t['contact']->id}")->json('accounts.0.mirror.from'));
        $old = self::day(-690);
        $this->efi->addExternal(['total' => 5000, 'created_at' => self::day(-700).' 10:00:00', 'expire_at' => $old, 'status' => 'unpaid', 'customer' => ['name' => 'Antigo', 'cpf' => '52998224725']]);
        $list = $this->list($t, ['from' => $old]);
        $this->assertSame([1, self::day(-690 - 365)], [$list['total'], $list['mirror']['from']]);

        // Sem espelho (Asaas), a consulta vai direto ao provedor e não há o que avisar.
        $this->assertNull($this->list($this->office('ASAAS', 'SIMULATED'))['mirror']);
    }

    /** 02-1b-26: data digitada errada não vira centenas de consultas. */
    public function test_periodo_absurdo_nao_percorre_mais_de_cinco_anos(): void
    {
        $t = $this->office();
        $this->list($t);
        $before = count($this->efi->requests);
        $list = $this->list($t, ['from' => '1900-01-01']);
        $this->assertLessThan(60, count($this->efi->requests) - $before);
        $this->assertSame(self::day(-ProviderChargeMirrorService::MAX_COVER_DAYS), $list['mirror']['from']);
        $before = count($this->efi->requests);
        $this->list($t, ['from' => '1900-01-01']);
        $this->assertCount($before, $this->efi->requests);
    }

    /** 02-1b-26: o limite de 5 anos não pode parecer falta de cobrança; o período inteiro dentro dele não avisa nada. */
    public function test_periodo_alem_dos_cinco_anos_diz_que_foi_cortado(): void
    {
        $t = $this->office();
        $this->efi->addExternal(['total' => 5000, 'created_at' => self::day(-2500).' 10:00:00', 'expire_at' => self::day(-2490), 'status' => 'settled', 'customer' => ['name' => 'Antigo', 'cpf' => '52998224725']]);
        $limited = fn (array $q) => [$this->list($t, $q)['mirror']['limited'], $t['client']->get('/financial/charges/summary?'.http_build_query(['accountId' => $t['id']] + $q))->assertStatus(200)->json('mirror.limited'), $t['client']->get('/reports/charges/count?'.http_build_query(['filters' => json_encode(['accountId' => $t['id']] + $q)]))->assertStatus(200)->json('mirror.limited')];
        $none = [false, false, false];
        $all = [true, true, true];
        $this->assertSame([$none, $none], [$limited([]), $limited(['from' => self::day(0)])]);
        $within = self::day(365 - ProviderChargeMirrorService::MAX_COVER_DAYS);
        $this->assertSame($none, $limited(['from' => $within]));
        $this->assertSame(0, $this->list($t, $old = ['from' => self::day(-2600), 'to' => self::day(-2400)])['total']);
        $this->assertSame($all, $limited($old));
        $sheet = $this->sheet($t, $old);
        $this->assertSame([1, 'Aviso'], [count($sheet), $sheet[0]['Situação']]);
        $this->assertStringContainsString('últimos 5 anos', $sheet[0]['Descrição']);
        // O que vence depois do limite pode ter sido emitido antes dele.
        $this->assertSame($all, $limited(['from' => self::day(364 - ProviderChargeMirrorService::MAX_COVER_DAYS)]));
        // "Todo o período", com a busca já no limite: não há como trazer as anteriores.
        $this->assertSame([$all, $none], [$limited([]), $limited(['from' => $within])]);
    }

    /** 02-1b-13: a paga sem data no provedor é consultada uma vez, e a vez passa para as seguintes. */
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

    /** 02-1b-24: a sincronização que passou do prazo da trava não solta a trava de quem a pegou depois. */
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
