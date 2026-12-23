<?php

namespace Tests\Feature;

use App\Core\Shared\Matters;
use App\Core\Shared\Validators;
use App\Core\Support\SheetReader;
use App\Core\Support\SheetTemplate;
use App\Models\Contact;
use App\Models\Matter;
use App\Models\MatterParty;
use App\Models\Tenant;
use Tests\TestCase;

/** Importação para quem migra: CSV e XLSX, mapeamento de colunas com prévia, planilha modelo e processos por CNJ. */
class SpreadsheetImportTest extends TestCase
{
    private static function cnj(): string
    {
        $n = (string) random_int(1000000, 9999999);

        return $n.Validators::cnjCheckDigits($n, '2024', '8', '26', '0001').'20248260001';
    }

    public function test_contatos_de_xlsx_com_colunas_escolhidas_na_previa(): void
    {
        $t = $this->createTenantWithOwner();
        $xlsx = SheetTemplate::build('xlsx', ['Nome Completo', 'Documento', 'Celular', 'Observação'], [
            ['Ana Souza', '529.982.247-25', '(11) 98765-4321', 'veio do outro sistema'],
            ['', '111', '', ''],
            ['Beto Lima', '123', '', ''],
        ]);
        $preview = $t['client']->upload('/contacts/import/preview', 'file', $xlsx, 'clientes.xlsx')->assertOk();
        $this->assertSame(['Nome Completo', 'Documento', 'Celular', 'Observação'], $preview->json('header'));
        $this->assertSame(3, $preview->json('total'));
        $this->assertSame(['Ana Souza', '529.982.247-25', '(11) 98765-4321', 'veio do outro sistema'], $preview->json('rows.0'));
        // Sugestão pelo cabeçalho: nome, documento e telefone reconhecidos.
        $this->assertEquals(['name' => 0, 'document' => 1, 'phone' => 2], $preview->json('mapping'));

        $res = $t['client']->upload('/contacts/import', 'file', $xlsx, 'clientes.xlsx', ['mapping' => json_encode(['name' => 0, 'document' => 1, 'phone' => 2])])->assertOk();
        $this->assertSame(1, $res->json('created'));
        $this->assertSame([['line' => 3, 'message' => 'Nome obrigatório'], ['line' => 4, 'message' => 'CPF/CNPJ inválido']], $res->json('errors'));
        // As linhas rejeitadas voltam em CSV com o cabeçalho original, para corrigir e reenviar com o mesmo mapeamento.
        $this->assertSame("Nome Completo;Documento;Celular;Observação\n;111;;\nBeto Lima;123;;\n", $res->json('rejectedCsv'));
        $ana = Contact::admin()->where('tenantId', $t['tenant']->id)->where('name', 'like', 'Ana%')->firstOrFail();
        $this->assertSame('52998224725', $ana->documents['cpf'] ?? null);
        $this->assertSame('(11) 98765-4321', $ana->phones[0]['number'] ?? null);
        // Sem a coluna do nome no mapeamento: recusa com o motivo.
        $t['client']->upload('/contacts/import', 'file', $xlsx, 'clientes.xlsx', ['mapping' => json_encode(['email' => 1])])->assertStatus(422)->assertJsonPath('error.details.fieldErrors.0.message', 'Escolha a coluna do nome.');
        // O CSV de antes (cabeçalho do modelo) continua funcionando sem mapeamento.
        $t['client']->upload('/contacts/import', 'file', "nome;tipo;cliente\nCarla;PF;sim\n", 'contatos.csv')->assertOk()->assertJsonPath('created', 1);
    }

    public function test_linhas_rejeitadas_de_csv_com_virgula_no_cabecalho_voltam_e_reimportam(): void
    {
        $t = $this->createTenantWithOwner();
        $mapping = ['mapping' => json_encode(['name' => 0, 'email' => 1])];
        // CSV com vírgula, e uma vírgula dentro do nome da coluna.
        $csv = "\"Nome, completo\",Email\nAna Souza,ana@exemplo.test\n,sem-nome@exemplo.test\n";
        $res = $t['client']->upload('/contacts/import', 'file', $csv, 'contatos.csv', $mapping)->assertOk();
        $this->assertSame(1, $res->json('created'));
        $rejected = $res->json('rejectedCsv');
        $this->assertSame("\"Nome, completo\";Email\n;sem-nome@exemplo.test\n", $rejected);

        // A pessoa corrige a linha no CSV devolvido e reenvia com o mesmo mapeamento: nome e e-mail em colunas separadas.
        $fixed = "\"Nome, completo\";Email\nBeto Lima;beto@exemplo.test\n";
        $t['client']->upload('/contacts/import', 'file', $fixed, 'contatos-rejeitados.csv', $mapping)->assertOk()->assertJsonPath('created', 1);
        $beto = Contact::admin()->where('tenantId', $t['tenant']->id)->where('name', 'Beto Lima')->firstOrFail();
        $this->assertSame('beto@exemplo.test', $beto->emails[0]['address'] ?? null);
    }

    public function test_planilhas_modelo_para_baixar(): void
    {
        $t = $this->createTenantWithOwner();
        $csv = $t['client']->get('/contacts/import/template?format=csv')->assertOk();
        $this->assertStringContainsString('text/csv', $csv->headers->get('Content-Type'));
        $this->assertStringStartsWith("\u{FEFF}nome;tipo;cliente;cpf_cnpj;email;telefone\n", $csv->getContent());
        $xlsx = $t['client']->get('/contacts/import/template')->assertOk();
        $this->assertStringStartsWith('PK', $xlsx->getContent());
        $this->assertStringStartsWith("\u{FEFF}numero_cnj;cliente;cpf_cnpj\n", $t['client']->get('/matters/import/template?format=csv')->assertOk()->getContent());
    }

    public function test_processos_por_planilha_de_cnj_com_cliente_e_vinculo_ao_tribunal(): void
    {
        $t = $this->createTenantWithOwner();
        $tenantId = $t['tenant']->id;
        $other = $this->createTenantWithOwner();
        Tenant::admin()->where('id', $tenantId)->update(['customLimits' => json_encode(['monitoredLawsuits' => ['value' => 1]])]);
        $known = Contact::admin()->create(['tenantId' => $tenantId, 'kind' => 'PERSON', 'name' => 'Cliente Conhecido', 'documents' => ['cpf' => '52998224725'], 'createdById' => $t['user']->id]);
        [$a, $b, $c, $dup] = [self::cnj(), self::cnj(), self::cnj(), self::cnj()];
        Matter::admin()->create(['tenantId' => $tenantId, 'type' => 'LAWSUIT', 'title' => 'Já existe', 'cnjNumber' => $dup, 'responsibleId' => $t['user']->id, 'createdById' => $t['user']->id, 'visibility' => 'PUBLIC']);
        // O mesmo número em outro escritório não conta como repetido aqui.
        Matter::admin()->create(['tenantId' => $other['tenant']->id, 'type' => 'LAWSUIT', 'title' => 'De outro', 'cnjNumber' => $a, 'responsibleId' => $other['user']->id, 'createdById' => $other['user']->id, 'visibility' => 'PUBLIC']);
        $csv = "Número do processo;Cliente;CPF\n"
            .Validators::formatCnj($a).";;529.982.247-25\n"
            ."$b;Nova Cliente;\n"
            ."$c;;\n"
            ."123;Fulano;\n"
            ."$dup;;\n"
            ."$b;;\n";
        $preview = $t['client']->upload('/matters/import/preview', 'file', $csv, 'processos.csv')->assertOk();
        $this->assertEquals(['cnj' => 0, 'client' => 1, 'document' => 2], $preview->json('mapping'));

        $res = $t['client']->upload('/matters/import', 'file', $csv, 'processos.csv')->assertOk();
        $this->assertSame(3, $res->json('created'));
        $this->assertSame(1, $res->json('monitored'), 'Só havia uma vaga de monitoramento');
        $this->assertSame([
            ['line' => 5, 'message' => 'Número CNJ inválido'],
            ['line' => 6, 'message' => 'Processo já cadastrado (ficha '.Matters::formatMatterRecordNumber(Matter::admin()->where('cnjNumber', $dup)->where('tenantId', $tenantId)->value('recordNumber')).')'],
            ['line' => 7, 'message' => 'Número repetido na planilha (linha 3)'],
        ], $res->json('errors'));
        $this->assertCount(2, $res->json('warnings'));
        $this->assertStringStartsWith('Cadastrado sem vínculo com o tribunal', $res->json('warnings.0.message'));

        $first = Matter::admin()->where('tenantId', $tenantId)->where('cnjNumber', $a)->firstOrFail();
        $this->assertSame(['LAWSUIT', $t['user']->id, true], [$first->type, $first->responsibleId, (bool) $first->isMonitored]);
        $this->assertSame($known->id, MatterParty::admin()->where('matterId', $first->id)->value('contactId'));
        $second = Matter::admin()->where('tenantId', $tenantId)->where('cnjNumber', $b)->firstOrFail();
        $newClient = Contact::admin()->findOrFail(MatterParty::admin()->where('matterId', $second->id)->value('contactId'));
        $this->assertSame([true], [$newClient->isClient]);
        $this->assertSame(0, MatterParty::admin()->where('matterId', Matter::admin()->where('tenantId', $tenantId)->where('cnjNumber', $c)->value('id'))->count());
        $this->assertSame(1, Matter::admin()->where('tenantId', $other['tenant']->id)->where('cnjNumber', $a)->count());
        $this->assertStringContainsString("123;Fulano;\n", $res->json('rejectedCsv'));
    }

    public function test_processo_restrito_ja_cadastrado_nao_e_revelado_a_quem_nao_o_ve(): void
    {
        $t = $this->createTenantWithOwner();
        $lawyer = $this->addMember($t['tenant']->id, 'AUTONOMOUS_LAWYER');
        $cnj = self::cnj();
        $matter = Matter::admin()->create(['tenantId' => $t['tenant']->id, 'type' => 'LAWSUIT', 'title' => 'Sigiloso', 'cnjNumber' => $cnj, 'responsibleId' => $t['user']->id, 'createdById' => $t['user']->id, 'visibility' => 'PRIVATE'])->refresh();
        $csv = "numero_cnj;cliente;cpf_cnpj\n$cnj;;\n";
        $message = $lawyer['client']->upload('/matters/import', 'file', $csv, 'processos.csv')->assertOk()->assertJsonPath('created', 0)->json('errors.0.message');
        $this->assertSame('Não foi possível cadastrar este processo. Fale com a coordenação do escritório.', $message);
        $this->assertSame(1, Matter::admin()->where('tenantId', $t['tenant']->id)->where('cnjNumber', $cnj)->count());
        // Quem vê o processo recebe a ficha, com os quatro dígitos que aparecem na tela.
        $t['client']->upload('/matters/import', 'file', $csv, 'processos.csv')->assertOk()
            ->assertJsonPath('errors.0.message', 'Processo já cadastrado (ficha '.str_pad((string) $matter->recordNumber, 4, '0', STR_PAD_LEFT).')');
    }

    public function test_homonimo_com_outro_documento_nao_recebe_o_processo(): void
    {
        $t = $this->createTenantWithOwner();
        $tenantId = $t['tenant']->id;
        $this->assertTrue(Validators::isValidCpf('11144477735') && Validators::isValidCpf('39053344705'));
        $other = Contact::admin()->create(['tenantId' => $tenantId, 'kind' => 'PERSON', 'name' => 'Maria Lima', 'documents' => ['cpf' => '52998224725'], 'createdById' => $t['user']->id]);
        $noDoc = Contact::admin()->create(['tenantId' => $tenantId, 'kind' => 'PERSON', 'name' => 'João Sem Documento', 'createdById' => $t['user']->id]);
        [$a, $b, $c, $d] = [self::cnj(), self::cnj(), self::cnj(), self::cnj()];
        $csv = "numero_cnj;cliente;cpf_cnpj\n"
            ."$a;Maria Lima;111.444.777-35\n"
            ."$b;Maria Lima;390.533.447-05\n"
            ."$c;Maria Lima;111.444.777-35\n"
            ."$d;Joao sem documento;123.456.789-09\n";
        $t['client']->upload('/matters/import', 'file', $csv, 'processos.csv')->assertOk()->assertJsonPath('created', 4);
        $client = fn (string $cnj) => Contact::admin()->findOrFail(MatterParty::admin()->where('matterId', Matter::admin()->where('tenantId', $tenantId)->where('cnjNumber', $cnj)->value('id'))->value('contactId'));

        // Nem a Maria já cadastrada (outro CPF) nem a da linha anterior (outro CPF) recebem o processo.
        $this->assertNotSame($other->id, $client($a)->id);
        $this->assertSame('11144477735', $client($a)->documents['cpf']);
        $this->assertSame('39053344705', $client($b)->documents['cpf']);
        $this->assertNotSame($client($a)->id, $client($b)->id);
        // Mesmo CPF: a mesma pessoa. Homônimo sem documento: continua servindo.
        $this->assertSame($client($a)->id, $client($c)->id);
        $this->assertSame($noDoc->id, $client($d)->id);
    }

    public function test_planilha_grande_e_recusada_sem_ler_tudo_e_so_ate_a_coluna_60(): void
    {
        $t = $this->createTenantWithOwner();
        $rows = array_map(static fn (int $i) => ["Pessoa $i", ''], range(1, 5001));
        $big = SheetTemplate::build('xlsx', ['Nome', 'Documento'], $rows);
        $t['client']->upload('/contacts/import/preview', 'file', $big, 'grande.xlsx')->assertStatus(422)
            ->assertJsonPath('error.details.fieldErrors.0.message', 'Importe no máximo 5.000 registros por vez.');

        // 5.000 registros, uma linha vazia e mais um: recusada, não importa só os primeiros calada.
        $gap = SheetTemplate::build('xlsx', ['Nome', 'Documento'], [...array_map(static fn (int $i) => ["Pessoa $i", ''], range(1, 5000)), ['', ''], ['Depois da linha vazia', '']]);
        $t['client']->upload('/contacts/import/preview', 'file', $gap, 'com-vazia.xlsx')->assertStatus(422);

        $wide = SheetTemplate::build('xlsx', array_map(static fn (int $c) => "Coluna $c", range(1, 70)), [array_map(static fn (int $c) => "v$c", range(1, 70))]);
        $preview = $t['client']->upload('/contacts/import/preview', 'file', $wide, 'larga.xlsx')->assertOk();
        $this->assertCount(SheetReader::MAX_COLUMNS, $preview->json('header'));
    }
}
