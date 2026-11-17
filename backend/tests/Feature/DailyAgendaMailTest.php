<?php

namespace Tests\Feature;

use App\Core\Jobs\JobsService;
use App\Models\Activity;
use App\Models\ActivityParticipant;
use App\Models\Checklist;
use App\Models\OutboundMessage;
use App\Models\UserPreference;
use Illuminate\Support\Carbon;
use Tests\TestCase;

/**
 * Os dois e-mails diários da agenda: Compromissos do dia (7h), com cada compromisso completo como na página da
 * atividade, e Relatório do dia (19h), com as atividades do dia em cumpridas, não cumpridas e pendentes.
 */
class DailyAgendaMailTest extends TestCase
{
    use ActivitiesHelpers;

    /** Terça-feira, dia útil; meia-noite de Brasília às 03h UTC. */
    private const DAY = '2026-11-10';

    private const MORNING = '2026-11-10T10:00:00.000Z';

    private const EVENING = '2026-11-10T22:00:00.000Z';

    private static function at(string $day): Carbon
    {
        return Carbon::parse($day.'T00:00:00Z');
    }

    private function mail(string $to, string $template): OutboundMessage
    {
        return OutboundMessage::admin()->where('to', $to)->where('template', $template)->sole();
    }

    /** @param array<string, mixed> $data */
    private function activity(string $tenantId, array $data): Activity
    {
        return Activity::admin()->create($data + ['tenantId' => $tenantId, 'status' => 'OPEN', 'dueDate' => self::at(self::DAY)]);
    }

    public function test_crons_saem_as_7h_e_as_19h(): void
    {
        $crons = array_column(app(JobsService::class)->listCrons(), 'pattern', 'name');
        $this->assertSame('0 7 * * *', $crons['alerts.dailyDigest']);
        $this->assertSame('0 19 * * *', $crons['alerts.dailyReport']);
    }

    public function test_compromissos_do_dia_trazem_a_atividade_completa_como_na_pagina_da_atividade(): void
    {
        ['user' => $owner, 'tenant' => $tenant] = $this->createTenantWithOwner(['name' => 'Silva & Associados']);
        ['user' => $lawyer] = $this->addMember($tenant->id, 'AUTONOMOUS_LAWYER');
        $public = $this->newMatter($tenant->id, $owner->id, ['title' => 'Maria Souza x Banco Exemplo']);
        $private = $this->newMatter($tenant->id, $owner->id, ['title' => 'Ação sigilosa', 'visibility' => 'PRIVATE']);
        $hearing = $this->activity($tenant->id, ['type' => 'HEARING', 'title' => 'Audiência de instrução', 'responsibleId' => $owner->id, 'createdById' => $owner->id, 'matterId' => $public->id, 'dueDate' => self::at('2026-11-20'), 'startAt' => Carbon::parse('2026-11-20T17:00:00Z')]);
        $secret = $this->activity($tenant->id, ['type' => 'DEADLINE', 'title' => 'Prazo do processo sigiloso', 'responsibleId' => $owner->id, 'createdById' => $owner->id, 'matterId' => $private->id, 'dueDate' => self::at('2026-11-25')]);
        $task = $this->activity($tenant->id, [
            'type' => 'TASK', 'title' => 'Separar documentos para a audiência', 'responsibleId' => $lawyer->id, 'createdById' => $owner->id, 'matterId' => $public->id,
            'parentActivityId' => $hearing->id, 'priority' => 3, 'alertAmount' => 1, 'alertUnit' => 'DAYS', 'description' => "Levar RG e CPF.\nConferir as procurações.",
        ]);
        ActivityParticipant::admin()->create(['tenantId' => $tenant->id, 'activityId' => $task->id, 'userId' => $owner->id]);
        Checklist::admin()->create(['tenantId' => $tenant->id, 'activityId' => $task->id, 'title' => 'Documentos do cliente', 'items' => [
            ['id' => 'i1', 'text' => 'RG', 'done' => true], ['id' => 'i2', 'text' => 'CPF', 'done' => false],
        ]]);
        $this->activity($tenant->id, ['type' => 'TASK', 'title' => 'Revisar minuta', 'responsibleId' => $lawyer->id, 'createdById' => $lawyer->id, 'parentActivityId' => $secret->id]);
        $this->activity($tenant->id, ['type' => 'EVENT', 'title' => 'Reunião com o cliente', 'responsibleId' => $lawyer->id, 'createdById' => $lawyer->id, 'startAt' => Carbon::parse('2026-11-10T17:00:00Z'), 'endAt' => Carbon::parse('2026-11-10T18:30:00Z'), 'modality' => 'VIRTUAL', 'meetingUrl' => 'https://meet.exemplo/abc']);
        $this->activity($tenant->id, ['type' => 'TASK', 'title' => 'Tarefa já concluída', 'responsibleId' => $lawyer->id, 'createdById' => $lawyer->id, 'status' => 'DONE', 'completedAt' => Carbon::parse('2026-11-10T09:00:00Z')]);

        $this->assertSame(['sent' => 2, 'failed' => 0], app(JobsService::class)->runNow('alerts.dailyDigest', ['tenantId' => $tenant->id, 'now' => self::MORNING]));

        $mail = $this->mail($lawyer->email, 'alerts.dailyDigest');
        $html = (string) $mail->payload['html'];
        $text = (string) $mail->payload['text'];
        $this->assertSame('Sua agenda de 10/11/2026 — Orvya', $mail->subject);
        $this->assertSame(['userId' => $lawyer->id], $mail->payload['authorization']);
        $this->assertStringContainsString('Você tem <strong>3 compromissos</strong> em <strong>10/11/2026</strong> no escritório <strong>Silva &amp; Associados</strong>', $html);
        // A tarefa com tudo o que a página da atividade mostra.
        $this->assertStringContainsString('Separar documentos para a audiência', $text);
        $this->assertStringContainsString('Responsável: '.$lawyer->name, $text);
        $this->assertStringContainsString('Envolvidos: '.$owner->name, $text);
        $this->assertStringContainsString('Prioridade: Alta', $text);
        $this->assertStringContainsString('Processo: Maria Souza x Banco Exemplo', $text);
        $this->assertStringContainsString('Atividade principal: Audiência: Audiência de instrução', $text);
        $this->assertStringContainsString('Alerta: 1 dia(s) antes', $text);
        $this->assertStringContainsString('Criado por: '.$owner->name, $text);
        $this->assertStringContainsString("Observações\n\nLevar RG e CPF.\nConferir as procurações.", $text);
        $this->assertStringContainsString("Checklist: Documentos do cliente (1 de 2)\n\n✓ RG\n\n○ CPF", $text);
        $this->assertStringContainsString('text-decoration:line-through">RG</span>', $html);
        // A atividade principal de processo restrito não aparece no vínculo.
        $this->assertStringContainsString('Revisar minuta', $text);
        $this->assertStringNotContainsString('Prazo do processo sigiloso', $html);
        $this->assertStringNotContainsString('Ação sigilosa', $html);
        // Evento com horário, modalidade e sala virtual; a tarefa já concluída fica para o relatório.
        $this->assertStringContainsString('Evento · 14:00 – 15:30 (horário de Brasília)', $text);
        $this->assertStringContainsString('Local: Virtual', $text);
        $this->assertStringContainsString('href="https://meet.exemplo/abc"', $html);
        $this->assertStringNotContainsString('Tarefa já concluída', $html);
        // Ordem da Agenda: sem horário antes dos compromissos com hora.
        $this->assertLessThan(strpos($text, 'Reunião com o cliente'), strpos($text, 'Separar documentos'));
    }

    public function test_horarios_seguem_o_fuso_do_perfil_como_na_agenda(): void
    {
        ['tenant' => $tenant] = $this->createTenantWithOwner();
        ['user' => $manaus] = $this->addMember($tenant->id, 'AUTONOMOUS_LAWYER');
        ['user' => $recife] = $this->addMember($tenant->id, 'AUTONOMOUS_LAWYER');
        $this->userPreferences($manaus->id);
        $this->userPreferences($recife->id);
        UserPreference::admin()->where('userId', $manaus->id)->update(['timezone' => 'America/Manaus']);
        UserPreference::admin()->where('userId', $recife->id)->update(['timezone' => 'America/Recife']);
        foreach ([$manaus, $recife] as $user) {
            $this->activity($tenant->id, ['type' => 'HEARING', 'title' => 'Audiência', 'responsibleId' => $user->id, 'createdById' => $user->id, 'startAt' => Carbon::parse('2026-11-10T17:00:00Z'), 'endAt' => Carbon::parse('2026-11-10T18:00:00Z')]);
        }

        app(JobsService::class)->runNow('alerts.dailyDigest', ['tenantId' => $tenant->id, 'now' => self::MORNING]);

        $this->assertStringContainsString('Audiência · 13:00 – 14:00 (horário de Manaus)', (string) $this->mail($manaus->email, 'alerts.dailyDigest')->payload['text']);
        // Mesmo relógio de Brasília: o rótulo de sempre.
        $this->assertStringContainsString('Audiência · 14:00 – 15:00 (horário de Brasília)', (string) $this->mail($recife->email, 'alerts.dailyDigest')->payload['text']);
    }

    public function test_relatorio_do_dia_divide_em_cumpridas_nao_cumpridas_e_pendentes(): void
    {
        ['user' => $owner, 'tenant' => $tenant] = $this->createTenantWithOwner(['name' => 'Silva & Associados']);
        ['user' => $lawyer] = $this->addMember($tenant->id, 'AUTONOMOUS_LAWYER');
        $public = $this->newMatter($tenant->id, $owner->id, ['title' => 'Maria Souza x Banco Exemplo']);
        $private = $this->newMatter($tenant->id, $owner->id, ['title' => 'Ação sigilosa', 'visibility' => 'PRIVATE']);
        $mine = ['responsibleId' => $lawyer->id, 'createdById' => $owner->id];
        $this->activity($tenant->id, $mine + ['type' => 'HEARING', 'title' => 'Audiência de conciliação', 'matterId' => $public->id, 'startAt' => Carbon::parse('2026-11-10T13:00:00Z'), 'location' => 'Fórum Central', 'modality' => 'PRESENCIAL',
            'status' => 'DONE', 'completedAt' => Carbon::parse('2026-11-10T14:20:00Z'), 'completedById' => $owner->id, 'completionResult' => 'Acordo homologado em audiência.', 'description' => 'Levar o termo de acordo.']);
        $this->activity($tenant->id, $mine + ['type' => 'TASK', 'title' => 'Atualizar planilha de cálculos', 'dueDate' => self::at('2026-11-05'), 'status' => 'DONE', 'completedAt' => Carbon::parse('2026-11-10T18:05:00Z'), 'completedById' => $lawyer->id]);
        $this->activity($tenant->id, $mine + ['type' => 'TASK', 'title' => 'Concluída ontem', 'dueDate' => self::at('2026-11-03'), 'status' => 'DONE', 'completedAt' => Carbon::parse('2026-11-09T18:00:00Z'), 'completedById' => $lawyer->id]);
        $this->activity($tenant->id, $mine + ['type' => 'DEADLINE', 'title' => 'Prazo para réplica', 'matterId' => $public->id, 'status' => 'CANCELED', 'completionResult' => 'Prazo suspenso por decisão do juízo.']);
        $this->activity($tenant->id, $mine + ['type' => 'TASK', 'title' => 'Protocolar contestação', 'matterId' => $public->id, 'description' => 'Anexar os documentos do cliente.']);
        $this->activity($tenant->id, $mine + ['type' => 'DEADLINE', 'title' => 'Prazo do processo sigiloso', 'matterId' => $private->id]);
        $this->activity($tenant->id, $mine + ['type' => 'TASK', 'title' => 'Tarefa excluída', 'deletedAt' => Carbon::parse('2026-11-10T12:00:00Z')]);
        $this->activity($tenant->id, $mine + ['type' => 'TASK', 'title' => 'Tarefa de amanhã', 'dueDate' => self::at('2026-11-11')]);

        $this->assertSame(['sent' => 1, 'failed' => 0], app(JobsService::class)->runNow('alerts.dailyReport', ['tenantId' => $tenant->id, 'now' => self::EVENING]));
        // Reexecução reencontra a mesma linha da outbox.
        app(JobsService::class)->runNow('alerts.dailyReport', ['tenantId' => $tenant->id, 'now' => self::EVENING]);

        $mail = $this->mail($lawyer->email, 'alerts.dailyReport');
        $html = (string) $mail->payload['html'];
        $text = (string) $mail->payload['text'];
        $this->assertSame('Relatório do dia 10/11/2026 — Orvya', $mail->subject);
        $this->assertSame(['userId' => $lawyer->id], $mail->payload['authorization']);
        $this->assertStringContainsString('Seu relatório do dia', $html);
        $this->assertStringContainsString('Atividades de 10/11/2026: 2 cumpridas, 1 não cumprida e 2 pendentes.', $html);
        $this->assertStringContainsString('Veja como ficaram as suas <strong>5 atividades</strong> de <strong>10/11/2026</strong> no escritório <strong>Silva &amp; Associados</strong>', $html);
        // Quadro das contagens e as seções, nesta ordem.
        $this->assertStringContainsString("Cumpridas  2\n\nNão cumpridas  1\n\nPendentes  2", $text);
        $done = strpos($text, 'Cumpridas (2)');
        $canceled = strpos($text, 'Não cumpridas (1)');
        $open = strpos($text, 'Pendentes (2)');
        $this->assertNotFalse($done);
        $this->assertTrue($done < $canceled && $canceled < $open);
        // Cumpridas: a do dia, com quem concluiu, quando e o resultado; depois a de outro dia concluída hoje, com a data.
        $this->assertStringContainsString('Audiência · 10:00 (horário de Brasília)', $text);
        $this->assertStringContainsString('Concluída em: 10/11/2026 às 11:20, por '.$owner->name, $text);
        $this->assertStringContainsString("Observações\n\nLevar o termo de acordo.\n\nResultado\n\nAcordo homologado em audiência.", $text);
        $this->assertStringContainsString("Tarefa · 05/11/2026\n\nAtualizar planilha de cálculos", $text);
        $this->assertStringContainsString('Concluída em: 10/11/2026 às 15:05, por '.$lawyer->name, $text);
        $this->assertLessThan(strpos($text, 'Atualizar planilha'), strpos($text, 'Audiência de conciliação'));
        $this->assertLessThan($canceled, strpos($text, 'Atualizar planilha'));
        // Não cumpridas: a cancelada, com o motivo.
        $this->assertStringContainsString("Motivo do cancelamento\n\nPrazo suspenso por decisão do juízo.", $text);
        $this->assertGreaterThan($canceled, strpos($text, 'Prazo para réplica'));
        // Pendentes: as do dia a concluir; a de processo restrito só com o tipo e o horário.
        $this->assertGreaterThan($open, strpos($text, 'Protocolar contestação'));
        $this->assertStringContainsString('Atividade em processo restrito', $text);
        $this->assertStringNotContainsString('Prazo do processo sigiloso', $html);
        $this->assertStringNotContainsString('Ação sigilosa', $html);
        foreach (['Concluída ontem', 'Tarefa excluída', 'Tarefa de amanhã'] as $outside) {
            $this->assertStringNotContainsString($outside, $html);
        }
        // O titular é o autor de todas, mas não responde por elas: não recebe relatório.
        $this->assertSame(0, OutboundMessage::admin()->where('to', $owner->email)->where('template', 'alerts.dailyReport')->count());
    }

    public function test_relatorio_mostra_as_secoes_vazias_e_o_singular(): void
    {
        ['user' => $owner, 'tenant' => $tenant] = $this->createTenantWithOwner();
        $this->activity($tenant->id, ['type' => 'TASK', 'title' => 'Única tarefa', 'responsibleId' => $owner->id, 'createdById' => $owner->id]);

        app(JobsService::class)->runNow('alerts.dailyReport', ['tenantId' => $tenant->id, 'now' => self::EVENING]);

        $html = (string) $this->mail($owner->email, 'alerts.dailyReport')->payload['html'];
        $this->assertStringContainsString('Veja como ficou a sua <strong>atividade</strong> de <strong>10/11/2026</strong>', $html);
        $this->assertStringContainsString('Atividades de 10/11/2026: 0 cumpridas, 0 não cumpridas e 1 pendente.', $html);
        $this->assertStringContainsString('Nenhuma atividade foi concluída hoje.', $html);
        $this->assertStringContainsString('Nenhuma atividade de hoje foi cancelada.', $html);
        $this->assertStringContainsString('Continuam a concluir. Sem conclusão até o fim do dia, passam a constar como atrasadas na Agenda.', $html);
    }

    public function test_relatorio_segue_a_propria_preferencia_e_os_dias_uteis(): void
    {
        ['tenant' => $tenant] = $this->createTenantWithOwner();
        ['user' => $off] = $this->addMember($tenant->id, 'AUTONOMOUS_LAWYER');
        ['user' => $business] = $this->addMember($tenant->id, 'AUTONOMOUS_LAWYER');
        ['user' => $everyDay] = $this->addMember($tenant->id, 'AUTONOMOUS_LAWYER');
        $this->userPreferences($off->id, ['dailyDigest' => 'EVERY_DAY', 'dailyReport' => 'NONE']);
        $this->userPreferences($everyDay->id, ['dailyReport' => 'EVERY_DAY']);
        $saturday = '2026-11-14';
        foreach ([$off, $business, $everyDay] as $user) {
            foreach ([self::DAY, $saturday] as $day) {
                $this->activity($tenant->id, ['type' => 'TASK', 'title' => "Tarefa de $day", 'responsibleId' => $user->id, 'createdById' => $user->id, 'dueDate' => self::at($day)]);
            }
        }
        $jobs = app(JobsService::class);
        $count = static fn (string $to, string $template) => OutboundMessage::admin()->where('to', $to)->where('template', $template)->count();

        $this->assertSame(['sent' => 2, 'failed' => 0], $jobs->runNow('alerts.dailyReport', ['tenantId' => $tenant->id, 'now' => self::EVENING]));
        // Desligar o relatório não muda os compromissos da manhã.
        $this->assertSame(0, $count($off->email, 'alerts.dailyReport'));
        $jobs->runNow('alerts.dailyDigest', ['tenantId' => $tenant->id, 'now' => self::MORNING]);
        $this->assertSame(1, $count($off->email, 'alerts.dailyDigest'));
        // No sábado, só quem escolheu todos os dias.
        $this->assertSame(['sent' => 1, 'failed' => 0], $jobs->runNow('alerts.dailyReport', ['tenantId' => $tenant->id, 'now' => '2026-11-14T22:00:00.000Z']));
        $this->assertSame(1, $count($business->email, 'alerts.dailyReport'));
        $this->assertSame(2, $count($everyDay->email, 'alerts.dailyReport'));
        // Dia sem atividades: nenhum relatório.
        $this->assertSame(['sent' => 0, 'failed' => 0], $jobs->runNow('alerts.dailyReport', ['tenantId' => $tenant->id, 'now' => '2026-11-12T22:00:00.000Z']));
    }
}
