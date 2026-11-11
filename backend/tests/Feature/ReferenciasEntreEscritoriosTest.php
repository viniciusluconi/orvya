<?php

namespace Tests\Feature;

use App\Models\Publication;
use Illuminate\Support\Carbon;
use Illuminate\Support\Facades\DB;
use PHPUnit\Framework\Attributes\DataProvider;
use Tests\TestCase;

/**
 * Tabela por rota: ID de outro escritório no corpo responde 422 (campo) ou 404, nunca 2xx nem 500, e nada é gravado.
 * Era a dívida "tabela por rota" do §5 da revisão funcional: até aqui a defesa final era a FK composta (REV-017).
 * Atividades e processos já têm a sua (ActivitiesIsolationTest e MattersTest); aqui entram as demais rotas de criação.
 * Cada rota tem um caso de controle, com todos os IDs do próprio escritório, que precisa ser aceito.
 */
class ReferenciasEntreEscritoriosTest extends TestCase
{
    use FinancialFixtures;

    /** @return array<string, array{0: string, 1: string, 2: \Closure(array, array): array}> rota, campo trocado, corpo(a, alvo) */
    public static function casos(): array
    {
        $consultation = static fn (array $a, array $t) => ['clientIds' => [$t['contact']->id], 'subject' => 'REV atendimento', 'noteHtml' => '<p>x</p>', 'matterId' => $t['matter']->id, 'responsibleId' => $t['user']->id];
        $honorary = static fn (array $a, array $t) => ['items' => [['dueDate' => '2026-12-10', 'value' => '100', 'description' => 'REV honorário']], 'matterId' => $t['matter']->id, 'clientId' => $t['contact']->id, 'responsibleId' => $t['user']->id];
        $expense = static fn (array $a, array $t) => ['kind' => 'CLIENT_EXPENSE', 'items' => [['date' => '2026-12-10', 'value' => '50', 'description' => 'REV despesa']], 'matterId' => $t['matter']->id, 'clientId' => $t['contact']->id, 'responsibleId' => $t['user']->id];
        $entry = static fn (array $a, array $t) => ['direction' => 'OUT', 'dueDate' => '2026-12-10', 'description' => 'REV lançamento', 'value' => '10', 'counterpartId' => $t['contact']->id, 'categoryId' => self::cat($t, 'Aluguel')['id'], 'accountId' => $t['defaultAccount']['id'], 'matterId' => $t['matter']->id];
        $link = static fn (array $a, array $t) => ['url' => 'https://exemplo.com.br/rev', 'description' => 'REV link', 'matterId' => $t['matter']->id];

        return [
            'atendimento: cliente' => ['/consultations', 'clientIds', $consultation],
            'atendimento: processo' => ['/consultations', 'matterId', $consultation],
            'atendimento: responsável' => ['/consultations', 'responsibleId', $consultation],
            'honorário: cliente' => ['/honoraries', 'clientId', $honorary],
            'honorário: processo' => ['/honoraries', 'matterId', $honorary],
            'honorário: responsável' => ['/honoraries', 'responsibleId', $honorary],
            'despesa: cliente' => ['/expenses', 'clientId', $expense],
            'despesa: processo' => ['/expenses', 'matterId', $expense],
            'lançamento: contraparte' => ['/financial/entries', 'counterpartId', $entry],
            'lançamento: categoria' => ['/financial/entries', 'categoryId', $entry],
            'lançamento: conta' => ['/financial/entries', 'accountId', $entry],
            'lançamento: processo' => ['/financial/entries', 'matterId', $entry],
            'documento por link: processo' => ['/documents/link', 'matterId', $link],
        ];
    }

    /** Monta o corpo com os IDs de A e troca só o campo testado pelo ID equivalente de B. */
    private static function body(\Closure $build, array $a, array $b, string $field): array
    {
        $own = $build($a, $a);
        $foreign = $build($a, $b);
        $own[$field] = $foreign[$field];

        return $own;
    }

    #[DataProvider('casos')]
    public function test_id_de_outro_escritorio_no_corpo_e_recusado_sem_gravar(string $path, string $field, \Closure $build): void
    {
        $a = $this->office();
        $b = $this->office();

        $control = $a['client']->post($path, $build($a, $a));
        $this->assertContains($control->status(), [200, 201], "controle de $path: ".$control->getContent());

        $before = $this->rows($a['tenant']->id);
        $r = $a['client']->post($path, self::body($build, $a, $b, $field));
        $this->assertContains($r->status(), [404, 422], "$path com $field de outro escritório: ".$r->getContent());
        if ($r->status() === 422) {
            $paths = array_column($r->json('error.details.fieldErrors') ?? [], 'path');
            $this->assertTrue((bool) array_filter($paths, static fn ($p) => $p === $field || str_starts_with((string) $p, "$field.")), "erro no campo $field: ".$r->getContent());
        }
        $this->assertSame($before, $this->rows($a['tenant']->id), 'nada pode ser gravado');
    }

    public function test_atribuir_publicacao_a_processo_de_outro_escritorio_e_recusado(): void
    {
        $a = $this->office();
        $b = $this->office();
        $pub = Publication::admin()->create(['tenantId' => $a['tenant']->id, 'source' => 'IMPORT', 'content' => 'REV publicação', 'publishedAt' => Carbon::now(), 'status' => 'RECEIVED']);

        $r = $a['client']->post("/publications/{$pub->id}/assign", ['matterId' => $b['matter']->id]);
        $this->assertContains($r->status(), [404, 422], $r->getContent());
        $this->assertSame(['RECEIVED', null], [$pub->fresh()->status, $pub->fresh()->matterId]);
        $a['client']->post("/publications/{$pub->id}/assign", ['matterId' => $a['matter']->id])->assertOk();
    }

    /** Contagem das tabelas que as rotas acima gravam, no escritório. @return array<string, int> */
    private function rows(string $tenantId): array
    {
        $out = [];
        foreach (['Consultation', 'Honorary', 'Expense', 'FinancialEntry', 'Document'] as $table) {
            $out[$table] = (int) DB::connection('admin')->table($table)->where('tenantId', $tenantId)->count();
        }

        return $out;
    }
}
