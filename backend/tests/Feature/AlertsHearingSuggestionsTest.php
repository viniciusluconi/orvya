<?php

namespace Tests\Feature;

use App\Core\Context\Ctx;
use App\Core\Database\Db;
use App\Core\Shared\CourtHearings;
use App\Models\Activity;
use App\Models\Alert;
use App\Models\Consultation;
use App\Models\HearingSuggestionFeedback;
use App\Models\Matter;
use App\Modules\Alerts\AlertsService;
use App\Modules\Alerts\HearingFeedback;
use Illuminate\Support\Carbon;
use Tests\ApiClient;
use Tests\TestCase;

/** Sugestões de audiência nos avisos e na lista de andamentos (movement-hearing-suggestions, matter-hearing-suggestions e hearing-suggestion-feedback). */
class AlertsHearingSuggestionsTest extends TestCase
{
    use ActivitiesHelpers;

    private const PROJUDI_LINK = "EXPEDIÇÃO DE LINK AUDIENCIA\nReferente ao evento (seq. 50) AUDIÊNCIA DE CONCILIAÇÃO DESIGNADA(03/11/2026 14:19:24). Identificador do Cumprimento: 0008";

    private const PROJUDI_DESIGNADA = "AUDIÊNCIA DE INSTRUÇÃO E JULGAMENTO DESIGNADA\n(Agendada para: 03 de junho de 2027 às 16:30, em 4ª Vara Criminal de Cascavel, Modalidade: Presencial)";

    private int $sequence = 0;

    private array $f;

    private function setupScenario(): void
    {
        $this->f = $this->createTenantWithOwner();
        $this->f['matter'] = Matter::admin()->create(['tenantId' => $this->f['tenant']->id, 'type' => 'LAWSUIT', 'title' => 'Processo com audiência', 'responsibleId' => $this->f['user']->id, 'createdById' => $this->f['user']->id]);
    }

    private function client(): ApiClient
    {
        return $this->f['client'];
    }

    private function notify(string $userId, array $movementIds, ?Matter $matter = null)
    {
        $matter ??= $this->f['matter'];

        return app(AlertsService::class)->notify($userId, ['tenantId' => $this->f['tenant']->id, 'category' => 'MOVEMENT', 'title' => 'Novo andamento recebido', 'body' => $matter->title, 'link' => "/app/matters/{$matter->id}", 'movement' => ['matterId' => $matter->id, 'movementIds' => $movementIds]]);
    }

    private function receiveMany(array $texts, ?string $userId = null, ?Matter $target = null): array
    {
        $target ??= $this->f['matter'];
        $fresh = $this->persistMovements($this->f['tenant']->id, $target->id, $texts, $this->sequence);
        $this->notify($userId ?? $this->f['user']->id, array_map(static fn ($m) => $m->id, $fresh), $target);

        return $fresh;
    }

    private function receive(string $text, ?string $userId = null)
    {
        return $this->receiveMany([$text], $userId)[0];
    }

    /** Andamento gravado sem aviso. */
    private function movementOnly(string $text)
    {
        return $this->persistMovements($this->f['tenant']->id, $this->f['matter']->id, [$text], $this->sequence)[0];
    }

    private function hearing(string $status = 'OPEN', array $extra = []): Activity
    {
        return Activity::admin()->create($extra + ['tenantId' => $this->f['tenant']->id, 'matterId' => $this->f['matter']->id, 'type' => 'HEARING', 'title' => 'Conciliação', 'status' => $status, 'startAt' => Carbon::parse('2026-12-18T17:30:00Z'), 'responsibleId' => $this->f['user']->id, 'createdById' => $this->f['user']->id, 'externalEmails' => []]);
    }

    private function alerts(?ApiClient $client = null): array
    {
        $r = ($client ?? $this->client())->get('/alerts?category=MOVEMENT');
        $r->assertOk();

        return $r->json();
    }

    private function suggestions(): array
    {
        return array_merge(...array_map(static fn ($row) => $row['hearingSuggestions'], $this->alerts()['items']));
    }

    private function rowOf(string $movementId, ?ApiClient $client = null): array
    {
        foreach ($this->alerts($client)['items'] as $row) {
            if (in_array($movementId, $row['movementIds'], true)) {
                return $row;
            }
        }
        $this->fail('Aviso não encontrado');
    }

    private function feedbackRows(): mixed
    {
        return HearingSuggestionFeedback::admin()->where('tenantId', $this->f['tenant']->id)->orderBy('createdAt')->get();
    }

    private function listed(?ApiClient $client = null): array
    {
        $r = ($client ?? $this->client())->get("/matters/{$this->f['matter']->id}/hearing-suggestions");
        $r->assertOk();

        return $r->json('items');
    }

    private function hearingTitle(): array
    {
        return $this->catalogTitle($this->client(), 'HEARING', 'Conciliação');
    }

    private function createHearing(string $startAt, string $sourceMovementId)
    {
        return $this->client()->post('/activities', $this->hearingTitle() + ['matterId' => $this->f['matter']->id, 'responsibleId' => $this->f['user']->id, 'startAt' => $startAt, 'modality' => 'PRESENCIAL', 'sourceMovementId' => $sourceMovementId]);
    }

    // ---------------- Detecção ----------------

    public function test_detecta_data_horario_regra_e_confianca(): void
    {
        $d = CourtHearings::detectCourtHearing(self::PROJUDI_DESIGNADA);
        $this->assertSame('SCHEDULED', $d['event']);
        $this->assertSame('Audiência de instrução e julgamento', $d['title']);
        $this->assertSame('2027-06-03', $d['date']);
        $this->assertSame('16:30', $d['time']);
        $this->assertSame('PRESENCIAL', $d['modality']);
        $this->assertSame('SCHEDULED/AGENDADA_PARA', $d['rule']);
        $this->assertSame(0.9, $d['confidence']);

        $v = CourtHearings::detectCourtHearing("AUDIÊNCIA AGENDADA\nConciliação. Data: 20/12/2026 às 14h30.\nModalidade: virtual\nLink: https://meet.example/audiencia");
        $this->assertSame(['2026-12-20', '14:30', 'VIRTUAL', 'https://meet.example/audiencia'], [$v['date'], $v['time'], $v['modality'], $v['meetingUrl']]);

        $this->assertNull(CourtHearings::detectCourtHearing('Conclusos para despacho'));
        $this->assertNull(CourtHearings::detectCourtHearing('Audiência: requer a parte a redesignação da audiência.'));
        $this->assertSame('CANCELED/SEM_DATA', CourtHearings::detectCourtHearing('AUDIÊNCIA CANCELADA')['rule']);
        $this->assertNull(CourtHearings::detectCourtHearing(self::PROJUDI_LINK.' nao designada')); // Não confirma nada novo.
        $this->assertSame('Audiência', CourtHearings::detectCourtHearing('Audiência designada para 18/12/2026.')['title']);
    }

    public function test_detecta_redesignacao_com_data_anterior_e_sala(): void
    {
        $d = CourtHearings::detectCourtHearing('Audiência de conciliação redesignada de 18/12/2026 às 14h30 para 22/12/2026 às 10h. Sala 3');
        $this->assertSame(['RESCHEDULED', '2026-12-22', '10:00', '2026-12-18', '14:30', '3'], [$d['event'], $d['date'], $d['time'], $d['previousDate'], $d['previousTime'], $d['courtRoom']]);
        $this->assertSame("Linha\nDois", CourtHearings::courtMovementText('<p><strong>Linha</strong></p><p>Dois</p>'));
        $this->assertSame('São Paulo – ç', CourtHearings::courtMovementText('S&atilde;o Paulo &#8211; &ccedil;'));
    }

    public function test_nao_trata_ordinal_como_parte_da_palavra_como_no_javascript(): void
    {
        // `º` é caractere de palavra no modo Unicode do PCRE; no JS sem a flag u, não é.
        $d = CourtHearings::detectCourtHearing('Audiência agendada para nº18/12/2026 às 14h30.');
        $this->assertNotNull($d);
        $this->assertSame('2026-12-18', $d['date']);
    }

    // ---------------- Feedback ----------------

    public function test_nao_sugere_pelo_carimbo_do_evento_referido_e_mantem_a_data_explicita(): void
    {
        $this->setupScenario();
        $link = $this->receive(self::PROJUDI_LINK);
        $this->assertSame([], $this->rowOf($link->id)['hearingSuggestions']);
        $designada = $this->receive(self::PROJUDI_DESIGNADA);
        $suggestion = $this->rowOf($designada->id)['hearingSuggestions'][0];
        $this->assertSame(['CREATE', '2027-06-03', '16:30', 'PRESENCIAL', 'SCHEDULED/AGENDADA_PARA', null], [$suggestion['action'], $suggestion['date'], $suggestion['time'], $suggestion['modality'], $suggestion['rule'], $suggestion['feedback']]);
    }

    public function test_grava_o_voto_e_o_negativo_oculta_a_sugestao_e_pode_ser_desfeito(): void
    {
        $this->setupScenario();
        $movement = $this->receive(self::PROJUDI_DESIGNADA);
        $row = $this->rowOf($movement->id);
        $path = "/alerts/{$row['id']}/hearing-suggestions/{$movement->id}/feedback";
        $this->assertSame(['ok' => true, 'vote' => 'UP'], $this->client()->post($path, ['vote' => 'UP'])->json());
        $confirmed = $this->rowOf($movement->id)['hearingSuggestions'][0];
        $this->assertSame('UP', $confirmed['feedback']);
        $this->assertGreaterThanOrEqual(0.9, $confirmed['confidence']);

        $this->client()->post($path, ['vote' => 'DOWN'])->assertStatus(200);
        $rows = $this->feedbackRows();
        $this->assertCount(1, $rows);
        $saved = $rows[0];
        $this->assertSame([$this->f['user']->id, $movement->id, $row['id'], 'DOWN', 'USER', 'SCHEDULED/AGENDADA_PARA', 'CREATE', 'CREATE|2027-06-03|16:30'], [$saved->userId, $saved->movementId, $saved->alertId, $saved->vote, $saved->source, $saved->rule, $saved->action, $saved->signature]);
        $this->assertSame(['2027-06-03', '16:30', 'PRESENCIAL'], [$saved->suggestion['date'], $saved->suggestion['time'], $saved->suggestion['modality']]);
        $this->assertStringContainsString('Agendada para: 03 de junho de 2027', $saved->movementText);
        $this->assertSame([], $this->rowOf($movement->id)['hearingSuggestions']);

        $this->client()->del($path)->assertStatus(200);
        $back = $this->rowOf($movement->id)['hearingSuggestions'][0];
        $this->assertSame([$movement->id, null], [$back['movementId'], $back['feedback']]);
        $this->assertCount(0, $this->feedbackRows());
    }

    public function test_valida_o_voto_e_o_andamento_do_aviso(): void
    {
        $this->setupScenario();
        $movement = $this->receive(self::PROJUDI_DESIGNADA);
        $row = $this->rowOf($movement->id);
        $this->client()->post("/alerts/{$row['id']}/hearing-suggestions/{$movement->id}/feedback", ['vote' => 'TALVEZ'])->assertStatus(422);
        $this->client()->post("/alerts/{$row['id']}/hearing-suggestions/desconhecido/feedback", ['vote' => 'UP'])->assertStatus(404);
        $link = $this->receive(self::PROJUDI_LINK);
        $linkRow = $this->rowOf($link->id);
        $r = $this->client()->post("/alerts/{$linkRow['id']}/hearing-suggestions/{$link->id}/feedback", ['vote' => 'UP']);
        $r->assertStatus(404);
        $this->assertSame('HEARING_SUGGESTION_NOT_FOUND', $r->json('error.code'));
    }

    public function test_sugestao_recusada_nao_reaparece_para_colegas_ate_alguem_confirmar(): void
    {
        $this->setupScenario();
        $colleague = $this->addMember($this->f['tenant']->id, 'COORDINATOR');
        $movement = $this->persistMovements($this->f['tenant']->id, $this->f['matter']->id, [self::PROJUDI_DESIGNADA], $this->sequence)[0];
        foreach ([$this->f['user']->id, $colleague['user']->id] as $userId) {
            $this->notify($userId, [$movement->id]);
        }
        $own = $this->rowOf($movement->id);
        $this->client()->post("/alerts/{$own['id']}/hearing-suggestions/{$movement->id}/feedback", ['vote' => 'DOWN']);
        $this->assertSame([], $this->rowOf($movement->id, $colleague['client'])['hearingSuggestions']);
        $third = $this->addMember($this->f['tenant']->id, 'COORDINATOR');
        foreach ([$colleague['user']->id, $third['user']->id] as $userId) {
            HearingSuggestionFeedback::admin()->create(['tenantId' => $this->f['tenant']->id, 'userId' => $userId, 'movementId' => $movement->id, 'vote' => 'UP', 'source' => 'USER', 'rule' => 'SCHEDULED/AGENDADA_PARA', 'action' => 'CREATE', 'signature' => 'CREATE|2027-06-03|16:30', 'movementText' => self::PROJUDI_DESIGNADA, 'suggestion' => new \stdClass]);
        }
        $colleagueRow = $this->rowOf($movement->id, $colleague['client'])['hearingSuggestions'];
        $this->assertSame('UP', $colleagueRow[0]['feedback']);
        $this->assertSame([], $this->rowOf($movement->id)['hearingSuggestions']);
    }

    public function test_suprime_regras_com_muitos_votos_negativos_e_reduz_a_confianca(): void
    {
        $this->setupScenario();
        $rule = 'SCHEDULED/EM';
        $text = "AGENDAR AUDIÊNCIA\nConciliação em 18/12/2026 às 10h.";
        $first = $this->receive($text);
        $base = $this->rowOf($first->id)['hearingSuggestions'][0];
        $this->assertSame($rule, $base['rule']);
        $vote = fn (string $v, int $i) => HearingSuggestionFeedback::admin()->create(['tenantId' => $this->f['tenant']->id, 'userId' => null, 'movementId' => null, 'vote' => $v, 'source' => 'USER', 'rule' => $rule, 'action' => 'CREATE', 'signature' => 'CREATE|2026-12-'.(10 + $i).'|10:00', 'movementText' => $text, 'suggestion' => new \stdClass]);
        $vote('DOWN', 0);
        $vote('DOWN', 1);
        $lowered = $this->rowOf($first->id)['hearingSuggestions'][0];
        $this->assertLessThan($base['confidence'], $lowered['confidence']);
        for ($i = 0; $i < HearingFeedback::RULE_SUPPRESS_MIN_DOWN; $i++) {
            $vote('DOWN', $i + 2);
        }
        $this->assertSame([], $this->rowOf($first->id)['hearingSuggestions']);
        // Outras regras não são afetadas.
        $other = $this->receive('Audiência de conciliação agendada para 19/12/2026 às 14h30.');
        $this->assertCount(1, $this->rowOf($other->id)['hearingSuggestions']);
    }

    public function test_criar_pela_badge_registra_feedback_e_trocar_a_data_registra_correcao(): void
    {
        $this->setupScenario();
        $exact = $this->receive('Audiência de conciliação agendada para 18/12/2026 às 14h30.');
        $this->createHearing('2026-12-18T17:30:00Z', $exact->id)->assertStatus(201);
        $corrected = $this->receive('Audiência de conciliação agendada para 20/12/2026 às 10h.');
        $created = $this->createHearing('2026-12-21T13:00:00Z', $corrected->id);
        $created->assertStatus(201);
        $rows = $this->feedbackRows();
        $this->assertCount(2, $rows);
        $byMovement = $rows->keyBy('movementId');
        $this->assertSame([$this->f['user']->id, 'UP', 'APPLIED', 'CREATE', '2026-12-18', '14:30'], [$byMovement[$exact->id]->userId, $byMovement[$exact->id]->vote, $byMovement[$exact->id]->source, $byMovement[$exact->id]->action, $byMovement[$exact->id]->appliedDate, $byMovement[$exact->id]->appliedTime]);
        $this->assertNotNull($byMovement[$exact->id]->activityId);
        $this->assertSame(['DOWN', 'APPLIED_CORRECTED', '2026-12-21', '10:00', $created->json('id')], [$byMovement[$corrected->id]->vote, $byMovement[$corrected->id]->source, $byMovement[$corrected->id]->appliedDate, $byMovement[$corrected->id]->appliedTime, $byMovement[$corrected->id]->activityId]);
    }

    public function test_cancelar_pela_badge_registra_feedback_positivo(): void
    {
        $this->setupScenario();
        $active = $this->hearing();
        $movement = $this->receive('AUDIÊNCIA CANCELADA');
        $this->client()->post("/activities/{$active->id}/cancel", ['sourceMovementId' => $movement->id])->assertStatus(200);
        $rows = $this->feedbackRows();
        $this->assertCount(1, $rows);
        $this->assertSame([$movement->id, 'UP', 'APPLIED', 'CANCEL', 'CANCELED/SEM_DATA', $active->id], [$rows[0]->movementId, $rows[0]->vote, $rows[0]->source, $rows[0]->action, $rows[0]->rule, $rows[0]->activityId]);
    }

    // ---------------- Avisos agrupados ----------------

    public function test_separa_a_audiencia_sem_alterar_leitura_ou_destaque_do_grupo_comum(): void
    {
        $this->setupScenario();
        $this->receive('Conclusos para despacho');
        $first = $this->alerts()['items'][0];
        $this->client()->post("/alerts/{$first['id']}/read");
        $this->client()->patch("/alerts/{$first['id']}/important", ['important' => true]);
        $received = $this->receive("AUDIÊNCIA AGENDADA\nConciliação. Data: 20/12/2026 às 14h30.\nModalidade: virtual\nLink: https://meet.example/audiencia");
        $list = $this->alerts();
        $this->assertSame(2, $list['total']);
        $top = $list['items'][0];
        $this->assertNull($top['readAt']);
        $this->assertTrue($top['important']);
        $this->assertSame($this->f['matter']->id, $top['movementMatterId']);
        $this->assertSame([$received->id], $top['movementIds']);
        $this->assertSame($this->f['matter']->id, $top['matter']['id']);
        $this->assertNotSame($first['id'], $top['id']);
        $this->assertSame($first['id'], $list['items'][1]['id']);
        $this->assertNotNull($list['items'][1]['readAt']);
        $this->assertTrue($list['items'][1]['important']);
        $this->assertSame([], $list['items'][1]['hearingSuggestions']);
        $s = $top['hearingSuggestions'][0];
        $this->assertSame([$received->id, 'CREATE', '2026-12-20', '14:30', 'VIRTUAL', 'https://meet.example/audiencia'], [$s['movementId'], $s['action'], $s['date'], $s['time'], $s['modality'], $s['meetingUrl']]);
        $this->assertSame(1, $this->client()->get('/alerts/counts')->json('byCategory.MOVEMENT'));
    }

    public function test_agrupa_tres_andamentos_por_processo_e_isola_so_a_audiencia(): void
    {
        $this->setupScenario();
        $other = Matter::admin()->create(['tenantId' => $this->f['tenant']->id, 'type' => 'LAWSUIT', 'title' => 'Segundo processo', 'responsibleId' => $this->f['user']->id, 'createdById' => $this->f['user']->id]);
        $fullText = "Audiência agendada para 20/12/2026 às 14h30.\n".trim(str_repeat('Texto integral do andamento, com todos os detalhes. ', 100))."\nFim do andamento.\nMovimentado por: Secretaria.";
        $batch = $this->receiveMany(['Juntada de petição.', $fullText, 'Conclusos para despacho.', 'Expedição de documento.']);
        $foreign = $this->receiveMany(['Juntada em outro processo.', 'Conclusos em outro processo.', 'Documento em outro processo.'], $this->f['user']->id, $other);
        $list = $this->alerts();
        $this->assertSame(3, $list['total']);
        $find = static function (array $items, callable $predicate) {
            foreach ($items as $item) {
                if ($predicate($item)) {
                    return $item;
                }
            }

            return null;
        };
        $hearing = $find($list['items'], static fn ($row) => in_array($batch[1]->id, $row['movementIds'], true));
        $this->assertSame('Novo andamento recebido', $hearing['title']);
        $this->assertSame([$batch[1]->id], $hearing['movementIds']);
        $this->assertSame($fullText, $hearing['body']);
        $this->assertTrue($hearing['important']);
        $this->assertSame($batch[1]->id, $hearing['hearingSuggestions'][0]['movementId']);
        $this->assertStringContainsString("movementId={$batch[1]->id}", $hearing['link']);
        $common = $find($list['items'], fn ($row) => $row['movementGroupKey'] === "matter:{$this->f['matter']->id}");
        $this->assertSame('3 novos andamentos recebidos', $common['title']);
        $this->assertEqualsCanonicalizing([$batch[0]->id, $batch[2]->id, $batch[3]->id], $common['movementIds']);
        $this->assertFalse($common['important']);
        $this->assertSame([], $common['hearingSuggestions']);
        $second = $find($list['items'], static fn ($row) => $row['movementMatterId'] === $other->id);
        $this->assertSame('3 novos andamentos recebidos', $second['title']);
        $this->assertEqualsCanonicalizing(array_map(static fn ($m) => $m->id, $foreign), $second['movementIds']);
        $this->assertSame(3, $this->client()->get('/alerts/counts')->json('byCategory.MOVEMENT'));
        // A repetição do mesmo lote não cria, reabre nem reenvia as notificações.
        $this->client()->post('/alerts/read-all');
        $this->assertSame(0, app(AlertsService::class)->notify($this->f['user']->id, ['tenantId' => $this->f['tenant']->id, 'category' => 'MOVEMENT', 'title' => 'Repetido', 'movement' => ['matterId' => $this->f['matter']->id, 'movementIds' => array_map(static fn ($m) => $m->id, $batch)]]));
        $this->assertSame(3, $this->alerts()['total']);
        $this->assertSame(0, $this->client()->get('/alerts/counts')->json('unread'));
    }

    public function test_recebimentos_comuns_posteriores_nao_absorvem_a_audiencia(): void
    {
        $this->setupScenario();
        $hearing = $this->receive('Audiência agendada para 20/12/2026 às 14h30.');
        $notice = $this->alerts()['items'][0];
        $this->client()->post("/alerts/{$notice['id']}/read");
        $this->receiveMany(['Conclusos para despacho.', 'Juntada de petição.']);
        $this->receive('Expedição de documento.');
        $list = $this->alerts();
        $this->assertSame(2, $list['total']);
        $this->assertSame('3 novos andamentos recebidos', $list['items'][0]['title']);
        $this->assertNotContains($hearing->id, $list['items'][0]['movementIds']);
        $this->assertSame([], $list['items'][0]['hearingSuggestions']);
        $this->assertSame($notice['id'], $list['items'][1]['id']);
        $this->assertNotNull($list['items'][1]['readAt']);
        $this->assertSame($hearing->id, $list['items'][1]['hearingSuggestions'][0]['movementId']);
        $this->client()->post("/alerts/{$notice['id']}/hearing-suggestions/{$hearing->id}/handled")->assertOk();
        $after = $this->alerts()['items'][1];
        $this->assertSame([$notice['id'], [$hearing->id], []], [$after['id'], $after['movementIds'], $after['hearingSuggestions']]);
    }

    public function test_grava_o_lote_misto_atomicamente_e_publica_somente_apos_o_commit(): void
    {
        $this->setupScenario();
        $fresh = $this->persistMovements($this->f['tenant']->id, $this->f['matter']->id, ['Juntada de documento.', 'Audiência agendada para 20/12/2026 às 14h30.'], $this->sequence);
        $input = ['tenantId' => $this->f['tenant']->id, 'category' => 'MOVEMENT', 'title' => 'Lote misto', 'movement' => ['matterId' => $this->f['matter']->id, 'movementIds' => array_map(static fn ($m) => $m->id, $fresh)]];
        $service = app(AlertsService::class);
        $afterCommit = [];
        try {
            Ctx::runAsTenant($this->f['tenant']->id, function () use ($service, $input, &$afterCommit) {
                Db::adminTx(function () use ($service, $input, &$afterCommit) {
                    $this->assertSame(2, $service->notifyInTransaction($this->f['user']->id, $input, 'admin', $afterCommit));
                    throw new \RuntimeException('Falha antes do commit');
                });
            });
            $this->fail('A transação deveria falhar');
        } catch (\RuntimeException $error) {
            $this->assertSame('Falha antes do commit', $error->getMessage());
        }
        $this->assertSame(0, $this->alerts()['total']);
        $afterCommit = [];
        Ctx::runAsTenant($this->f['tenant']->id, function () use ($service, $input, &$afterCommit) {
            Db::adminTx(function () use ($service, $input, &$afterCommit) {
                $this->assertSame(2, $service->notifyInTransaction($this->f['user']->id, $input, 'admin', $afterCommit));
            });
        });
        $this->assertCount(2, $afterCommit);
        $this->assertSame(2, $this->alerts()['total']);
    }

    public function test_separa_os_avisos_legados_preservando_leitura_importancia_e_tratadas(): void
    {
        $this->setupScenario();
        $fresh = $this->persistMovements($this->f['tenant']->id, $this->f['matter']->id, ['Juntada de documento.', 'Audiência agendada para 20/12/2026 às 14h30.', 'Conclusos para despacho.'], $this->sequence);
        $readAt = Carbon::parse('2026-11-03T12:00:00Z');
        $legacy = Alert::admin()->create(['tenantId' => $this->f['tenant']->id, 'userId' => $this->f['user']->id, 'category' => 'MOVEMENT', 'title' => '3 novos andamentos recebidos', 'important' => true, 'readAt' => $readAt, 'movementMatterId' => $this->f['matter']->id, 'movementIds' => array_map(static fn ($m) => $m->id, $fresh), 'handledMovementIds' => [$fresh[1]->id]]);
        app(AlertsService::class)->onModuleInit();
        $list = $this->alerts();
        $this->assertSame(2, $list['total']);
        $byId = array_column($list['items'], null, 'id');
        $this->assertSame('2 novos andamentos recebidos', $byId[$legacy->id]['title']);
        $this->assertEqualsCanonicalizing([$fresh[0]->id, $fresh[2]->id], $byId[$legacy->id]['movementIds']);
        $this->assertSame([], $byId[$legacy->id]['handledMovementIds']);
        foreach ($list['items'] as $row) {
            $this->assertSame('2026-11-03T12:00:00.000Z', $row['readAt']);
            $this->assertTrue($row['important']);
            $this->assertSame([], $row['hearingSuggestions']);
        }
        $isolated = array_values(array_filter($list['items'], static fn ($row) => in_array($fresh[1]->id, $row['movementIds'], true)))[0];
        $this->assertSame([$fresh[1]->id], $isolated['movementIds']);
        $this->assertSame('Audiência agendada para 20/12/2026 às 14h30.', $isolated['body']);
        $this->assertSame([$fresh[1]->id], $isolated['handledMovementIds']);
        app(AlertsService::class)->onModuleInit();
        $this->assertSame(2, $this->alerts()['total']);
    }

    public function test_so_sugere_cancelamento_quando_ha_audiencia_ativa_no_mesmo_processo(): void
    {
        $this->setupScenario();
        $this->hearing('DONE');
        $this->hearing('CANCELED');
        $other = Matter::admin()->create(['tenantId' => $this->f['tenant']->id, 'type' => 'LAWSUIT', 'title' => 'Outro processo', 'responsibleId' => $this->f['user']->id, 'createdById' => $this->f['user']->id]);
        $this->hearing('OPEN', ['matterId' => $other->id]);
        $this->receive("AUDIÊNCIA CANCELADA\nAudiência de conciliação de 18/12/2026 às 14h30 retirada de pauta.");
        $this->assertSame([], $this->alerts()['items'][0]['hearingSuggestions']);
        $active = $this->hearing();
        $suggestions = $this->alerts()['items'][0]['hearingSuggestions'];
        $this->assertSame(['CANCEL', $active->id, true], [$suggestions[0]['action'], $suggestions[0]['activities'][0]['id'], $suggestions[0]['activities'][0]['canApply']]);
        Activity::admin()->where('id', $active->id)->update(['deletedAt' => Carbon::now()]);
        $this->assertSame([], $this->alerts()['items'][0]['hearingSuggestions']);
    }

    public function test_redesignacao_sem_audiencia_ativa_sugere_criar_e_com_ativa_sugere_redesignar(): void
    {
        $this->setupScenario();
        $this->receive("AUDIÊNCIA REDESIGNADA\nDe 18/12/2026 às 14h30 para 22/12/2026 às 10:15.");
        $s = $this->alerts()['items'][0]['hearingSuggestions'][0];
        $this->assertSame(['CREATE', '2026-12-22', '10:15'], [$s['action'], $s['date'], $s['time']]);
        $active = $this->hearing();
        $s = $this->alerts()['items'][0]['hearingSuggestions'][0];
        $this->assertSame(['RESCHEDULE', $active->id], [$s['action'], $s['activities'][0]['id']]);
    }

    public function test_substitui_a_sugestao_de_agendamento_pela_alteracao_mais_recente(): void
    {
        $this->setupScenario();
        $this->receive('Audiência de conciliação agendada para 18/12/2026 às 14h30.');
        $recent = $this->receive('Audiência de conciliação redesignada de 18/12/2026 às 14h30 para 22/12/2026 às 10h.');
        $all = $this->suggestions();
        $this->assertCount(1, $all);
        $this->assertSame([$recent->id, '2026-12-22'], [$all[0]['movementId'], $all[0]['date']]);
        $firstPage = $this->client()->get('/alerts?category=MOVEMENT&limit=1');
        $this->assertSame([], $this->client()->get('/alerts?category=MOVEMENT&limit=1&cursor='.$firstPage->json('nextCursor'))->json('items.0.hearingSuggestions'));
    }

    public function test_nao_repete_criacao_para_audiencia_que_ja_existe_no_horario(): void
    {
        $this->setupScenario();
        $this->hearing();
        $this->receive('Audiência agendada para 18/12/2026 às 14h30.');
        $this->assertSame([], $this->alerts()['items'][0]['hearingSuggestions']);
    }

    public function test_nao_oferece_agendamento_sem_data_quando_ha_audiencia_compativel(): void
    {
        $this->setupScenario();
        $this->hearing();
        $this->receive("AGENDAMENTO DE AUDIÊNCIA\nAudiência de conciliação designada.");
        $this->assertSame([], $this->alerts()['items'][0]['hearingSuggestions']);
        $this->receive('Audiência de instrução agendada para 22/12/2026 às 10h.');
        $this->assertSame('CREATE', $this->alerts()['items'][0]['hearingSuggestions'][0]['action']);
    }

    public function test_cancelamento_confere_o_horario_e_o_tipo(): void
    {
        $this->setupScenario();
        $correct = $this->hearing();
        $otherTime = $this->hearing('OPEN', ['startAt' => Carbon::parse('2026-12-18T13:00:00Z')]);
        $otherKind = $this->hearing('OPEN', ['title' => 'Instrução e julgamento']);
        $this->hearing('OPEN', ['startAt' => null]);
        $movement = $this->receive("CANCELAMENTO DE AUDIÊNCIA\nAudiência de conciliação de 18/12/2026 às 14h30 cancelada.");
        $s = $this->alerts()['items'][0]['hearingSuggestions'][0];
        $this->assertSame(['CANCEL', $correct->id], [$s['action'], $s['activities'][0]['id']]);
        $this->assertCount(1, $s['activities']);
        foreach ([$otherTime, $otherKind] as $candidate) {
            $this->client()->post("/activities/{$candidate->id}/cancel", ['sourceMovementId' => $movement->id])->assertStatus(409);
            $this->assertSame('OPEN', Activity::admin()->findOrFail($candidate->id)->status);
        }
        $this->client()->post("/activities/{$correct->id}/cancel", ['sourceMovementId' => $movement->id])->assertStatus(200);
        $this->assertSame([], $this->alerts()['items'][0]['hearingSuggestions']);
    }

    public function test_nao_sugere_cancelar_audiencia_em_outro_horario_ou_sem_agendamento(): void
    {
        $this->setupScenario();
        $this->hearing();
        $this->hearing('OPEN', ['startAt' => null]);
        $this->receive('Audiência de conciliação de 18/12/2026 às 10h cancelada.');
        $this->assertSame([], $this->alerts()['items'][0]['hearingSuggestions']);
    }

    public function test_redesignacao_localiza_so_o_horario_anterior_e_desaparece_quando_cadastrada(): void
    {
        $this->setupScenario();
        $correct = $this->hearing();
        $other = $this->hearing('OPEN', ['startAt' => Carbon::parse('2026-12-18T13:00:00Z')]);
        $this->hearing('OPEN', ['startAt' => Carbon::parse('2026-12-19T17:30:00Z')]);
        $this->hearing('OPEN', ['title' => 'Instrução e julgamento']);
        $movement = $this->receive("REDESIGNAÇÃO DE AUDIÊNCIA\nAudiência de conciliação redesignada de 18/12/2026 às 14h30 para 22/12/2026 às 10h.");
        $s = $this->alerts()['items'][0]['hearingSuggestions'][0];
        $this->assertSame(['RESCHEDULE', '14:30', $correct->id], [$s['action'], $s['previousTime'], $s['activities'][0]['id']]);
        $this->client()->put("/activities/{$other->id}", ['startAt' => '2026-12-22T13:00:00Z', 'sourceMovementId' => $movement->id])->assertStatus(409);
        $this->client()->put("/activities/{$correct->id}", ['startAt' => '2026-12-22T13:00:00Z', 'sourceMovementId' => $movement->id])->assertStatus(200);
        $this->assertSame([], $this->alerts()['items'][0]['hearingSuggestions']);
    }

    public function test_redesignacao_ja_feita_manualmente_nao_oferece_outra_alteracao(): void
    {
        $this->setupScenario();
        $this->hearing('OPEN', ['startAt' => Carbon::parse('2026-12-22T13:00:00Z')]);
        $this->receive('Audiência de conciliação redesignada de 18/12/2026 às 14h30 para 22/12/2026 às 10h.');
        $this->assertSame([], $this->alerts()['items'][0]['hearingSuggestions']);
    }

    public function test_nao_redesigna_audiencia_de_outra_data(): void
    {
        $this->setupScenario();
        $this->hearing('OPEN', ['startAt' => Carbon::parse('2026-12-19T17:30:00Z')]);
        $this->receive('Audiência de conciliação redesignada de 18/12/2026 às 14h30 para 22/12/2026 às 10h.');
        $s = $this->alerts()['items'][0]['hearingSuggestions'][0];
        $this->assertSame(['CREATE', []], [$s['action'], $s['activities']]);
    }

    public function test_distingue_mudanca_de_horario_no_mesmo_dia(): void
    {
        $this->setupScenario();
        $correct = $this->hearing();
        $this->hearing('OPEN', ['startAt' => Carbon::parse('2026-12-18T13:00:00Z')]);
        $this->receive('Audiência de conciliação redesignada de 18/12/2026 às 14h30 para 18/12/2026 às 16h.');
        $s = $this->alerts()['items'][0]['hearingSuggestions'][0];
        $this->assertSame(['RESCHEDULE', $correct->id], [$s['action'], $s['activities'][0]['id']]);
    }

    public function test_agendamento_depois_da_leitura_impede_criacao_duplicada(): void
    {
        $this->setupScenario();
        $movement = $this->receive('Audiência de conciliação agendada para 18/12/2026 às 14h30.');
        $this->assertCount(1, $this->alerts()['items'][0]['hearingSuggestions']);
        $this->hearing();
        $response = $this->createHearing('2026-12-18T17:30:00Z', $movement->id);
        $response->assertStatus(409);
        $this->assertSame('HEARING_ALREADY_SCHEDULED', $response->json('error.code'));
        $this->assertSame([], $this->alerts()['items'][0]['hearingSuggestions']);
    }

    public function test_confere_o_horario_completado_pelo_aviso_repetido(): void
    {
        $this->setupScenario();
        $this->hearing('OPEN', ['startAt' => Carbon::parse('2026-12-18T13:00:00Z')]);
        $this->receive('Audiência de conciliação agendada para 18/12/2026 às 14h30.');
        $latest = $this->receive('Audiência de conciliação agendada para 18/12/2026.');
        $s = $this->alerts()['items'][0]['hearingSuggestions'][0];
        $this->assertSame([$latest->id, '14:30', 'CREATE'], [$s['movementId'], $s['time'], $s['action']]);
        $this->createHearing('2026-12-18T17:30:00Z', $latest->id)->assertStatus(201);
    }

    public function test_dois_andamentos_sobre_a_mesma_audiencia_geram_uma_sugestao(): void
    {
        $this->setupScenario();
        $this->receive('Audiência de conciliação designada para 18/12/2026 às 14h30.');
        $intimation = $this->receive('Intimação das partes: audiência de instrução e julgamento agendada para 18/12/2026 às 14:30. Sala 3');
        $latest = $this->receive('Audiência designada para 18/12/2026.');
        $all = $this->suggestions();
        $this->assertCount(1, $all);
        // O andamento mais recente prevalece e herda o horário e a sala dos anteriores.
        $this->assertSame([$latest->id, 'CREATE', '2026-12-18', '14:30', '3'], [$all[0]['movementId'], $all[0]['action'], $all[0]['date'], $all[0]['time'], $all[0]['courtRoom']]);
        $this->assertNotSame($intimation->id, $latest->id);
        $this->assertStringContainsString('Audiência designada', $all[0]['excerpt']);
    }

    public function test_nao_sugere_criar_sem_horario_quando_ha_audiencia_ativa_no_dia(): void
    {
        $this->setupScenario();
        $this->hearing();
        $this->receive('Audiência de conciliação agendada para 18/12/2026.');
        $this->assertSame([], $this->alerts()['items'][0]['hearingSuggestions']);
    }

    public function test_mantem_sugestoes_de_audiencias_distintas(): void
    {
        $this->setupScenario();
        $this->receive('Audiência de conciliação agendada para 18/12/2026 às 14h30.');
        $this->receive('Audiência de conciliação agendada para 22/12/2026 às 10h.');
        $list = $this->alerts();
        $this->assertSame(2, $list['total']);
        foreach ($list['items'] as $row) {
            $this->assertCount(1, $row['movementIds']);
            $this->assertCount(1, $row['hearingSuggestions']);
        }
    }

    public function test_vincula_o_cancelamento_e_nao_o_sugere_para_outra_audiencia(): void
    {
        $this->setupScenario();
        $active = $this->hearing();
        $this->hearing('OPEN', ['startAt' => Carbon::parse('2026-12-22T17:30:00Z')]);
        $movement = $this->receive('AUDIÊNCIA CANCELADA');
        $this->client()->post("/activities/{$active->id}/cancel", ['sourceMovementId' => $movement->id])->assertStatus(200);
        $row = Activity::admin()->findOrFail($active->id);
        $this->assertSame(['CANCELED', $movement->id], [$row->status, $row->sourceMovementId]);
        $this->assertSame([], $this->alerts()['items'][0]['hearingSuggestions']);
    }

    public function test_rejeita_cancelamento_de_outro_processo_e_audiencia_inativa(): void
    {
        $this->setupScenario();
        $movement = $this->receive('AUDIÊNCIA CANCELADA');
        $other = Matter::admin()->create(['tenantId' => $this->f['tenant']->id, 'type' => 'LAWSUIT', 'title' => 'Outro processo', 'responsibleId' => $this->f['user']->id, 'createdById' => $this->f['user']->id]);
        $foreign = $this->hearing('OPEN', ['matterId' => $other->id]);
        $this->client()->post("/activities/{$foreign->id}/cancel", ['sourceMovementId' => $movement->id])->assertStatus(422);
        $done = $this->hearing('DONE');
        $this->client()->post("/activities/{$done->id}/cancel", ['sourceMovementId' => $movement->id])->assertStatus(409);
        $this->assertSame('DONE', Activity::admin()->findOrFail($done->id)->status);
    }

    public function test_oferece_candidatas_e_nao_reapresenta_sugestao_tratada(): void
    {
        $this->setupScenario();
        $this->hearing();
        $this->hearing('OPEN', ['startAt' => Carbon::parse('2026-12-19T17:30:00Z')]);
        $movement = $this->receive('Audiência cancelada.');
        $row = $this->alerts()['items'][0];
        $this->assertCount(2, $row['hearingSuggestions'][0]['activities']);
        $this->client()->post("/alerts/{$row['id']}/hearing-suggestions/{$movement->id}/handled")->assertStatus(200);
        $this->assertSame([], $this->alerts()['items'][0]['hearingSuggestions']);
        $this->client()->post("/alerts/{$row['id']}/hearing-suggestions/desconhecido/handled")->assertStatus(404);
    }

    public function test_revalida_visibilidade_e_permissoes_ao_listar_sugestoes(): void
    {
        $this->setupScenario();
        ['client' => $collaborator, 'user' => $collaboratorUser] = $this->addMember($this->f['tenant']->id, 'COLLABORATOR');
        $this->receive('Audiência agendada para 20/12/2026 às 14h30.', $collaboratorUser->id);
        $row = $collaborator->get('/alerts?category=MOVEMENT')->json('items.0');
        $this->assertFalse($row['hearingSuggestions'][0]['canApply']);
        Matter::admin()->where('id', $this->f['matter']->id)->update(['visibility' => 'PRIVATE']);
        $this->assertSame([], $collaborator->get('/alerts?category=MOVEMENT')->json('items'));
        $this->assertSame(0, $collaborator->get('/alerts/counts')->json('unread'));
        $collaborator->post("/alerts/{$row['id']}/read")->assertStatus(404);
        $this->assertCount(0, $this->client()->get('/alerts?category=MOVEMENT')->json('items'));
    }

    // ---------------- Lista de andamentos do processo ----------------

    private const FUTURE = "AUDIÊNCIA DE CONCILIAÇÃO DESIGNADA\n(Agendada para: 18 de dezembro de 2030 às 14:30, em 4ª Vara Cível, Modalidade: Presencial)";

    private const PAST = "AUDIÊNCIA DE CONCILIAÇÃO DESIGNADA\n(Agendada para: 18 de dezembro de 2020 às 14:30, em 4ª Vara Cível, Modalidade: Presencial)";

    public function test_lista_mostra_a_mesma_sugestao_do_aviso(): void
    {
        $this->setupScenario();
        $movement = $this->receive(self::FUTURE);
        ['client' => $collaborator] = $this->addMember($this->f['tenant']->id, 'COLLABORATOR');
        $fromNotice = $this->alerts()['items'][0]['hearingSuggestions'][0];
        $this->assertEquals([$fromNotice], $this->listed());
        $forCollaborator = $this->listed($collaborator)[0];
        $this->assertSame([$movement->id, 'CREATE', '2030-12-18', '14:30'], [$forCollaborator['movementId'], $forCollaborator['action'], $forCollaborator['date'], $forCollaborator['time']]);
    }

    public function test_lista_nao_transforma_historico_em_sugestoes(): void
    {
        $this->setupScenario();
        $unseen = $this->movementOnly(self::PAST);
        $this->assertSame([], $this->listed());
        $this->notify($this->f['user']->id, [$unseen->id]);
        $this->assertSame([$unseen->id], array_column($this->listed(), 'movementId'));
    }

    public function test_lista_oferece_cancelar_audiencia_ativa_sem_aviso(): void
    {
        $this->setupScenario();
        $active = $this->hearing('OPEN', ['startAt' => Carbon::parse('2020-12-18T17:30:00Z')]);
        $movement = $this->movementOnly('Audiência de conciliação cancelada. Data: 18/12/2020 às 14h30.');
        $items = $this->listed();
        $this->assertSame([$movement->id, 'CANCEL', $active->id], [$items[0]['movementId'], $items[0]['action'], $items[0]['activities'][0]['id']]);
        $this->client()->post("/activities/{$active->id}/cancel", ['sourceMovementId' => $movement->id])->assertStatus(200);
        $this->assertSame([], $this->listed());
    }

    public function test_lista_nao_oferece_candidata_que_o_usuario_nao_ve(): void
    {
        $this->setupScenario();
        // Audiência do processo visível, mas ligada a atendimento de um processo privado: some de /activities.
        $hidden = Matter::admin()->create(['tenantId' => $this->f['tenant']->id, 'type' => 'CASE', 'title' => 'Privado', 'visibility' => 'PRIVATE', 'responsibleId' => $this->f['user']->id, 'createdById' => $this->f['user']->id]);
        $consultation = Consultation::admin()->create(['tenantId' => $this->f['tenant']->id, 'subject' => 'Atendimento restrito', 'matterId' => $hidden->id, 'responsibleId' => $this->f['user']->id, 'createdById' => $this->f['user']->id]);
        $active = $this->hearing('OPEN', ['startAt' => Carbon::parse('2020-12-18T17:30:00Z')]);
        Activity::admin()->where('id', $active->id)->update(['consultationId' => $consultation->id]);
        $movement = $this->movementOnly('Audiência de conciliação cancelada. Data: 18/12/2020 às 14h30.');
        $items = $this->listed();
        $this->assertSame([$movement->id, 'CANCEL', $active->id], [$items[0]['movementId'], $items[0]['action'], $items[0]['activities'][0]['id']]);
        ['client' => $other] = $this->addMember($this->f['tenant']->id, 'AUTONOMOUS_LAWYER');
        $other->get("/activities/{$active->id}")->assertStatus(404);
        $this->assertStringNotContainsString($active->id, json_encode($this->listed($other)));
    }

    public function test_lista_voto_negativo_oculta_na_lista_e_no_aviso_e_desfazer_devolve(): void
    {
        $this->setupScenario();
        $movement = $this->receive(self::FUTURE);
        $path = "/matters/{$this->f['matter']->id}/hearing-suggestions/{$movement->id}/feedback";
        $this->assertSame(['ok' => true, 'vote' => 'UP'], $this->client()->post($path, ['vote' => 'UP'])->json());
        $this->assertSame('UP', $this->listed()[0]['feedback']);
        $this->client()->post($path, ['vote' => 'DOWN'])->assertStatus(200);
        $rows = $this->feedbackRows();
        $this->assertCount(1, $rows);
        $this->assertSame([$this->f['user']->id, $movement->id, null, 'DOWN', 'USER', 'CREATE'], [$rows[0]->userId, $rows[0]->movementId, $rows[0]->alertId, $rows[0]->vote, $rows[0]->source, $rows[0]->action]);
        $this->assertSame([], $this->listed());
        $this->assertSame([], $this->alerts()['items'][0]['hearingSuggestions']);
        $this->client()->del($path)->assertStatus(200);
        $this->assertCount(1, $this->listed());
        $this->assertCount(1, $this->alerts()['items'][0]['hearingSuggestions']);
    }

    public function test_lista_voto_negativo_dado_no_aviso_tambem_oculta(): void
    {
        $this->setupScenario();
        $movement = $this->receive(self::FUTURE);
        $notice = $this->alerts()['items'][0];
        $this->client()->post("/alerts/{$notice['id']}/hearing-suggestions/{$movement->id}/feedback", ['vote' => 'DOWN'])->assertStatus(200);
        $this->assertSame([], $this->listed());
    }

    public function test_lista_criar_a_audiencia_pelo_andamento_oculta_a_sugestao(): void
    {
        $this->setupScenario();
        $movement = $this->receive(self::FUTURE);
        $this->createHearing('2030-12-19T17:30:00Z', $movement->id)->assertStatus(201);
        $this->assertSame([], $this->listed());
        $this->assertSame([], $this->alerts()['items'][0]['hearingSuggestions']);
    }

    public function test_lista_redesignar_pela_sugestao_vincula_o_andamento(): void
    {
        $this->setupScenario();
        $active = $this->hearing('OPEN', ['startAt' => Carbon::parse('2030-12-18T17:30:00Z')]);
        $movement = $this->movementOnly("REDESIGNAÇÃO DE AUDIÊNCIA\nAudiência de conciliação redesignada de 18/12/2030 às 14h30 para 22/12/2030 às 10h.");
        $this->assertSame('RESCHEDULE', $this->listed()[0]['action']);
        $this->client()->put("/activities/{$active->id}", ['startAt' => '2030-12-23T13:00:00Z', 'sourceMovementId' => $movement->id])->assertStatus(200);
        $this->assertSame($movement->id, Activity::admin()->findOrFail($active->id)->sourceMovementId);
        $this->assertSame([], $this->listed());
    }

    public function test_lista_sugestao_tratada_pelo_aviso_sai_da_lista(): void
    {
        $this->setupScenario();
        $movement = $this->receive(self::FUTURE);
        $notice = $this->alerts()['items'][0];
        $this->client()->post("/alerts/{$notice['id']}/hearing-suggestions/{$movement->id}/handled")->assertStatus(200);
        $this->assertSame([], $this->listed());
    }

    public function test_lista_liga_o_andamento_so_a_audiencia_criada_a_partir_dele(): void
    {
        $this->setupScenario();
        $movement = $this->receive(self::FUTURE);
        $unrelated = $this->receive('Conclusos para despacho');
        $this->hearing('OPEN', ['startAt' => Carbon::parse('2031-01-10T17:30:00Z')]);
        $created = $this->createHearing('2030-12-18T17:30:00Z', $movement->id);
        $created->assertStatus(201);
        $of = function (string $id): array {
            foreach ($this->client()->get("/matters/{$this->f['matter']->id}/movements?source=ALL&limit=10")->json('items') as $item) {
                if ($item['id'] === $id) {
                    return $item['linkedActivities'];
                }
            }
            $this->fail('Andamento não encontrado na lista.');
        };
        $this->assertSame([['id' => $created->json('id'), 'title' => 'Conciliação', 'status' => 'OPEN', 'startAt' => '2030-12-18T17:30:00.000Z', 'sourceMovementId' => $movement->id]], $of($movement->id));
        $this->assertSame([], $of($unrelated->id));
        $overview = $this->client()->get("/matters/{$this->f['matter']->id}/overview")->json('movements.items');
        $row = array_values(array_filter($overview, static fn (array $item) => $item['id'] === $movement->id))[0];
        $this->assertSame([$created->json('id'), 'Conciliação'], [$row['linkedActivities'][0]['id'], $row['linkedActivities'][0]['title']]);

        Activity::admin()->where('id', $created->json('id'))->update(['deletedAt' => Carbon::now()]);
        $this->assertSame([], $of($movement->id));
    }

    public function test_lista_segue_a_visibilidade_do_processo_e_recusa_andamento_de_outro(): void
    {
        $this->setupScenario();
        $movement = $this->movementOnly(self::FUTURE);
        ['client' => $collaborator] = $this->addMember($this->f['tenant']->id, 'COLLABORATOR');
        $other = Matter::admin()->create(['tenantId' => $this->f['tenant']->id, 'type' => 'LAWSUIT', 'title' => 'Outro processo', 'responsibleId' => $this->f['user']->id, 'createdById' => $this->f['user']->id]);
        $foreign = "/matters/{$other->id}/hearing-suggestions/{$movement->id}/feedback";
        $this->client()->post($foreign, ['vote' => 'DOWN'])->assertStatus(404);
        $this->client()->del($foreign)->assertStatus(404);
        Matter::admin()->where('id', $this->f['matter']->id)->update(['visibility' => 'PRIVATE']);
        $path = "/matters/{$this->f['matter']->id}/hearing-suggestions";
        $collaborator->get($path)->assertStatus(404);
        $collaborator->post("$path/{$movement->id}/feedback", ['vote' => 'DOWN'])->assertStatus(404);
        $collaborator->del("$path/{$movement->id}/feedback")->assertStatus(404);
    }
}
