<?php

namespace Tests\Feature;

use App\Core\Jobs\JobsService;
use App\Models\Activity;
use App\Models\ActivityParticipant;
use App\Models\ActivitySeries;
use App\Models\Matter;
use App\Models\Membership;
use App\Modules\Activities\ActivityJobsService;
use Illuminate\Support\Carbon;
use PHPUnit\Framework\Attributes\DataProvider;
use Tests\ApiClient;
use Tests\TestCase;

/** Séries recorrentes: o modelo fica à parte das ocorrências, e cada pessoa só mexe nas que vê e pode editar. */
class Lote03SeriesTest extends TestCase
{
    use ActivitiesHelpers;

    private string $tenantId = '';

    /** Reunião às 10h (SP), a partir de amanhã. @param array<string, mixed> $extra */
    private function series(ApiClient $c, string $responsibleId, array $extra = []): string
    {
        $start = $this->addDays($this->spToday(), 1);

        return $c->post('/activities', $extra + $this->catalogTitle($c, 'EVENT', 'Reunião') + ['startAt' => "{$start}T13:00:00.000Z", 'endAt' => "{$start}T14:00:00.000Z", 'responsibleId' => $responsibleId, 'recurrenceRule' => 'WEEKLY'])
            ->assertStatus(201)->json('id');
    }

    /** @return list<Activity> ocorrências fora da lixeira, em ordem */
    private function open(string $title = ''): array
    {
        return Activity::admin()->where('tenantId', $this->tenantId)->where('type', 'EVENT')->whereNull('deletedAt')->when($title !== '', static fn ($q) => $q->where('title', $title))->orderBy('startAt')->get()->all();
    }

    /** @param list<Activity> $rows @return list<string> */
    private static function days(array $rows): array
    {
        return array_map(static fn (Activity $a) => $a->startAt->format('Y-m-d'), $rows);
    }

    /** A rotina diária, `$days` dias depois. */
    private function runLater(int $days): int
    {
        $this->travelTo(Carbon::now()->addDays($days));
        try {
            return app(JobsService::class)->runNow('activities.recurrence', ['tenantId' => $this->tenantId])['created'];
        } finally {
            $this->travelBack();
        }
    }

    private function office(): array
    {
        $office = $this->createTenantWithOwner();
        $this->tenantId = $office['tenant']->id;

        return $office;
    }

    public function test_excluir_ou_expurgar_a_primeira_ocorrencia_nao_para_a_serie(): void
    {
        ['client' => $c, 'user' => $user] = $this->office();
        $root = $this->series($c, $user->id);
        $before = count($this->open());
        $c->del("/activities/$root")->assertOk();
        $this->assertSame(1, $this->runLater(7));
        Activity::admin()->where('id', $root)->delete();
        $this->assertSame(1, $this->runLater(14));
        $rows = $this->open();
        $this->assertCount($before + 1, $rows);
        $this->assertSame([7], array_values(array_unique(array_map(static fn (int $i) => (int) $rows[$i]->startAt->diffInDays($rows[$i + 1]->startAt), range(0, count($rows) - 2)))));
    }

    public function test_ocorrencia_excluida_ou_mudada_de_dia_nao_nasce_de_novo(): void
    {
        ['client' => $c, 'user' => $user] = $this->office();
        $this->series($c, $user->id, ['recurrenceUntil' => $this->addDays($this->spToday(), 22)]);
        $rows = $this->open();
        $this->assertCount(4, $rows);
        $c->del("/activities/{$rows[3]->id}")->assertOk();
        Activity::admin()->where('id', $rows[3]->id)->delete();
        $c->patch("/activities/{$rows[2]->id}/quick", ['dueDate' => $this->addDays($this->spToday(), 14)])->assertOk();
        $this->assertSame(0, $this->runLater(1));
        $this->assertCount(3, $this->open());
    }

    public function test_somente_esta_fica_so_nela_e_esta_e_as_proximas_vale_para_as_que_vao_nascer(): void
    {
        ['client' => $c, 'user' => $user] = $this->office();
        $root = $this->series($c, $user->id);
        $c->put("/activities/$root", ['location' => 'Sala 9'])->assertOk();
        $rows = $this->open();
        $r = $c->put("/activities/{$rows[1]->id}?scope=following", ['location' => 'Auditório', 'startAt' => $rows[1]->startAt->copy()->addHour()->toIso8601ZuluString(), 'endAt' => $rows[1]->endAt->copy()->addHour()->toIso8601ZuluString()])->assertOk();
        $this->assertSame(count($rows) - 2, $r->json('following.changed'));
        $this->assertSame(1, $this->runLater(7));
        $after = $this->open();
        $this->assertSame('Sala 9', $after[0]->location);
        foreach (array_slice($after, 1) as $a) {
            $this->assertSame(['Auditório', '14:00', '15:00'], [$a->location, $a->startAt->format('H:i'), $a->endAt->format('H:i')]);
        }
    }

    public function test_mudar_ou_remover_a_recorrencia_muda_a_serie(): void
    {
        ['client' => $c, 'user' => $user] = $this->office();
        $root = $this->series($c, $user->id);
        $rows = $this->open();
        // Só nesta não existe outra recorrência; a tela não pode dizer que atualizou.
        $c->put("/activities/$root", ['recurrenceRule' => 'MONTHLY'])->assertStatus(422)->assertJsonPath('error.code', 'RECURRENCE_SCOPE');

        $until = $this->addDays($this->spToday(), 60);
        $r = $c->put("/activities/{$rows[2]->id}?scope=following", ['recurrenceRule' => 'MONTHLY', 'recurrenceUntil' => $until])->assertOk();
        $base = $rows[2]->startAt;
        $monthly = self::days(array_slice($rows, 0, 3));
        for ($n = 1; ($d = $base->copy()->addMonthsNoOverflow($n)->format('Y-m-d')) <= $until; $n++) {
            $monthly[] = $d;
        }
        $this->assertSame($monthly, self::days($this->open()));
        $this->assertSame(count($rows) - 3, $r->json('following.removed'));
        $this->assertSame($base->copy()->subDay()->format('Y-m-d'), Activity::admin()->find($root)->recurrenceUntil->format('Y-m-d'));

        // Fim estendido e encurtado.
        $c->put("/activities/{$rows[2]->id}?scope=following", ['recurrenceUntil' => $this->addDays($this->spToday(), 85)])->assertOk();
        $this->assertGreaterThan(count($monthly) - 1, count($this->open()));
        $c->put("/activities/{$rows[2]->id}?scope=following", ['recurrenceUntil' => $until])->assertOk();
        $this->assertSame($monthly, self::days($this->open()));

        // Removida a partir da segunda: ela vira avulsa e nada mais nasce.
        $c->put("/activities/{$rows[1]->id}?scope=following", ['recurrenceRule' => null, 'recurrenceUntil' => null])->assertOk()->assertJsonPath('seriesId', null)->assertJsonPath('recurrenceParentId', null);
        $this->assertSame(self::days(array_slice($rows, 0, 2)), self::days($this->open()));
        $this->assertSame(0, $this->runLater(30));
    }

    public function test_remover_a_recorrencia_de_uma_so_a_tira_da_serie(): void
    {
        ['client' => $c, 'user' => $user] = $this->office();
        $root = $this->series($c, $user->id);
        $c->put("/activities/$root", ['recurrenceRule' => null, 'recurrenceUntil' => null])->assertOk()->assertJsonPath('seriesId', null);
        $this->assertSame(1, $this->runLater(7));
        // De novo recorrente, começa outra série, sem se misturar com a primeira.
        $c->put("/activities/$root", ['recurrenceRule' => 'YEARLY'])->assertOk();
        $this->assertSame(2, ActivitySeries::admin()->where('tenantId', $this->tenantId)->count());
    }

    public function test_restaurar_o_que_saiu_com_esta_e_as_proximas_devolve_a_serie(): void
    {
        ['client' => $c, 'user' => $user] = $this->office();
        $this->series($c, $user->id);
        $rows = $this->open();
        $c->del("/activities/{$rows[2]->id}?scope=following")->assertOk()->assertJsonPath('deleted', count($rows) - 2);
        $this->assertSame(0, $this->runLater(7));
        // Uma das seguintes volta sozinha; a primeira que saiu traz as demais e a série.
        $c->post("/activities/{$rows[4]->id}/restore")->assertOk()->assertJsonPath('restored', 1);
        $c->post("/activities/{$rows[2]->id}/restore")->assertOk()->assertJsonPath('restored', count($rows) - 3);
        $this->assertSame(self::days($rows), self::days($this->open()));
        $this->assertNull(Activity::admin()->find($rows[0]->id)->recurrenceUntil);
        $this->assertSame(1, $this->runLater(7));
    }

    public function test_esta_e_as_proximas_so_alcanca_o_que_a_pessoa_ve_e_edita(): void
    {
        ['client' => $c, 'user' => $owner] = $this->office();
        ['client' => $ana, 'user' => $anaUser] = $this->addMember($this->tenantId, 'AUTONOMOUS_LAWYER');
        $private = $this->newMatter($this->tenantId, $owner->id, ['visibility' => 'PRIVATE']);
        $this->series($c, $owner->id);
        $rows = $this->open();
        $c->put("/activities/{$rows[1]->id}", ['responsibleId' => $anaUser->id])->assertOk();
        $c->put("/activities/{$rows[3]->id}", ['matterId' => $private->id])->assertOk();
        $ana->get("/activities/{$rows[3]->id}")->assertStatus(404);

        // Como a tela envia: todos os campos, com só o local mudado.
        $body = ['title' => $rows[1]->title, 'titleItemId' => $rows[1]->titleItemId, 'responsibleId' => $anaUser->id, 'matterId' => null, 'participantIds' => [], 'location' => 'Sala da Ana',
            'startAt' => $rows[1]->startAt->toIso8601ZuluString(), 'endAt' => $rows[1]->endAt->toIso8601ZuluString(), 'recurrenceRule' => 'WEEKLY', 'recurrenceUntil' => null];
        $r = $ana->put("/activities/{$rows[1]->id}?scope=following", $body)->assertOk();
        $this->assertSame(['changed' => 0, 'removed' => 0, 'created' => 0, 'kept' => count($rows) - 3], $r->json('following'));
        $ana->get("/activities/{$rows[3]->id}")->assertStatus(404);
        foreach (array_slice($this->open(), 2) as $a) {
            $this->assertSame([$owner->id, null], [$a->responsibleId, $a->location]);
        }
        $this->assertSame($private->id, Activity::admin()->find($rows[3]->id)->matterId);
        $ana->put("/activities/{$rows[1]->id}?scope=following", ['recurrenceRule' => null])->assertStatus(403);
        $this->runLater(7);
        $last = $this->open()[count($rows)];
        $this->assertSame([$owner->id, null], [$last->responsibleId, $last->location]);

        // O titular muda só o local: o vínculo e o responsável de cada uma ficam.
        $c->put("/activities/{$rows[0]->id}?scope=following", ['location' => 'Auditório', 'matterId' => null, 'responsibleId' => $owner->id])->assertOk();
        $this->assertSame([$anaUser->id, 'Auditório'], array_values(Activity::admin()->find($rows[1]->id)->only(['responsibleId', 'location'])));
        $this->assertSame($private->id, Activity::admin()->find($rows[3]->id)->matterId);

        // Passar as próximas para a Ana não a torna responsável pela do processo que ela não vê.
        $r = $c->put("/activities/{$rows[0]->id}?scope=following", ['responsibleId' => $anaUser->id])->assertOk();
        $this->assertSame(1, $r->json('following.kept'));
        $this->assertSame($owner->id, Activity::admin()->find($rows[3]->id)->responsibleId);
        $this->assertSame($anaUser->id, Activity::admin()->find($rows[4]->id)->responsibleId);
    }

    public function test_excluir_esta_e_as_proximas_so_alcanca_o_que_a_pessoa_pode_excluir(): void
    {
        ['client' => $c, 'user' => $owner] = $this->office();
        ['client' => $ana, 'user' => $anaUser] = $this->addMember($this->tenantId, 'AUTONOMOUS_LAWYER');
        $private = $this->newMatter($this->tenantId, $owner->id, ['visibility' => 'PRIVATE']);
        $this->series($ana, $anaUser->id);
        $rows = $this->open();
        $c->put("/activities/{$rows[3]->id}", ['matterId' => $private->id, 'responsibleId' => $owner->id])->assertOk();
        $ana->del("/activities/{$rows[1]->id}?scope=following")->assertOk()->assertJsonPath('deleted', count($rows) - 2);
        $this->assertNull(Activity::admin()->find($rows[3]->id)->deletedAt);
    }

    public function test_proximas_ocorrencias_nao_nascem_com_quem_saiu(): void
    {
        ['client' => $c, 'user' => $owner] = $this->office();
        ['user' => $ana] = $this->addMember($this->tenantId, 'AUTONOMOUS_LAWYER');
        ['user' => $bia] = $this->addMember($this->tenantId, 'AUTONOMOUS_LAWYER');
        $this->series($c, $ana->id, ['participantIds' => [$bia->id]]);
        $n = count($this->open());
        Membership::admin()->where('tenantId', $this->tenantId)->whereIn('userId', [$ana->id, $bia->id])->update(['status' => 'INACTIVE']);
        $this->assertSame(1, $this->runLater(7));
        $last = $this->open()[$n];
        $this->assertSame($owner->id, $last->responsibleId);
        $this->assertSame(0, ActivityParticipant::admin()->where('activityId', $last->id)->count());
    }

    public function test_processo_restrito_na_lixeira_ou_expurgado_nao_solta_as_proximas(): void
    {
        ['client' => $c, 'user' => $owner] = $this->office();
        ['client' => $ana] = $this->addMember($this->tenantId, 'AUTONOMOUS_LAWYER');
        $matter = $this->newMatter($this->tenantId, $owner->id, ['visibility' => 'PRIVATE']);
        $this->series($c, $owner->id, ['matterId' => $matter->id]);
        $n = count($this->open());
        $c->del("/matters/{$matter->id}")->assertStatus(204);
        $this->assertSame(1, $this->runLater(7));
        $last = $this->open()[$n];
        $this->assertSame([null, $matter->id], [$last->matterId, $last->restrictedMatterId]);
        $ana->get("/activities/{$last->id}")->assertStatus(404);
        // Restaurado, a série volta a nascer no processo.
        $c->post("/trash/MATTER/{$matter->id}/restore")->assertOk();
        $this->assertSame(1, $this->runLater(14));
        $this->assertSame($matter->id, $this->open()[$n + 1]->matterId);
        // Expurgado de vez, com a restrição já anotada: nada nasce solto.
        $c->del("/matters/{$matter->id}")->assertStatus(204);
        $this->assertSame(1, $this->runLater(21));
        Activity::admin()->where('tenantId', $this->tenantId)->delete();
        Matter::admin()->where('id', $matter->id)->delete();
        $this->assertSame(0, $this->runLater(28));
    }

    public function test_limpeza_da_conta_encerra_as_series_e_exclusao_de_membro_as_transfere(): void
    {
        ['client' => $c, 'user' => $owner] = $office = $this->office();
        ['user' => $ana] = $this->addMember($this->tenantId, 'AUTONOMOUS_LAWYER');
        $this->series($c, $ana->id);
        $member = Membership::admin()->where('tenantId', $this->tenantId)->where('userId', $ana->id)->value('id');
        $c->del("/office/members/$member")->assertSuccessful();
        $this->assertSame($owner->id, ActivitySeries::admin()->where('tenantId', $this->tenantId)->value('responsibleId'));
        $this->assertSame(1, $this->runLater(7));
        $c->post('/office/maintenance/cleanup-account', ['confirm' => $office['tenant']->name])->assertSuccessful();
        $this->assertSame(0, $this->runLater(14));
        $this->assertCount(0, $this->open());
    }

    public function test_restaurar_traz_so_o_que_saiu_junto(): void
    {
        ['client' => $c, 'user' => $user] = $this->office();
        $this->travelTo(Carbon::now()->startOfSecond());
        $this->series($c, $user->id);
        $rows = $this->open();
        // Excluídas uma a uma no mesmo segundo, como na seleção da lista: cada uma volta sozinha.
        foreach ([1, 2, 3] as $i) {
            $c->del("/activities/{$rows[$i]->id}")->assertOk();
        }
        $c->post("/activities/{$rows[1]->id}/restore")->assertOk()->assertJsonPath('restored', 1);
        $this->assertCount(count($rows) - 2, $this->open());
        foreach ([2, 3] as $i) {
            $c->post("/activities/{$rows[$i]->id}/restore")->assertOk()->assertJsonPath('restored', 1);
        }
        // Lote da lixeira com as que a primeira já trouxe: restaurar de novo não é falha nem muda nada.
        $c->del("/activities/{$rows[2]->id}?scope=following")->assertOk();
        $c->post("/activities/{$rows[2]->id}/restore")->assertOk()->assertJsonPath('restored', count($rows) - 2);
        $version = Activity::admin()->find($rows[3]->id)->version;
        $c->post("/activities/{$rows[3]->id}/restore")->assertOk()->assertJsonPath('restored', 0);
        $this->assertSame($version, Activity::admin()->find($rows[3]->id)->version);

        // A troca de regra tira as antigas; quem quer uma delas de volta recebe só essa.
        $c->put("/activities/{$rows[0]->id}?scope=following", ['recurrenceRule' => 'MONTHLY'])->assertOk();
        $before = count($this->open());
        $c->post("/activities/{$rows[1]->id}/restore")->assertOk()->assertJsonPath('restored', 1);
        $this->assertCount($before + 1, $this->open());
    }

    /** @return array<string, array{0: list<int>}> */
    public static function restoreOrders(): array
    {
        return ['da última para a primeira' => [[3, 5]], 'da primeira para a última' => [[5, 3]]];
    }

    /** @param list<int> $order */
    #[DataProvider('restoreOrders')]
    public function test_serie_encerrada_duas_vezes_volta_inteira(array $order): void
    {
        ['client' => $c, 'user' => $user] = $this->office();
        $this->series($c, $user->id);
        $rows = $this->open();
        $c->del("/activities/{$rows[5]->id}?scope=following")->assertOk();
        $c->del("/activities/{$rows[3]->id}?scope=following")->assertOk()->assertJsonPath('deleted', 2);
        $until = static fn (int $i) => $rows[$i]->dueDate->copy()->subDay()->format('Y-m-d');
        $seriesUntil = fn () => ActivitySeries::admin()->where('tenantId', $this->tenantId)->firstOrFail()->recurrenceUntil?->format('Y-m-d');

        // Desfeita só uma das exclusões, vale o fim da outra.
        $c->post("/activities/{$rows[$order[0]]->id}/restore")->assertOk();
        $this->assertSame($until($order[1]), $seriesUntil());
        $c->post("/activities/{$rows[$order[1]]->id}/restore")->assertOk();
        $this->assertNull($seriesUntil());
        $this->assertSame(self::days($rows), self::days($this->open()));
        $this->assertSame([null], array_values(array_unique(array_map(static fn (Activity $a) => $a->recurrenceUntil, $this->open()))));
        $this->assertSame(1, $this->runLater(7));
    }

    public function test_encurtar_a_serie_nao_exclui_a_ocorrencia_encerrada(): void
    {
        ['client' => $c, 'user' => $user] = $this->office();
        $this->series($c, $user->id);
        $rows = $this->open();
        $c->post("/activities/{$rows[3]->id}/complete", ['result' => 'Ata assinada'])->assertOk();
        $c->put("/activities/{$rows[0]->id}?scope=following", ['recurrenceUntil' => $this->addDays($this->spToday(), 9)])->assertOk()->assertJsonPath('following.removed', count($rows) - 3);
        $this->assertSame(self::days([$rows[0], $rows[1], $rows[3]]), self::days($this->open()));
        $this->assertSame('Ata assinada', Activity::admin()->find($rows[3]->id)->completionResult);
    }

    public function test_expurgo_apaga_o_modelo_da_serie_que_ficou_sem_ocorrencia(): void
    {
        ['client' => $c, 'user' => $user] = $this->office();
        $purge = fn (int $days) => app(ActivityJobsService::class)->purge(Carbon::now()->addDays($days), $this->tenantId);
        $kept = $this->series($c, $user->id);
        $root = $this->series($c, $user->id, $this->catalogTitle($c, 'EVENT', 'Encerrada'));
        $second = $this->open('Encerrada')[1];
        $c->del("/activities/{$second->id}?scope=following")->assertOk();
        $series = fn () => ActivitySeries::admin()->where('tenantId', $this->tenantId)->pluck('template')->pluck('title')->sort()->values()->all();
        // Ainda há a primeira ocorrência; a outra série continua, mesmo sem nenhuma no momento.
        $purge(32);
        $this->assertSame(['Encerrada', 'Reunião'], $series());
        $c->del("/activities/$root")->assertOk();
        Activity::admin()->whereIn('id', array_map(static fn (Activity $a) => $a->id, $this->open('Reunião')))->delete();
        $purge(1);
        $this->assertSame(['Encerrada', 'Reunião'], $series());
        $purge(32);
        $this->assertSame(['Reunião'], $series());
        $this->assertNull(Activity::admin()->find($kept));
    }

    public function test_esta_e_as_proximas_leva_a_outro_processo_tambem_as_que_vao_nascer(): void
    {
        ['client' => $c, 'user' => $user] = $this->office();
        $gone = $this->newMatter($this->tenantId, $user->id);
        $next = $this->newMatter($this->tenantId, $user->id);
        $this->series($c, $user->id, ['matterId' => $gone->id]);
        $rows = $this->open();
        $c->del("/matters/{$gone->id}")->assertStatus(204);
        // Mudança que não é de vínculo: restaurado o processo, a série ainda o acompanha.
        $c->put("/activities/{$rows[0]->id}?scope=following", ['location' => 'Sala 2'])->assertOk();
        $this->assertSame($gone->id, ActivitySeries::admin()->where('tenantId', $this->tenantId)->value('matterId'));

        $c->put("/activities/{$rows[0]->id}?scope=following", ['matterId' => $next->id])->assertOk()->assertJsonPath('following.changed', count($rows) - 1);
        $this->assertSame(1, $this->runLater(7));
        $this->assertSame([$next->id], array_values(array_unique(array_map(static fn (Activity $a) => $a->matterId, $this->open()))));
    }

    /** Tarefa em série, só pela API e pelos apps. @return list<Activity> */
    private function taskSeries(ApiClient $c, string $responsibleId): array
    {
        $c->post('/activities', $this->catalogTitle($c, 'TASK', 'Conferir') + ['dueDate' => $this->addDays($this->spToday(), 1), 'responsibleId' => $responsibleId, 'taskListId' => $this->defaultList($c), 'recurrenceRule' => 'WEEKDAYS'])->assertStatus(201);

        return Activity::admin()->where('tenantId', $this->tenantId)->orderBy('dueDate')->get()->all();
    }

    public function test_serie_nao_fica_sem_data(): void
    {
        ['client' => $c, 'user' => $user] = $this->office();
        $rows = $this->taskSeries($c, $user->id);
        foreach ([['dueDate' => null], ['dueDate' => null, 'recurrenceRule' => 'WEEKLY']] as $body) {
            $c->put("/activities/{$rows[2]->id}?scope=following", $body)->assertStatus(422)->assertJsonPath('error.details.fieldErrors.0.path', 'dueDate');
        }
        $this->assertNotNull(Activity::admin()->find($rows[2]->id)->dueDate);

        // Só nesta, pode. Sem data, ela não tem próximas: o que se muda ou se exclui é só ela.
        $c->put("/activities/{$rows[2]->id}", ['dueDate' => null])->assertOk();
        $c->put("/activities/{$rows[2]->id}?scope=following", ['location' => 'Sala 2'])->assertOk();
        $this->assertSame(1, Activity::admin()->where('tenantId', $this->tenantId)->where('location', 'Sala 2')->count());
        $c->put("/activities/{$rows[2]->id}?scope=following", ['recurrenceRule' => 'WEEKLY'])->assertStatus(422);
        $c->del("/activities/{$rows[2]->id}?scope=following")->assertOk()->assertJsonPath('deleted', 1);

        // Encerrar a série e deixar a tarefa avulsa sem data também pode.
        $c->put("/activities/{$rows[3]->id}?scope=following", ['dueDate' => null, 'recurrenceRule' => null])->assertOk();
        $this->assertSame(3, Activity::admin()->where('tenantId', $this->tenantId)->whereNull('deletedAt')->count());
    }

    public function test_prazo_em_serie_pela_tela_nao_perde_o_fim_da_recorrencia(): void
    {
        ['client' => $c, 'user' => $user] = $this->office();
        $matter = $this->newMatter($this->tenantId, $user->id);
        $first = $this->addDays($this->spToday(), 1);
        $until = $this->addDays($first, 22);
        $c->post('/activities', $this->catalogTitle($c, 'DEADLINE', 'Relatório') + ['dueDate' => $first, 'responsibleId' => $user->id, 'matterId' => $matter->id, 'recurrenceRule' => 'WEEKLY', 'recurrenceUntil' => $until])->assertStatus(201);
        $rows = fn () => Activity::admin()->where('tenantId', $this->tenantId)->whereNull('deletedAt')->orderBy('dueDate')->get()->all();
        $a = $rows()[1];
        // O formulário não mostra a recorrência fora de evento e a manda sempre sem o fim.
        $body = ['title' => $a->title, 'titleItemId' => $a->titleItemId, 'description' => 'Conferir', 'dueDate' => $a->dueDate->format('Y-m-d'), 'matterId' => $matter->id, 'responsibleId' => $user->id, 'recurrenceRule' => 'WEEKLY', 'recurrenceUntil' => null];
        $c->put("/activities/{$a->id}?scope=this", $body)->assertOk()->assertJsonPath('description', 'Conferir')->assertJsonPath('recurrenceUntil', $until);
        $c->put("/activities/{$a->id}?scope=following", ['description' => 'Rever'] + $body)->assertOk()->assertJsonPath('following.created', 0);
        $this->assertCount(4, $rows());
        // Sem a regra junto, tirar o fim é um pedido de verdade.
        $c->put("/activities/{$a->id}?scope=following", ['recurrenceUntil' => null])->assertOk();
        $this->assertGreaterThan(4, count($rows()));
    }

    public function test_dia_inteiro_nas_proximas_mantem_o_dia_de_cada_uma(): void
    {
        ['client' => $c, 'user' => $user] = $this->office();
        $this->series($c, $user->id);
        $rows = $this->open();
        $days = fn () => array_map(static fn (Activity $a) => $a->dueDate->format('Y-m-d'), $this->open());
        $before = $days();
        $day = $before[1];
        // Só esta passa para as 15h; depois, a partir dela, dia inteiro.
        $c->put("/activities/{$rows[1]->id}", ['startAt' => "{$day}T18:00:00Z", 'endAt' => "{$day}T19:00:00Z"])->assertOk();
        $c->put("/activities/{$rows[1]->id}?scope=following", ['allDay' => true, 'startAt' => "{$day}T03:00:00Z", 'endAt' => "{$day}T03:00:00Z"])->assertOk();
        $this->assertSame($before, $days());
        $this->assertSame(['03:00'], array_values(array_unique(array_map(static fn (Activity $a) => $a->startAt->format('H:i'), array_slice($this->open(), 1)))));

        // De volta à hora marcada: a que já tinha a própria hora continua no mesmo dia, e as novas nascem no horário novo.
        $c->put("/activities/{$rows[4]->id}", ['allDay' => false, 'startAt' => "{$before[4]}T18:00:00Z", 'endAt' => "{$before[4]}T19:00:00Z"])->assertOk();
        $c->put("/activities/{$rows[1]->id}?scope=following", ['allDay' => false, 'startAt' => "{$day}T13:00:00Z", 'endAt' => "{$day}T14:00:00Z"])->assertOk();
        $this->assertSame($before, $days());
        $this->assertSame(1, $this->runLater(7));
        $after = $this->open();
        $this->assertSame('13:00', end($after)->startAt->format('H:i'));
    }

    public function test_serie_mensal_do_dia_31_antecipada_nao_repete_o_mes(): void
    {
        $this->travelTo(Carbon::parse('2027-02-05T15:00:00Z'));
        ['client' => $c, 'user' => $user] = $this->office();
        $c->post('/activities', $this->catalogTitle($c, 'EVENT', 'Fechamento') + ['startAt' => '2027-01-31T13:00:00Z', 'endAt' => '2027-01-31T14:00:00Z', 'responsibleId' => $user->id, 'recurrenceRule' => 'MONTHLY'])->assertStatus(201);
        $rows = $this->open();
        $this->assertSame(['2027-01-31', '2027-02-28', '2027-03-31', '2027-04-30'], self::days($rows));
        $c->put("/activities/{$rows[2]->id}?scope=following", ['startAt' => '2027-03-28T13:00:00Z', 'endAt' => '2027-03-28T14:00:00Z'])->assertOk()->assertJsonPath('following.changed', 1);
        $this->assertSame(['2027-01-31', '2027-02-28', '2027-03-28', '2027-04-28'], self::days($this->open()));
        $this->travelTo(Carbon::parse('2027-03-05T15:00:00Z'));
        app(JobsService::class)->runNow('activities.recurrence', ['tenantId' => $this->tenantId]);
        $this->assertSame(['2027-01-31', '2027-02-28', '2027-03-28', '2027-04-28', '2027-05-28'], self::days($this->open()));
    }

    public function test_ocorrencia_criada_pela_versao_anterior_entra_na_serie(): void
    {
        ['client' => $c, 'user' => $user] = $this->office();
        $root = $this->series($c, $user->id);
        $rows = $this->open();
        $last = end($rows);
        $old = Activity::admin()->create($last->only(['tenantId', 'type', 'title', 'createdById', 'responsibleId', 'recurrenceRule']) + [
            'startAt' => $last->startAt->copy()->addDays(7), 'endAt' => $last->endAt->copy()->addDays(7), 'dueDate' => $last->dueDate->copy()->addDays(7), 'recurrenceParentId' => $root,
        ]);
        $this->assertSame(0, $this->runLater(7));
        $this->assertCount(count($rows) + 1, $this->open());
        $this->assertSame($last->seriesId, Activity::admin()->find($old->id)->seriesId);
        $this->assertSame(1, $this->runLater(14));
    }
}
