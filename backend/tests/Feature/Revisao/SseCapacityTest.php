<?php

namespace Tests\Feature\Revisao;

use App\Core\Services\SseCapacity;
use Illuminate\Support\Facades\Redis;
use Tests\TestCase;

/**
 * REV-001: o pool de conexões longas deixa processos livres para quem chega com ele cheio. Antes só havia a prova
 * manual no demo (20 conexões simultâneas); aqui a contagem de vagas é conferida sem depender do PHP-FPM.
 */
class SseCapacityTest extends TestCase
{
    private const KEY = 'sse:pool:streams';

    private string|false $children;

    protected function setUp(): void
    {
        parent::setUp();
        $this->children = getenv('PHP_FPM_SSE_MAX_CHILDREN');
        putenv('PHP_FPM_SSE_MAX_CHILDREN=5');
        Redis::connection()->client()->del(self::KEY);
    }

    protected function tearDown(): void
    {
        Redis::connection()->client()->del(self::KEY);
        putenv($this->children === false ? 'PHP_FPM_SSE_MAX_CHILDREN' : "PHP_FPM_SSE_MAX_CHILDREN={$this->children}");
        parent::tearDown();
    }

    public function test_reserva_processos_livres_e_libera_a_vaga_ao_sair(): void
    {
        $this->assertSame(3, SseCapacity::limit(), '5 processos menos os 2 reservados');
        $slots = [SseCapacity::acquire(), SseCapacity::acquire(), SseCapacity::acquire()];
        $this->assertNotContains(null, $slots);
        $this->assertCount(3, array_unique($slots));
        $this->assertNull(SseCapacity::acquire(), 'com as vagas ocupadas, a conexão nova recebe resposta imediata em vez de ficar na fila');

        SseCapacity::release($slots[0]);
        $this->assertNotNull($again = SseCapacity::acquire());
        $this->assertNull(SseCapacity::acquire());
        SseCapacity::release($again);
        SseCapacity::release($slots[1]);
        SseCapacity::release($slots[2]);
        $this->assertSame(0, (int) Redis::connection()->client()->zCard(self::KEY));
    }

    public function test_vaga_de_processo_morto_expira_e_a_renovada_continua(): void
    {
        [$alive, $dead, $third] = [SseCapacity::acquire(), SseCapacity::acquire(), SseCapacity::acquire()];
        $this->assertNull(SseCapacity::acquire());
        // O processo de `$dead` morreu sem liberar: a validade (60 s) venceu e ele não renovou.
        Redis::connection()->client()->zAdd(self::KEY, 1, $dead);
        SseCapacity::refresh($alive);

        $this->assertNotNull(SseCapacity::acquire(), 'a vaga vencida é recolhida na próxima reserva');
        $members = Redis::connection()->client()->zRange(self::KEY, 0, -1);
        $this->assertContains($alive, $members);
        $this->assertContains($third, $members);
        $this->assertNotContains($dead, $members);
    }

    public function test_limite_padrao_segue_o_pool_do_compose(): void
    {
        putenv('PHP_FPM_SSE_MAX_CHILDREN');
        $this->assertSame(14, SseCapacity::limit());
        putenv('PHP_FPM_SSE_MAX_CHILDREN=1');
        $this->assertSame(1, SseCapacity::limit(), 'nunca zero vagas');
    }
}
