<?php

namespace Tests\Feature;

use App\Core\Shared\Validators;
use App\Models\Membership;
use App\Models\Movement;
use App\Models\Publication;
use App\Models\Workflow;
use App\Models\WorkflowStep;
use Illuminate\Support\Carbon;
use Tests\TestCase;

/** Tratamento da publicação: vínculo, atividades e fluxo de trabalho, avisos, exclusão e importação. */
class Lote03TratamentoTest extends TestCase
{
    use ActivitiesHelpers;

    private static function cnj(string $year = '2025'): string
    {
        $n7 = (string) random_int(1000000, 1899999);

        return $n7.Validators::cnjCheckDigits($n7, $year, '8', '26', '0100').$year.'8260100';
    }

    private function publication(string $tenantId, array $extra = []): Publication
    {
        return Publication::admin()->create($extra + ['tenantId' => $tenantId, 'source' => 'IMPORT', 'content' => 'Intimação de teste '.self::uid(), 'publishedAt' => Carbon::parse('2026-10-23T15:00:00Z'), 'status' => 'RECEIVED']);
    }

    /** @param list<array<string, mixed>> $steps */
    private function workflow(string $tenantId, array $steps): Workflow
    {
        $workflow = Workflow::admin()->create(['tenantId' => $tenantId, 'title' => 'Após publicação']);
        foreach ($steps as $i => $step) {
            WorkflowStep::admin()->create($step + ['tenantId' => $tenantId, 'workflowId' => $workflow->id, 'position' => $i + 1, 'type' => 'TASK', 'offsetSign' => 1, 'offsetDays' => 1, 'businessDays' => false, 'baseDate' => 'ACTIVITY_DATE', 'responsibleMode' => 'ACTIVITY_RESPONSIBLE']);
        }

        return $workflow;
    }

    private static function deactivate(string $tenantId, string $userId): void
    {
        Membership::admin()->where('tenantId', $tenantId)->where('userId', $userId)->update(['status' => 'INACTIVE']);
    }

    public function test_publicacao_em_processo_que_a_pessoa_nao_ve_nao_e_excluida_nem_trocada_de_processo(): void
    {
        ['client' => $owner, 'user' => $user, 'tenant' => $tenant] = $this->createTenantWithOwner();
        ['client' => $lawyer, 'user' => $other] = $this->addMember($tenant->id, 'AUTONOMOUS_LAWYER');
        $restricted = $this->newMatter($tenant->id, $user->id, ['visibility' => 'PRIVATE', 'cnjNumber' => $number = self::cnj()]);
        $mine = $this->newMatter($tenant->id, $other->id);
        $owner->post('/publications/import', ['items' => [['publishedAt' => '2026-10-22', 'content' => 'Intimação do processo.', 'cnjNumber' => $number]]])->assertStatus(201);
        $pub = Publication::admin()->where('matterId', $restricted->id)->sole();

        foreach (['exclude' => [], 'link' => ['matterId' => $mine->id], 'assign' => ['matterId' => $mine->id]] as $action => $body) {
            $lawyer->post("/publications/{$pub->id}/$action", $body)->assertStatus(409)->assertJsonPath('error.code', 'PUBLICATION_MATTER_RESTRICTED');
            $now = Publication::admin()->find($pub->id);
            $this->assertSame(['RECEIVED', 'Intimação do processo.', $restricted->id], [$now->status, $now->content, $now->matterId], $action);
            $this->assertSame(1, Movement::admin()->where('matterId', $restricted->id)->where('source', 'PUBLICATION')->count(), $action);
        }

        // Quem vê o processo continua trocando o vínculo e excluindo.
        $owner->post("/publications/{$pub->id}/link", ['matterId' => $mine->id])->assertOk()->assertJsonPath('matterId', $mine->id);
        $lawyer->post("/publications/{$pub->id}/exclude")->assertOk();
    }
}
