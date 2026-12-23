<?php

namespace Tests\Feature;

use App\Core\Shared\Validators;
use App\Models\Contact;
use App\Models\LawsuitMonitor;
use App\Models\Matter;
use App\Models\MatterParty;
use App\Modules\Contacts\PartyDocuments;
use Illuminate\Support\Facades\Artisan;
use PHPUnit\Framework\Attributes\DataProvider;
use Tests\TestCase;

/** Partes do tribunal no processo (monitoramento): o CPF/CNPJ só entra no contato da própria pessoa. */
class PartesDoTribunalTest extends TestCase
{
    /** @return array{0: array, 1: Matter} */
    private function office(): array
    {
        $t = $this->createTenantWithOwner();

        return [$t, Matter::admin()->create(['tenantId' => $t['tenant']->id, 'type' => 'LAWSUIT', 'title' => 'Partes '.self::uid(), 'responsibleId' => $t['user']->id, 'createdById' => $t['user']->id])];
    }

    private function party(array $t, Matter $matter, string $name, string $pole = 'ACTIVE', array $extra = []): Contact
    {
        $contact = Contact::admin()->create($extra + ['tenantId' => $t['tenant']->id, 'kind' => 'PERSON', 'name' => $name, 'createdById' => $t['user']->id]);
        MatterParty::admin()->create(['tenantId' => $t['tenant']->id, 'matterId' => $matter->id, 'contactId' => $contact->id, 'pole' => $pole]);

        return $contact;
    }

    /** @param list<array{0: string, 1?: ?string, 2?: string}> $parties nome, documento e polo */
    private function sync(array $t, Matter $matter, array $parties): array
    {
        return PartyDocuments::syncMatterParties($t['tenant']->id, $matter->id, array_map(static fn ($p) => ['name' => $p[0], 'role' => null, 'pole' => $p[2] ?? 'ACTIVE', 'document' => $p[1] ?? null], $parties), $t['user']->id);
    }

    /** @return array<string, ?string> nome da parte => documento */
    private function parties(Matter $matter): array
    {
        return Contact::admin()->whereIn('id', MatterParty::admin()->where('matterId', $matter->id)->select('contactId'))->orderBy('name')->get()
            ->mapWithKeys(static fn (Contact $c) => [$c->name => ((array) $c->documents)['cpf'] ?? ((array) $c->documents)['cnpj'] ?? null])->all();
    }

    public function test_parentes_no_mesmo_polo_ficam_cada_um_com_o_seu_cpf(): void
    {
        [$ana, $carla] = [Validators::cpfFromBase('444555666'), Validators::cpfFromBase('111222333')];
        foreach ([false, true] as $reversed) {
            [$t, $matter] = $this->office();
            $this->party($t, $matter, 'Ana Paula de Souza Lima');
            $court = [['ANA CARLA DE SOUZA LIMA', $carla], ['ANA PAULA DE SOUZA LIMA', $ana]];
            $this->assertSame(['documented' => 1, 'added' => 1], $this->sync($t, $matter, $reversed ? array_reverse($court) : $court));
            $this->assertEqualsCanonicalizing([$ana, $carla], array_values($this->parties($matter)));
            $this->assertSame($ana, $this->parties($matter)['Ana Paula de Souza Lima']);
            // Nova coleta: nada muda.
            $this->assertSame(['documented' => 0, 'added' => 0], $this->sync($t, $matter, $court));
        }
    }

    public function test_parente_sem_documento_no_tribunal_tambem_entra(): void
    {
        [$t, $matter] = $this->office();
        $this->party($t, $matter, 'José Carlos Pereira', 'PASSIVE');
        $this->assertSame(['documented' => 0, 'added' => 1], $this->sync($t, $matter, [['JOSÉ CARLOS PEREIRA', null, 'PASSIVE'], ['JOÃO CARLOS PEREIRA', null, 'PASSIVE']]));
        $this->assertCount(2, $this->parties($matter));
    }

    /** Uma parte do tribunal para um contato de grafia parecida: é a mesma parte, mas o CPF só entra se for só grafia. */
    #[DataProvider('spellings')]
    public function test_grafia_diferente(string $registered, string $court, bool $filled, string $kind = 'cpf'): void
    {
        [$t, $matter] = $this->office();
        $this->party($t, $matter, $registered);
        $document = $kind === 'cpf' ? Validators::cpfFromBase('444555666') : Validators::cnpjFromBase('112223330001');
        $this->assertSame(['documented' => (int) $filled, 'added' => 0], $this->sync($t, $matter, [[$court, $document]]));
        $this->assertSame([$registered => $filled ? $document : null], $this->parties($matter));
    }

    public static function spellings(): array
    {
        return [
            'letras trocadas' => ['Eliane Souza Lima', 'ELAINE SOUZA LIMA', true],
            's por z' => ['Luiz Carlos de Sousa', 'LUIS CARLOS SOUZA', true],
            'tipo da empresa' => ['Distribuidora do Vale Azul Ltda', 'DISTRIBUIDORA VALE AZUL LTDA. - ME', true, 'cnpj'],
            'consoante dobrada e h' => ['Matheus Pereira Lima', 'MATEUS PERREIRA LIMA', true],
            'ph, w e y' => ['Raphael Wagner Silveira', 'RAFAEL VAGNER SYLVEIRA', true],
            'sobrenome com uma letra a menos' => ['Ana Souza Oliveira', 'ANA SOUZA OLIVERA', true],
            'outro prenome' => ['José Carlos Pereira', 'JOÃO CARLOS PEREIRA', false],
            'segundo nome' => ['Ana Paula de Souza Lima', 'ANA CARLA DE SOUZA LIMA', false],
            'prenome com uma letra diferente' => ['Maria de Souza Lima', 'MARTA DE SOUZA LIMA', false],
            'prenome feminino com uma letra diferente' => ['Aline Souza Lima', 'ALICE SOUZA LIMA', false],
            'prenome com as letras em outra ordem' => ['Carla Souza Lima', 'CLARA SOUZA LIMA', false],
            'prenome com i e r trocados' => ['Maira Souza Lima', 'MARIA SOUZA LIMA', false],
            'prenome com uma letra a mais' => ['Marina Souza Lima', 'MARIANA SOUZA LIMA', false],
            'prenome com acento e outra letra' => ['José Carlos Pereira', 'JOSUÉ CARLOS PEREIRA', false],
            'prenome masculino com uma letra diferente' => ['Diego Souza Lima', 'DIOGO SOUZA LIMA', false],
            'segundo prenome com uma letra diferente' => ['Ana Aline Souza Lima', 'ANA ALICE SOUZA LIMA', false],
            'empresa de outro número' => ['Residencial Vale Azul 11 SPE Ltda', 'RESIDENCIAL VALE AZUL 12 SPE LTDA', false, 'cnpj'],
            'empresa de outro numeral romano' => ['Residencial Vale Azul II SPE Ltda', 'RESIDENCIAL VALE AZUL III SPE LTDA', false, 'cnpj'],
            'homem e mulher' => ['Mario de Souza Lima', 'MARIA DE SOUZA LIMA', false],
            'feminino do nome' => ['Gabriel Souza Lima', 'GABRIELA SOUZA LIMA', false],
            'empresa do grupo' => ['Banco Vale Azul S.A.', 'BANCO VALE AZUL S.A. LEASING', false, 'cnpj'],
            'pai e filho' => ['Antonio Carlos Pereira', 'ANTONIO CARLOS PEREIRA NETO', false],
        ];
    }

    public function test_duas_partes_parecidas_com_o_mesmo_contato_nao_gravam_cpf(): void
    {
        [$t, $matter] = $this->office();
        $this->party($t, $matter, 'Eliane Souza Lima');
        $court = [['ELAINE SOUZA LIMA', Validators::cpfFromBase('444555666')], ['ELIANA SOUZA LIMA', Validators::cpfFromBase('111222333')]];
        foreach ([1, 0] as $added) {
            $this->assertSame(['documented' => 0, 'added' => $added], $this->sync($t, $matter, $court));
            $this->assertNull($this->parties($matter)['Eliane Souza Lima']);
            $this->assertCount(2, $this->parties($matter));
        }
    }

    public function test_comando_conta_o_cpf_de_outra_parte_sem_gravar(): void
    {
        [$t, $matter] = $this->office();
        [$ana, $carla, $luis] = array_map(Validators::cpfFromBase(...), ['444555666', '111222333', '777888999']);
        $close = [];
        foreach (['Maria' => ['MARTA', '123456789'], 'Aline' => ['ALICE', '234567891'], 'Carla' => ['CLARA', '345678912']] as $name => [$other, $base]) {
            $this->party($t, $matter, "$name de Souza Lima", 'ACTIVE', ['documents' => ['cpf' => Validators::cpfFromBase($base)]]);
            $close[] = ['name' => "$other DE SOUZA LIMA", 'pole' => 'ACTIVE', 'document' => Validators::cpfFromBase($base)];
        }
        $wrong = $this->party($t, $matter, 'Ana Paula de Souza Lima', 'ACTIVE', ['documents' => ['cpf' => $carla]]);
        $this->party($t, $matter, 'Luiz Carlos de Sousa', 'ACTIVE', ['documents' => ['cpf' => $luis]]);
        LawsuitMonitor::admin()->create(['tenantId' => $t['tenant']->id, 'mode' => 'CNJ', 'status' => 'FOUND', 'createdById' => $t['user']->id, 'result' => [['cnjNumber' => '1', 'parties' => [
            ['name' => 'ANA CARLA DE SOUZA LIMA', 'pole' => 'ACTIVE', 'document' => $carla],
            ['name' => 'ANA PAULA DE SOUZA LIMA', 'pole' => 'ACTIVE', 'document' => $ana],
            ['name' => 'LUIS CARLOS SOUZA', 'pole' => 'ACTIVE', 'document' => $luis],
            ['name' => 'Sem documento', 'pole' => 'PASSIVE'],
            ...$close,
        ]]]]);

        $this->assertSame(0, Artisan::call('orvya:cpf-de-outra-parte', ['--escritorio' => $t['tenant']->id]));
        $out = Artisan::output();
        $this->assertMatchesRegularExpression('/nome parecido\s*\|\s*4\b/u', $out);
        $this->assertMatchesRegularExpression('/outro documento no tribunal\s*\|\s*1\b/u', $out);
        $this->assertStringNotContainsString('Ana Paula', $out);
        Artisan::call('orvya:cpf-de-outra-parte', ['--escritorio' => $t['tenant']->id, '--lista' => true]);
        $this->assertStringContainsString($wrong->id, Artisan::output());
        $this->assertSame($carla, $wrong->refresh()->documents['cpf']);
    }
}
