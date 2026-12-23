<?php

namespace Tests\Feature;

use App\Models\Membership;
use App\Models\PublicationSearch;
use Illuminate\Support\Carbon;
use Tests\TestCase;

/** Publicação sem ninguém para avisar é prazo perdido: quem sai do escritório passa as pesquisas dele a um administrador. */
class DestinatarioDasPublicacoesTest extends TestCase
{
    use AcessoFixtures;

    /** @param list<string> $recipientIds */
    private static function pesquisa(string $tenantId, array $recipientIds): PublicationSearch
    {
        return PublicationSearch::admin()->create([
            'tenantId' => $tenantId, 'personKind' => 'PF', 'name' => 'Ana Prado', 'homonymRisk' => false, 'oabNumber' => '123456', 'oabUf' => 'SP',
            'scope' => 'ALL', 'states' => [], 'recipientIds' => $recipientIds, 'isActive' => true, 'activeFrom' => Carbon::now()->subDay(),
        ]);
    }

    private static function destinatarios(PublicationSearch $pesquisa): array
    {
        return PublicationSearch::admin()->findOrFail($pesquisa->id)->recipientIds;
    }

    private static function vinculo(string $tenantId, string $userId): string
    {
        return Membership::admin()->where('tenantId', $tenantId)->where('userId', $userId)->value('id');
    }

    public function test_excluir_o_unico_destinatario_passa_a_pesquisa_a_quem_excluiu(): void
    {
        ['agent' => $client, 'tenant' => $tenant, 'user' => $user] = $this->escritorio();
        $sai = $this->membro($tenant->id, 'AUTONOMOUS_LAWYER')['user'];
        $fica = $this->membro($tenant->id, 'AUTONOMOUS_LAWYER')['user'];
        $parado = $this->membro($tenant->id, 'AUTONOMOUS_LAWYER')['user'];
        Membership::admin()->where('id', self::vinculo($tenant->id, $parado->id))->update(['status' => 'INACTIVE']);
        $sozinho = self::pesquisa($tenant->id, [$sai->id]);
        $comColega = self::pesquisa($tenant->id, [$sai->id, $fica->id]);
        $comInativo = self::pesquisa($tenant->id, [$sai->id, $parado->id]);

        $client->del('/office/members/'.self::vinculo($tenant->id, $sai->id))->assertOk();

        $this->assertSame([$user->id], self::destinatarios($sozinho));
        $this->assertSame([$fica->id], self::destinatarios($comColega));
        $this->assertSame([$parado->id, $user->id], self::destinatarios($comInativo));
    }

    public function test_desativar_o_unico_destinatario_tambem_passa_a_pesquisa_adiante(): void
    {
        ['agent' => $client, 'tenant' => $tenant, 'user' => $user] = $this->escritorio();
        $a = $this->membro($tenant->id, 'AUTONOMOUS_LAWYER')['user'];
        $b = $this->membro($tenant->id, 'AUTONOMOUS_LAWYER')['user'];
        $deA = self::pesquisa($tenant->id, [$a->id]);
        $dosDois = self::pesquisa($tenant->id, [$a->id, $b->id]);

        // Pela tela do escritório: quem desativou passa a receber, e o desativado volta a receber se for reativado.
        $client->patch('/office/members/'.self::vinculo($tenant->id, $a->id), ['status' => 'INACTIVE'])->assertOk();
        $this->assertSame([$a->id, $user->id], self::destinatarios($deA));
        $this->assertSame([$a->id, $b->id], self::destinatarios($dosDois));

        // Pelo Super Admin, que não é do escritório: vai para o titular.
        $this->superAdmin()['agent']->patch("/superadmin/tenants/{$tenant->id}/members/".self::vinculo($tenant->id, $b->id), ['status' => 'INACTIVE'])->assertOk();
        $this->assertSame([$a->id, $b->id, $user->id], self::destinatarios($dosDois));
    }

    public function test_desativar_a_conta_no_super_admin_passa_a_pesquisa_ao_titular(): void
    {
        ['tenant' => $tenant, 'user' => $user] = $this->escritorio();
        $sai = $this->membro($tenant->id, 'AUTONOMOUS_LAWYER')['user'];
        $pesquisa = self::pesquisa($tenant->id, [$sai->id]);
        $this->superAdmin()['agent']->patch("/superadmin/users/{$sai->id}", ['isActive' => false])->assertOk();
        $this->assertSame([$sai->id, $user->id], self::destinatarios($pesquisa));
    }

    public function test_comando_mostra_e_corrige_as_pesquisas_que_ja_estavam_sem_destinatario(): void
    {
        ['tenant' => $tenant, 'user' => $user] = $this->escritorio();
        $vazia = self::pesquisa($tenant->id, []);
        $certa = self::pesquisa($tenant->id, [$user->id]);
        $this->artisan('orvya:cli', ['cmd' => 'publications:recipients'])->expectsOutputToContain('Simulação')->assertSuccessful();
        $this->assertSame([], self::destinatarios($vazia));
        $this->artisan('orvya:cli', ['cmd' => 'publications:recipients', '--apply' => true])->assertSuccessful();
        $this->assertSame([$user->id], self::destinatarios($vazia));
        $this->assertSame([$user->id], self::destinatarios($certa));
    }
}
