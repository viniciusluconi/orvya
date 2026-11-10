<?php

namespace Tests\Feature\Revisao;

use App\Core\Context\Ctx;
use App\Core\Database\Db;
use App\Core\Http\Controller;
use App\Models\Contact;
use App\Models\Matter;
use App\Models\MatterParty;
use Illuminate\Http\Request;
use Illuminate\Support\Facades\Route;
use Tests\TestCase;

/**
 * FK composta de escritório violada no COMMIT (§13 da revisão funcional). A restrição é DEFERRABLE INITIALLY DEFERRED
 * (`database/sql/rls.sql`), então o INSERT passa e quem recusa é o `PDO::commit`, com uma `PDOException` crua, fora
 * do fluxo de `QueryException`. A pendência de `docs/modulos/processos.md` dava esse caso como 500; o
 * `ExceptionRenderer` já mapeava o SQLSTATE 23503 também para `PDOException`, e faltava só o teste com a FK real numa
 * requisição. Sem esse ramo do renderer, o caso diferido responde 500 e este teste falha.
 */
class FkDiferidaTest extends TestCase
{
    public function test_fk_diferida_violada_no_commit_responde_409_como_a_imediata(): void
    {
        $a = $this->createTenantWithOwner();
        $b = $this->createTenantWithOwner();
        $mB = Matter::admin()->create(['tenantId' => $b['tenant']->id, 'type' => 'CASE', 'title' => 'B', 'responsibleId' => $b['user']->id, 'createdById' => $b['user']->id]);
        $contactA = Contact::admin()->create(['tenantId' => $a['tenant']->id, 'kind' => 'PERSON', 'name' => 'Contato A', 'createdById' => $a['user']->id]);
        $mA = Matter::admin()->create(['tenantId' => $a['tenant']->id, 'type' => 'CASE', 'title' => 'A', 'responsibleId' => $a['user']->id, 'createdById' => $a['user']->id]);

        Route::middleware('api')->prefix('api/v1')->group(static function () {
            Route::post('__teste/fk-diferida', [FkDiferidaSondaController::class, 'commitDiferido']);
            Route::post('__teste/fk-imediata', [FkDiferidaSondaController::class, 'imediata']);
        });

        $body = ['matterId' => $mB->id, 'contactId' => $contactA->id];
        $diferida = $a['client']->post('/__teste/fk-diferida', $body);
        $imediata = $a['client']->post('/__teste/fk-imediata', $body);

        // Controle: a violação imediata (QueryException 23503) já respondia 409.
        $imediata->assertStatus(409)->assertJsonPath('error.code', 'IN_USE');
        $diferida->assertStatus(409)
            ->assertJsonPath('error.code', 'IN_USE')
            ->assertJsonPath('error.message', $imediata->json('error.message'));
        $this->assertIsString($diferida->json('error.requestId'));
        $this->assertSame(0, MatterParty::admin()->where('matterId', $mB->id)->count());
        // A conexão segue usável e com o escritório certo depois do commit recusado.
        $a['client']->get("/matters/{$mA->id}")->assertOk();
    }
}

/** Sonda só de teste: provoca as duas formas da violação dentro de uma requisição real, com o escritório de A. */
final class FkDiferidaSondaController extends Controller
{
    public function commitDiferido(Request $request)
    {
        // A FK ("tenantId", "matterId") é diferida: o INSERT passa e o COMMIT é recusado.
        return Db::tx(static fn () => MatterParty::query()->create([
            'tenantId' => Ctx::tenantId(), 'matterId' => $request->input('matterId'), 'contactId' => $request->input('contactId'),
        ])->toArray());
    }

    public function imediata(Request $request)
    {
        // Mesma tabela, com a restrição tornada imediata: a violação sai no próprio INSERT, como QueryException.
        return Db::tx(static function () use ($request) {
            Db::app()->statement('SET CONSTRAINTS ALL IMMEDIATE');

            return MatterParty::query()->create([
                'tenantId' => Ctx::tenantId(), 'matterId' => $request->input('matterId'), 'contactId' => $request->input('contactId'),
            ])->toArray();
        });
    }
}
