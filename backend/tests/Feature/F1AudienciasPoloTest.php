<?php

namespace Tests\Feature;

use App\Core\Shared\Matters;
use App\Models\Matter;
use Illuminate\Support\Facades\DB;
use Tests\TestCase;

/** Polo da qualificação e título do processo: as três cópias da regra (PHP, TypeScript e SQL) dizem o mesmo. */
class F1AudienciasPoloTest extends TestCase
{
    /** Os mesmos nomes de packages/shared/src/matters-poles.test.ts. */
    private const ACTIVE = ['Autora', 'Ofendida', 'Querelante', 'Denunciante', 'Demandante', 'Promovente', 'Postulante', 'Arrestante', 'Alimentando', 'Alimentanda', 'Credor', 'Credora', 'Polo Ativo'];

    private const PASSIVE = [
        'Ré', 'Acusada', 'Adotada', 'Agravada', 'Apelada', 'Comunicada', 'Corrigida', 'Embargada', 'Excepta', 'Executada', 'Expropriada', 'Impetrada',
        'Impugnada', 'Interpelada', 'Inventariada', 'Noticiada', 'Notificada', 'Nunciada', 'Ofensora', 'Oposta', 'Reclamada', 'Recorrida', 'Representada',
        'Requerida', 'Suscitada', 'Querelado', 'Querelada', 'Denunciado', 'Denunciada', 'Demandado', 'Demandada', 'Promovido', 'Promovida', 'Arrestado',
        'Arrestada', 'Alimentante', 'Devedor', 'Devedora', 'Autoridade coatora', 'Polo Passivo',
    ];

    public function test_qualificacoes_tem_o_mesmo_polo_no_codigo_e_no_banco(): void
    {
        foreach (['ACTIVE' => self::ACTIVE, 'PASSIVE' => self::PASSIVE] as $pole => $names) {
            foreach ($names as $name) {
                $this->assertSame($pole, Matters::matterPartyPole($name), $name);
                $this->assertSame($pole, Matters::matterPartyPole('  '.mb_strtoupper($name).' '), $name);
                $this->assertSame($pole, DB::connection('admin')->selectOne('SELECT matter_party_pole(?) AS pole', [$name])->pole, $name);
            }
        }
        foreach (['Juiz', 'Terceiro interessado', 'Assistente'] as $name) {
            $this->assertNull(Matters::matterPartyPole($name));
            $this->assertNull(DB::connection('admin')->selectOne('SELECT matter_party_pole(?) AS pole', [$name])->pole);
        }
    }

    /** @param list<array{string, ?string}> $parties [qualificação, polo enviado] */
    private function titleOf(array $parties): string
    {
        $owner = $this->createTenantWithOwner();
        $rows = [];
        foreach ($parties as $i => [$role, $pole]) {
            $rows[] = ['contactName' => ['Ana Souza', 'Bruna Lima'][$i], 'roleName' => $role, 'isClient' => $i === 0, 'isMainClient' => $i === 0] + ($pole ? ['pole' => $pole] : []);
        }
        $created = $owner['client']->post('/matters', ['type' => 'CASE', 'title' => 'x', 'responsibleId' => $owner['user']->id, 'visibility' => 'PUBLIC', 'parties' => $rows]);
        $created->assertStatus(201);

        return Matter::admin()->findOrFail($created->json('id'))->title;
    }

    public function test_titulo_traz_a_parte_contraria_no_feminino_e_nas_acoes_penais(): void
    {
        $this->assertSame('Ana Souza x Bruna Lima', $this->titleOf([['Embargante', null], ['Embargada', null]]));
        $this->assertSame('Ana Souza x Bruna Lima', $this->titleOf([['Querelante', null], ['Querelado', null]]));
    }

    public function test_titulo_segue_o_polo_gravado_na_parte(): void
    {
        $this->assertSame('Ana Souza x Bruna Lima', $this->titleOf([['Sócia retirante', 'ACTIVE'], ['Sociedade', 'PASSIVE']]));
        // O polo escolhido no cadastro vale mais que o da qualificação.
        $this->assertSame('Bruna Lima x Ana Souza', $this->titleOf([['Autor', 'PASSIVE'], ['Réu', 'ACTIVE']]));
        $this->assertSame('Ana Souza', $this->titleOf([['Autor', 'ACTIVE'], ['Réu', 'THIRD']]));
    }

    public function test_comando_corrige_os_titulos_antigos_so_quando_pedido(): void
    {
        ['client' => $client, 'user' => $user] = $this->createTenantWithOwner();
        $id = $client->post('/matters', ['type' => 'CASE', 'title' => 'x', 'responsibleId' => $user->id, 'visibility' => 'PUBLIC', 'parties' => [
            ['contactName' => 'Ana Souza', 'roleName' => 'Embargante', 'isClient' => true, 'isMainClient' => true],
            ['contactName' => 'Bruna Lima', 'roleName' => 'Embargada', 'isClient' => false, 'isMainClient' => false],
        ]])->assertStatus(201)->json('id');
        // Título gravado pela regra antiga, sem passar pelo gatilho.
        DB::connection('owner')->transaction(static function () use ($id): void {
            $db = DB::connection('owner');
            $db->unprepared('ALTER TABLE "Matter" DISABLE TRIGGER matter_derive_title');
            $db->update('UPDATE "Matter" SET "title" = ? WHERE "id" = ?', ['Ana Souza', $id]);
            $db->unprepared('SET CONSTRAINTS ALL IMMEDIATE');
            $db->unprepared('ALTER TABLE "Matter" ENABLE TRIGGER matter_derive_title');
        });

        $this->artisan('orvya:titulos-de-processos')->expectsOutputToContain('Simulação')->assertExitCode(0);
        $this->assertSame('Ana Souza', Matter::admin()->findOrFail($id)->title);
        $this->artisan('orvya:titulos-de-processos', ['--executar' => true])->assertExitCode(0);
        $this->assertSame('Ana Souza x Bruna Lima', Matter::admin()->findOrFail($id)->title);
        $this->artisan('orvya:titulos-de-processos')->expectsOutputToContain('Nenhum título a corrigir')->assertExitCode(0);
    }
}
