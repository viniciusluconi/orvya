<?php

namespace Tests\Feature;

use App\Models\Contact;
use App\Models\Matter;
use App\Models\MatterParty;
use App\Models\StakeholderRole;
use App\Models\User;
use Illuminate\Support\Facades\DB;
use Tests\TestCase;

/** Caixa dos nomes (migrations 2026_11_12_300000_name_case e 2026_11_12_310000_name_case_accents; espelho em packages/shared/src/name-case.ts). */
class NameCaseTest extends TestCase
{
    /** Os mesmos casos conferem formatNameCase (packages/shared/src/name-case.test.ts). */
    private const CASES = [
        ['COOPER CARD ADMINISTRADORA DE CARTOES LTDA', 'Cooper Card Administradora de Cartoes Ltda'],
        ['HILDA COSTA DA SILVA', 'Hilda Costa da Silva'],
        ['TOSCAN DISTRIBUIDORA LTDA (CESTA ALIANÇA)', 'Toscan Distribuidora Ltda (Cesta Aliança)'],
        ['M. E. DE CRISTO ME (CESTA OESTE)', 'M. E. de Cristo ME (Cesta Oeste)'],
        ['1º JUIZADO ESPECIAL CÍVEL DE CASCAVEL/PR', '1º Juizado Especial Cível de Cascavel/PR'],
        ['EXECUÇÃO DE TÍTULO EXTRAJUDICIAL', 'Execução de Título Extrajudicial'],
        ['NOTA PROMISSÓRIA', 'Nota Promissória'],
        ['Execução de Título Extrajudicial', 'Execução de Título Extrajudicial'],
        ['Juizado Especial Cível de Catanduvas/PR', 'Juizado Especial Cível de Catanduvas/PR'],
        ['maria das dores dos santos', 'Maria das Dores dos Santos'],
        ['Maria Da Silva', 'Maria da Silva'],
        ['DE SOUZA E FILHOS LTDA', 'De Souza e Filhos Ltda'],
        ['JOÃO D\'ÁVILA SANT\'ANNA', 'João D\'Ávila Sant\'Anna'],
        ['SANTA BÁRBARA D\'OESTE-SP', 'Santa Bárbara D\'Oeste-SP'],
        ['BOB\'S LANCHES', 'Bob\'s Lanches'],
        ['McDonald\'s Comércio de Alimentos', 'McDonald\'s Comércio de Alimentos'],
        ['Banco BTG Pactual S.A.', 'Banco BTG Pactual S.A.'],
        ['BANCO DO BRASIL S/A', 'Banco do Brasil S/A'],
        ['BANCO BRADESCO SA', 'Banco Bradesco SA'],
        ['INSTITUTO NACIONAL DO SEGURO SOCIAL - INSS', 'Instituto Nacional do Seguro Social - INSS'],
        ['INSS', 'INSS'],
        ['JOÃO PAULO II', 'João Paulo II'],
        ['RUA XV DE NOVEMBRO', 'Rua XV de Novembro'],
        ['2ª VARA DA FAZENDA PÚBLICA DE CURITIBA', '2ª Vara da Fazenda Pública de Curitiba'],
        ['TJPR', 'TJPR'],
        ['JOSE C SILVA', 'Jose C Silva'],
        ['COBRANÇA DE ALUGUÉIS - SEM DESPEJO', 'Cobrança de Aluguéis - Sem Despejo'],
        ['BUSCA E APREENSÃO EM ALIENAÇÃO FIDUCIÁRIA', 'Busca e Apreensão em Alienação Fiduciária'],
        ['INDENIZAÇÃO POR DANO MORAL', 'Indenização por Dano Moral'],
        ['Nota Promissória; Juros de Mora - Legais / Contratuais', 'Nota Promissória; Juros de Mora - Legais / Contratuais'],
        ['iFood Agência de Restaurantes Online', 'iFood Agência de Restaurantes Online'],
        ['Titular a3f9c2d1', 'Titular a3f9c2d1'],
        ['ESPÓLIO DE ANTÔNIO DOS REIS', 'Espólio de Antônio dos Reis'],
        ['RODOVIA BR-277 KM 10', 'Rodovia BR-277 Km 10'],
        ['  joão   da silva  ', '  João   da Silva  '],
        ['da silva', 'Da Silva'],
        ['', ''],
        ['CASA 12-A', 'Casa 12-A'],
        ['Fulano x Beltrano', 'Fulano x Beltrano'],
        ['ANA x DA SILVA LTDA', 'Ana x Da Silva Ltda'],
        ['O\'NEIL', 'O\'Neil'],
        ['VS ADVOCACIA', 'Vs Advocacia'],
        ['Vara Cível - SE', 'Vara Cível - SE'],
        ['CENTRO JUDICIÁRIO DE SOLUÇÃO DE CONFLITOS E CIDADANIA - CEJUSC', 'Centro Judiciário de Solução de Conflitos e Cidadania - CEJUSC'],
        ['Empresa X', 'Empresa X'],
        ['Banco Y', 'Banco Y'],
        ['Contato a remover', 'Contato a Remover'],
        ['CRIMES CONTRA A ORDEM TRIBUTÁRIA', 'Crimes contra a Ordem Tributária'],
        ['Crimes contra a Ordem Tributária', 'Crimes contra a Ordem Tributária'],
        ['A FAZENDA COMÉRCIO', 'A Fazenda Comércio'],
        ['JOSE DA SILVA', 'Jose da Silva'],
        ['IRRF', 'IRRF'],
        ['M. A. SILVA', 'M. A. Silva'],
        ['Cliente A ed57c4af', 'Cliente A ed57c4af'],
        ['Empresa X Ltda', 'Empresa X Ltda'],
        ['FULANO X BELTRANO', 'Fulano x Beltrano'],
        ['Ana & <Cia> "teste"', 'Ana & <Cia> "Teste"'],
        ['Ana & Bia <x>', 'Ana & Bia <X>'],
        ['Acordo extrajudicial', 'Acordo Extrajudicial'],
        ['MONITóRIA', 'Monitória'],
        ['Procedimento Comum CíVEL', 'Procedimento Comum Cível'],
        ['Procedimento do Juizado Especial CíVEL', 'Procedimento do Juizado Especial Cível'],
        ['Procedimento Comum CÍVEL', 'Procedimento Comum Cível'],
        ['Toscan Distribuidora LTDA', 'Toscan Distribuidora Ltda'],
        ['JOãO DA SILVA', 'João da Silva'],
        ['éRICA SOUZA', 'Érica Souza'],
        ['Maria JOãO', 'Maria João'],
        ['Companhia de Saneamento do Paraná - SANEPAR', 'Companhia de Saneamento do Paraná - Sanepar'],
        ['Banco BTG Pactual', 'Banco BTG Pactual'],
        ['EXECUçãO DE TíTULO EXTRAJUDICIAL', 'Execução de Título Extrajudicial'],
    ];

    private static function nameCase(?string $value): ?string
    {
        return DB::connection('admin')->selectOne('SELECT name_case(?::text) AS v', [$value])->v;
    }

    public function test_funcao_do_banco_segue_as_regras_so_troca_a_caixa_e_e_idempotente(): void
    {
        foreach (self::CASES as [$input, $expected]) {
            $once = self::nameCase($input);
            $this->assertSame($expected, $once, $input);
            $this->assertSame(mb_strtolower($input, 'UTF-8'), mb_strtolower((string) $once, 'UTF-8'), $input);
            $this->assertSame($once, self::nameCase($once), $input);
        }
        $this->assertNull(self::nameCase(null));
        $this->assertSame('0008626-71.2023.8.16.0069', self::nameCase('0008626-71.2023.8.16.0069'));
    }

    public function test_contato_gravado_pela_api_volta_e_fica_com_os_nomes_normalizados(): void
    {
        ['client' => $c] = $this->createTenantWithOwner();
        $created = $c->post('/contacts', ['kind' => 'PERSON', 'name' => 'MARIA DAS DORES DOS SANTOS', 'fatherName' => 'joão dos santos', 'motherName' => 'Ana Da Silva']);
        $created->assertStatus(201);
        $this->assertSame('Maria das Dores dos Santos', $created->json('name'));
        $this->assertSame('João dos Santos', $created->json('fatherName'));
        $this->assertSame('Ana da Silva', $created->json('motherName'));
        $id = $created->json('id');

        $c->put("/contacts/$id", ['kind' => 'PERSON', 'name' => 'TOSCAN DISTRIBUIDORA LTDA (CESTA ALIANÇA)'])->assertOk();
        $this->assertSame('Toscan Distribuidora Ltda (Cesta Aliança)', Contact::admin()->find($id)->name);
        // Siglas e grafias digitadas em texto de caixa mista ficam como estão.
        $c->put("/contacts/$id", ['kind' => 'PERSON', 'name' => 'Banco BTG Pactual S.A.'])->assertOk();
        $this->assertSame('Banco BTG Pactual S.A.', Contact::admin()->find($id)->name);
    }

    public function test_processo_normaliza_juizo_classificacao_e_titulo_pelas_partes(): void
    {
        ['tenant' => $tenant, 'user' => $user] = $this->createTenantWithOwner();
        $matter = Matter::admin()->create([
            'tenantId' => $tenant->id, 'type' => 'LAWSUIT', 'title' => 'Processo', 'responsibleId' => $user->id, 'createdById' => $user->id,
            'actionType' => 'EXECUÇÃO DE TÍTULO EXTRAJUDICIAL', 'subject' => 'NOTA PROMISSÓRIA', 'courtBranch' => '1º JUIZADO ESPECIAL CÍVEL DE CASCAVEL/PR',
            'courtForum' => 'FORO CENTRAL DE CASCAVEL', 'courtDivision' => 'SEÇÃO JUDICIÁRIA DO PARANÁ',
        ]);
        // A instância reflete o trigger (RETURNING *), como o banco gravou.
        $this->assertSame('Execução de Título Extrajudicial', $matter->actionType);
        $this->assertSame('Nota Promissória', $matter->subject);
        $this->assertSame('1º Juizado Especial Cível de Cascavel/PR', $matter->courtBranch);
        $this->assertSame('Foro Central de Cascavel', $matter->courtForum);
        $this->assertSame('Seção Judiciária do Paraná', $matter->courtDivision);

        $role = static fn (string $name) => StakeholderRole::admin()->where('name', $name)->where(fn ($q) => $q->whereNull('tenantId')->orWhere('tenantId', $tenant->id))->orderBy('tenantId')->first()
            ?? StakeholderRole::admin()->create(['tenantId' => $tenant->id, 'name' => $name]);
        foreach ([['COOPER CARD ADMINISTRADORA DE CARTOES LTDA', 'Autor'], ['HILDA COSTA DA SILVA', 'Réu']] as [$name, $roleName]) {
            $contact = Contact::admin()->create(['tenantId' => $tenant->id, 'kind' => 'PERSON', 'name' => $name, 'createdById' => $user->id]);
            MatterParty::admin()->create(['tenantId' => $tenant->id, 'matterId' => $matter->id, 'contactId' => $contact->id, 'roleId' => $role($roleName)->id]);
        }
        $this->assertSame('Cooper Card Administradora de Cartoes Ltda x Hilda Costa da Silva', Matter::admin()->find($matter->id)->title);

        Matter::admin()->where('id', $matter->id)->update(['actionType' => 'busca e apreensão em alienação fiduciária']);
        $this->assertSame('Busca e Apreensão em Alienação Fiduciária', Matter::admin()->find($matter->id)->actionType);
    }

    public function test_usuario_grava_nome_normalizado(): void
    {
        ['user' => $user] = $this->createTenantWithOwner();
        User::admin()->where('id', $user->id)->update(['name' => 'VINICIUS DE OLIVEIRA', 'nickname' => 'vini']);
        $fresh = User::admin()->find($user->id);
        $this->assertSame('Vinicius de Oliveira', $fresh->name);
        $this->assertSame('Vini', $fresh->nickname);
    }
}
