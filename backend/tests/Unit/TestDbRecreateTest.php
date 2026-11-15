<?php

namespace Tests\Unit;

use App\Core\Console\TestDbCommand;
use PHPUnit\Framework\TestCase;

/**
 * `orvya:test-db` recria o orvya_test do zero quando ele chega ao limite (`--max-size`, 256 MB por padrão), quando
 * não responde ou com `--recreate`. Os testes nunca apagam o que gravam: no contêiner de verificações (tmpfs de 1 GB,
 * com o WAL) o banco chegou a 786 MB e a suíte parava com "No space left on device". A recriação em si roda antes da
 * suíte, nunca dentro dela (apagaria o banco dos outros testes).
 */
class TestDbRecreateTest extends TestCase
{
    public function test_recria_no_limite_sem_resposta_ou_quando_pedido(): void
    {
        $this->assertFalse(TestDbCommand::shouldRecreate(16, 256, false));
        $this->assertFalse(TestDbCommand::shouldRecreate(255, 256, false));
        $this->assertTrue(TestDbCommand::shouldRecreate(256, 256, false));
        $this->assertTrue(TestDbCommand::shouldRecreate(786, 256, false));
        $this->assertTrue(TestDbCommand::shouldRecreate(null, 256, false));
        $this->assertTrue(TestDbCommand::shouldRecreate(16, 256, true));
    }
}
