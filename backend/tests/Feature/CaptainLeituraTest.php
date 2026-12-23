<?php

namespace Tests\Feature;

use App\Core\Services\SettingsService;
use App\Models\Matter;
use App\Models\Movement;
use App\Models\Publication;
use App\Modules\Captain\Office\FakeOfficeLlm;
use App\Modules\Captain\Office\OfficeChat;
use App\Modules\Captain\Office\OfficeLlm;
use App\Modules\Captain\Office\OfficePolicy;
use Illuminate\Support\Carbon;
use Tests\ApiClient;
use Tests\TestCase;

/** O que as consultas do Assistente devolvem ao modelo: o marco do prazo de cada publicação e o total de cada lista. */
class CaptainLeituraTest extends TestCase
{
    private FakeOfficeLlm $llm;

    protected function setUp(): void
    {
        parent::setUp();
        $this->llm = new FakeOfficeLlm;
        $this->app->instance(OfficeLlm::class, $this->llm);
        config(['orvya.captain.anthropic_key' => 'sk-ant-plataforma-'.str_repeat('x', 20)]);
        $sa = $this->createSuperAdmin();
        $sa['client']->put('/superadmin/captain/offices/policy', ['enabled' => true])->assertOk();
    }

    protected function tearDown(): void
    {
        app(SettingsService::class)->remove(OfficePolicy::KEY);
        parent::tearDown();
    }

    /**
     * @param  list<array{0: string, 1: array<string, mixed>}>  $tools
     * @return list<mixed>
     */
    private function ask(ApiClient $client, array $tools): array
    {
        $from = count($this->llm->toolResults);
        $this->llm->script = [['tools' => $tools, 'text' => 'ok']];
        $client->post('/captain/copilot', ['message' => 'Consulte'])->assertOk();

        return array_column(array_slice($this->llm->toolResults, $from), 'result');
    }

    /** @param array<string, mixed> $t @param array<string, mixed> $data */
    private static function matter(array $t, string $title, array $data = []): Matter
    {
        return Matter::admin()->create($data + ['tenantId' => $t['tenant']->id, 'type' => 'LAWSUIT', 'title' => $title, 'visibility' => 'PUBLIC', 'responsibleId' => $t['user']->id, 'createdById' => $t['user']->id]);
    }

    /** @param array<string, mixed> $t @param array<string, mixed> $data */
    private static function publication(array $t, Carbon $at, array $data = []): Publication
    {
        return Publication::admin()->create($data + ['tenantId' => $t['tenant']->id, 'source' => 'DJEN', 'publishedAt' => $at, 'content' => 'Intime-se o autor para réplica no prazo de 15 dias.', 'status' => 'RECEIVED']);
    }

    public function test_prazo_da_publicacao_no_chat_e_o_mesmo_do_botao(): void
    {
        $t = $this->createTenantWithOwner();
        $day = Carbon::now('America/Sao_Paulo')->subDays(2)->setTime(12, 0);
        $analysis = ['resumo' => 'Réplica.', 'ato' => 'INTIMACAO', 'atoDescricao' => 'Réplica', 'providencia' => 'Apresentar réplica.', 'prazo' => ['existe' => true, 'dias' => 15, 'contagem' => 'UTEIS', 'finalidade' => 'Réplica', 'fundamento' => '15 dias'],
            'audiencia' => ['existe' => false], 'tarefa' => ['existe' => false], 'pontosDeAtencao' => []];
        foreach (['DJEN' => 'disponibilizacao', 'IMPORT' => 'publicacao'] as $source => $mark) {
            $p = self::publication($t, $day->copy()->utc(), ['source' => $source]);
            $this->llm->script = [['text' => json_encode($analysis)]];
            $button = $t['client']->post("/captain/tasks/publications/{$p->id}", [])->assertOk()->json('result.suggestions.0.dueDate');

            [$list, $one] = $this->ask($t['client'], [['listar_publicacoes', []], ['ver_publicacao', ['id' => $p->id]]]);
            $this->assertSame($mark, $one['marco'] ?? null, "ver_publicacao, $source");
            $this->assertSame($mark, collect($list['itens'] ?? $list)->firstWhere('id', $p->id)['marco'] ?? null, "listar_publicacoes, $source");
            [$calc] = $this->ask($t['client'], [['calcular_prazo', ['data' => $day->format('Y-m-d'), 'dias' => 15, 'marco' => $one['marco']]]]);
            $this->assertSame($button, $calc['vencimento'], $source);
        }

        // A triagem não manda mais tratar toda data como a da publicação.
        $this->assertStringNotContainsString('marco "publicacao"', OfficeChat::SKILLS['publicacoes']['prompt']);
        $this->assertStringContainsString('marco', OfficeChat::SKILLS['publicacoes']['prompt']);
        $this->assertStringContainsString('marco que ela traz', end($this->llm->calls)['descriptions']['calcular_prazo']);
    }

    public function test_andamento_que_veio_de_publicacao_do_djen_diz_que_a_data_e_a_da_disponibilizacao(): void
    {
        $t = $this->createTenantWithOwner();
        $m = self::matter($t, 'Ação de cobrança');
        $at = Carbon::now()->subDays(3);
        $make = static function (array $data) use ($t, $m, $at) {
            $p = self::publication($t, $at, $data + ['matterId' => $m->id]);

            return Movement::admin()->create(['tenantId' => $t['tenant']->id, 'matterId' => $m->id, 'source' => 'PUBLICATION', 'sourceKey' => 'publication:'.$p->id, 'occurredAt' => $at, 'contentHtml' => '<p>'.$p->content.'</p>']);
        };
        $djen = $make(['content' => 'Vista do DJEN.']);
        $imported = $make(['source' => 'IMPORT', 'content' => 'Vista importada.']);
        $manual = Movement::admin()->create(['tenantId' => $t['tenant']->id, 'matterId' => $m->id, 'source' => 'MANUAL', 'occurredAt' => $at, 'contentHtml' => '<p>Reunião.</p>']);

        [$found, $matter] = $this->ask($t['client'], [['buscar_andamentos', ['processoId' => $m->id]], ['ver_processo', ['id' => $m->id]]]);

        $items = collect($found['itens'] ?? $found)->keyBy('id');
        $marks = [$items[$djen->id]['marco'] ?? null, $items[$imported->id]['marco'] ?? null, $items[$manual->id]['marco'] ?? null];
        $this->assertSame(['disponibilizacao', 'publicacao', null], $marks);
        $lines = implode("\n", $matter['andamentos']);
        $this->assertStringContainsString('(publicação, data de disponibilização) Vista do DJEN.', $lines);
        $this->assertStringContainsString('(publicação) Vista importada.', $lines);
    }
}
