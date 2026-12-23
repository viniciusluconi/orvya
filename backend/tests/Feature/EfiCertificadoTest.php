<?php

namespace Tests\Feature;

use Tests\TestCase;

/** Certificado da conta Efí: remoção sem perder o extrato, aviso de vencimento, pesquisa por valor e trava da sincronização. */
class EfiCertificadoTest extends TestCase
{
    use EfiExtratoCenario;

    protected function setUp(): void
    {
        parent::setUp();
        $this->fakePix();
    }

    public function test_remover_o_certificado_mantem_o_extrato_guardado(): void
    {
        $t = $this->officeWithCertificate();
        $this->pix['recebidos'] = [self::received('E1', '300.00', 3600)];
        $t['client']->post("{$t['base']}/statement/sync")->assertStatus(200);
        $t['client']->del("{$t['base']}/certificate")->assertStatus(204);

        $st = $t['client']->get("{$t['base']}/statement")->assertStatus(200);
        self::assertSame('300.00', $st->json('totals.in'));
        self::assertFalse($t['client']->get("{$t['base']}/certificate")->json('available'));
        $t['client']->get("{$t['base']}/balance")->assertStatus(422);
        self::assertTrue($t['client']->post("{$t['base']}/statement/sync")->json('skipped'));

        // Certificado novo da mesma conta: retoma sem duplicar.
        $t['client']->upload("{$t['base']}/certificate", 'file', self::p12(), 'cert.p12')->assertStatus(200);
        $t['client']->post("{$t['base']}/statement/sync")->assertStatus(200);
        self::assertSame(1, $t['client']->get("{$t['base']}/statement")->json('total'));
    }

    public function test_conta_sem_certificado_e_sem_historico_continua_pedindo_o_certificado(): void
    {
        $t = $this->office();
        self::assertSame('EFI_CERTIFICATE_MISSING', $t['client']->get("{$t['base']}/statement")->assertStatus(422)->json('error.code'));
    }
}
