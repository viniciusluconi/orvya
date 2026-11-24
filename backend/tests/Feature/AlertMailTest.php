<?php

namespace Tests\Feature;

use App\Core\Jobs\JobsService;
use App\Core\Services\MailService;
use App\Core\Services\MailTemplates;
use App\Core\Shared\Validators;
use App\Models\Activity;
use App\Models\Membership;
use App\Models\OutboundMessage;
use App\Models\PublicationSearch;
use App\Modules\Alerts\AlertsService;
use Illuminate\Support\Carbon;
use Illuminate\Support\Collection;
use Tests\TestCase;

/** E-mails dos avisos com a notificação completa e o registro inteiro a que ela se refere (AlertMail). */
class AlertMailTest extends TestCase
{
    use ActivitiesHelpers;

    /** @return Collection<int, OutboundMessage> */
    private function mails(string $to, string $template): Collection
    {
        return OutboundMessage::admin()->where('to', $to)->where('template', $template)->orderBy('createdAt')->get();
    }

    private static function cnj(): string
    {
        $n = (string) random_int(1000000, 9999999);

        return $n.Validators::cnjCheckDigits($n, '2026', '8', '26', '0100').'202682'.'60100';
    }

    public function test_andamentos_vao_inteiros_com_o_processo_quem_movimentou_e_ver_mais_no_texto_longo(): void
    {
        ['user' => $user, 'tenant' => $tenant] = $this->createTenantWithOwner(['name' => 'Silva & Associados']);
        $this->userPreferences($user->id, ['email' => ['movements' => true]]);
        $cnj = self::cnj();
        $matter = $this->newMatter($tenant->id, $user->id, ['title' => 'Maria Souza x Banco Exemplo', 'cnjNumber' => $cnj]);
        $sequence = 0;
        $long = str_repeat('O juízo determinou a intimação das partes para manifestação no prazo legal. ', 20);
        $fresh = $this->persistMovements($tenant->id, $matter->id, [
            "Juntada de petição\nPetição de juntada de documentos pela parte autora.\nMovimentado por: Cartório da 1ª Vara Cível",
            "Decisão interlocutória\n{$long}Fim do texto da decisão.",
        ], $sequence);
        $ids = array_map(static fn ($movement) => $movement->id, $fresh);

        app(AlertsService::class)->notify($user->id, [
            'tenantId' => $tenant->id, 'category' => 'MOVEMENT', 'prefKey' => 'movements', 'email' => true,
            'title' => '2 novos andamentos recebidos', 'body' => 'Fim do texto da decisão.',
            'link' => "/app/matters/{$matter->id}?tab=events&movementId={$ids[1]}",
            'movement' => ['matterId' => $matter->id, 'movementIds' => $ids],
        ]);

        $mail = $this->mails($user->email, 'alert.movement')->sole();
        $html = (string) $mail->payload['html'];
        $text = (string) $mail->payload['text'];
        $this->assertSame('2 novos andamentos recebidos · Maria Souza x Banco Exemplo — Orvya', $mail->subject);
        // O cartão da notificação, como no sino: título, processo, categoria e hora.
        $this->assertStringContainsString('Você tem uma nova notificação no escritório <strong>Silva &amp; Associados</strong>', $html);
        $this->assertStringContainsString(Validators::formatCnj($cnj).' · Maria Souza x Banco Exemplo', $html);
        $this->assertStringContainsString('Andamentos · ', $html);
        // Cada andamento inteiro, do mais recente, com o título em destaque e quem movimentou.
        $this->assertStringContainsString('Andamentos recebidos (2)', $html);
        $this->assertStringContainsString('Juntada de petição', $html);
        $this->assertStringContainsString('Petição de juntada de documentos pela parte autora.', $html);
        $this->assertStringContainsString('Movimentado por: Cartório da 1ª Vara Cível', $html);
        $this->assertStringContainsString('Fim do texto da decisão.', $html);
        $this->assertLessThan(strpos($html, 'Juntada de petição'), strpos($html, 'Decisão interlocutória'));
        // Só o texto longo entra recolhido, com o trecho e os rótulos fora do Outlook para Windows.
        $this->assertSame(1, substr_count($html, '<details class="email-more"'));
        $this->assertStringContainsString('<!--[if !mso]><!--><summary class="email-more-summary"', $html);
        $this->assertStringContainsString('>Ver mais</span>', $html);
        $this->assertStringContainsString('details.email-more[open]>summary .email-more-close{display:inline-block!important}', $html);
        // A alternativa em texto traz o texto inteiro uma vez, sem o trecho repetido nem os rótulos.
        $this->assertSame(1, substr_count($text, 'Fim do texto da decisão.'));
        $this->assertSame(20, substr_count($text, 'O juízo determinou a intimação'));
        $this->assertStringNotContainsString('Ver mais', $text);
        // O destaque não tem ícone: o título abre o bloco.
        $this->assertStringNotContainsString('cid:orvya-icone-', $html);
        $this->assertStringContainsString("/app/matters/{$matter->id}?tab=events&amp;movementId={$ids[1]}", $html);
        $this->assertStringContainsString(MailTemplates::CONFIDENTIAL_NOTE, $html);
        // O payload volta do JSONB, que reordena as chaves: a comparação não depende da ordem.
        $this->assertEquals(['userId' => $user->id, 'matterId' => $matter->id, 'prefKey' => 'movements'], $mail->payload['authorization']);
    }

    public function test_atividade_atribuida_traz_os_detalhes_e_as_observacoes(): void
    {
        ['client' => $c, 'tenant' => $tenant] = $this->createTenantWithOwner();
        ['user' => $lawyer] = $this->addMember($tenant->id, 'AUTONOMOUS_LAWYER');
        $this->userPreferences($lawyer->id);
        $cnj = self::cnj();
        $matter = $this->newMatter($tenant->id, $lawyer->id, ['title' => 'Ação de cobrança', 'cnjNumber' => $cnj]);

        $created = $c->post('/activities', $this->catalogTitle($c, 'HEARING', 'Audiência de instrução') + [
            'startAt' => '2026-12-01T17:00:00.000Z', 'endAt' => '2026-12-01T18:00:00.000Z', 'responsibleId' => $lawyer->id, 'matterId' => $matter->id,
            'modality' => 'VIRTUAL', 'meetingUrl' => 'https://meet.exemplo/sala-1', 'description' => "Levar as testemunhas.\nConfirmar a pauta com o cartório.",
        ]);
        $created->assertStatus(201);

        $mail = $this->mails($lawyer->email, 'alert.calendar')->sole();
        $html = (string) $mail->payload['html'];
        $this->assertSame('Audiência atribuída a você — Orvya', $mail->subject);
        $this->assertStringContainsString('Audiência: Audiência de instrução', $html);
        $this->assertStringContainsString('Audiência de instrução · '.Validators::formatCnj($cnj).' · Ação de cobrança', $html);
        $this->assertStringContainsString('Detalhes da audiência', $html);
        $this->assertStringContainsString('01/12/2026 às 14:00 – 15:00 (horário de Brasília)', $html);
        $this->assertStringContainsString($lawyer->name, $html);
        $this->assertStringContainsString('Virtual', $html);
        $this->assertStringContainsString('<a href="https://meet.exemplo/sala-1"', $html);
        $this->assertStringContainsString('Observações', $html);
        $this->assertStringContainsString('Levar as testemunhas.<br>', $html);
        $this->assertStringContainsString('>Abrir audiência<', $html);
        $this->assertStringContainsString('/app/calendar?activity='.$created->json('id'), $html);
        $this->assertSame(['userId' => $lawyer->id, 'prefKey' => 'hearings', 'activityId' => $created->json('id')], $mail->payload['authorization']);
    }

    public function test_publicacoes_importadas_vao_inteiras_e_so_para_quem_abre_publicacoes(): void
    {
        ['client' => $c, 'user' => $user, 'tenant' => $tenant] = $this->createTenantWithOwner();
        ['user' => $collaborator] = $this->addMember($tenant->id, 'COLLABORATOR');
        $this->userPreferences($user->id);
        $this->userPreferences($collaborator->id);
        $cnj = self::cnj();
        $this->newMatter($tenant->id, $user->id, ['title' => 'Execução fiscal', 'cnjNumber' => $cnj]);
        PublicationSearch::admin()->create([
            'tenantId' => $tenant->id, 'personKind' => 'PF', 'name' => 'Ana Ribeiro Prado', 'homonymRisk' => false, 'oabNumber' => '123456', 'oabUf' => 'SP',
            'scope' => 'ALL', 'states' => [], 'recipientIds' => [$user->id, $collaborator->id], 'isActive' => true, 'activeFrom' => Carbon::now()->subDay(),
        ]);
        $content = "INTIMAÇÃO\nFica a parte executada intimada para pagar o débito em 5 dias.\n\nAdvogado: Dr. Fulano (OAB/SP 1234).";

        $c->post('/publications/import', ['items' => [
            ['publishedAt' => '2026-11-14', 'journal' => 'DJEN — TJSP', 'content' => $content, 'cnjNumber' => Validators::formatCnj($cnj)],
        ]])->assertStatus(201);

        $mail = $this->mails($user->email, 'alert.publication')->sole();
        $html = (string) $mail->payload['html'];
        $this->assertSame('1 nova publicação recebida · Execução fiscal — Orvya', $mail->subject);
        $this->assertStringContainsString('Publicação recebida', $html);
        $this->assertStringContainsString('14/11/2026 · DJEN — TJSP', $html);
        $this->assertStringContainsString('Processo '.Validators::formatCnj($cnj), $html);
        $this->assertStringContainsString('Fica a parte executada intimada para pagar o débito em 5 dias.', $html);
        $this->assertStringContainsString('Advogado: Dr. Fulano (OAB/SP 1234).', $html);
        $this->assertStringContainsString('Execução fiscal', $html);
        $this->assertStringNotContainsString('cid:orvya-icone-', $html);
        // Colaborador não abre Publicações: recebe o aviso, sem o texto.
        $other = (string) $this->mails($collaborator->email, 'alert.publication')->sole()->payload['html'];
        $this->assertStringContainsString('1 nova publicação recebida', $other);
        $this->assertStringNotContainsString('Fica a parte executada', $other);
    }

    public function test_publicacao_enorme_fica_abaixo_do_corte_do_gmail_e_avisa_o_resumo(): void
    {
        ['client' => $c, 'user' => $user] = $this->createTenantWithOwner();
        $this->userPreferences($user->id);
        $paragraph = str_repeat('Vistos e examinados os autos, passo a decidir sobre o mérito da causa. ', 30);
        $items = [];
        foreach (range(1, 3) as $i) {
            $items[] = ['publishedAt' => '2026-11-1'.$i, 'journal' => 'DJE', 'content' => "Sentença $i\n".implode("\n\n", array_fill(0, 22, $paragraph))];
        }

        $c->post('/publications/import', ['items' => $items])->assertStatus(201);

        $html = (string) $this->mails($user->email, 'alert.publication')->sole()->payload['html'];
        $this->assertLessThan(100_000, strlen($html));
        $this->assertStringContainsString('Texto resumido por ser longo demais para o e-mail. Leia a íntegra no Orvya.', $html);
        $this->assertStringContainsString('Publicações recebidas (3)', $html);
    }

    public function test_tarefas_atrasadas_listam_as_atividades_vencidas(): void
    {
        ['client' => $c, 'user' => $user, 'tenant' => $tenant] = $this->createTenantWithOwner();
        $due = $this->addDays($this->spToday(), -3);
        $c->post('/activities', $this->catalogTitle($c, 'TASK', 'Protocolar recurso') + ['taskListId' => $this->defaultList($c), 'responsibleId' => $user->id, 'dueDate' => $due])->assertStatus(201);
        $c->put('/me/preferences', ['notificationPrefs' => ['email' => ['overdueTasks' => true]]])->assertOk();

        app(JobsService::class)->runNow('activities.overdue', ['tenantId' => $tenant->id]);

        $mail = $this->mails($user->email, 'alert.task')->where('subject', 'Tarefas atrasadas — Orvya')->sole();
        $html = (string) $mail->payload['html'];
        $this->assertStringContainsString('Você possui 1 atividade atrasada.', $html);
        $this->assertStringContainsString('Atividades atrasadas (1)', $html);
        $this->assertStringContainsString('Protocolar recurso', $html);
        $this->assertStringContainsString('Tarefa · venceu em '.implode('/', array_reverse(explode('-', $due))), $html);
        $this->assertStringContainsString('>Ver atividades atrasadas<', $html);
    }

    public function test_resumo_do_dia_traz_cada_compromisso_e_esconde_o_que_a_pessoa_nao_ve(): void
    {
        ['user' => $owner, 'tenant' => $tenant] = $this->createTenantWithOwner();
        ['user' => $lawyer] = $this->addMember($tenant->id, 'AUTONOMOUS_LAWYER');
        $this->userPreferences($lawyer->id, ['dailyDigest' => 'ALL_DAYS']);
        $public = $this->newMatter($tenant->id, $owner->id, ['title' => 'Ação pública de alimentos']);
        $private = $this->newMatter($tenant->id, $owner->id, ['title' => 'Ação sigilosa', 'visibility' => 'PRIVATE']);
        $day = Carbon::parse('2026-11-10T00:00:00Z');
        Activity::admin()->create(['tenantId' => $tenant->id, 'type' => 'HEARING', 'title' => 'Audiência de conciliação', 'responsibleId' => $lawyer->id, 'createdById' => $owner->id, 'dueDate' => $day, 'startAt' => Carbon::parse('2026-11-10T17:00:00Z'), 'location' => 'Fórum Central', 'modality' => 'PRESENCIAL', 'matterId' => $public->id, 'description' => 'Levar os documentos originais.']);
        Activity::admin()->create(['tenantId' => $tenant->id, 'type' => 'DEADLINE', 'title' => 'Prazo do processo sigiloso', 'responsibleId' => $lawyer->id, 'createdById' => $owner->id, 'dueDate' => $day, 'matterId' => $private->id]);

        $this->assertSame(['sent' => 1, 'failed' => 0], app(JobsService::class)->runNow('alerts.dailyDigest', ['tenantId' => $tenant->id, 'now' => '2026-11-10T12:00:00.000Z']));

        $html = (string) $this->mails($lawyer->email, 'alerts.dailyDigest')->sole()->payload['html'];
        $this->assertStringContainsString('2 compromissos</strong>', $html);
        $this->assertStringContainsString('Audiência · 14:00 (horário de Brasília)', $html);
        $this->assertStringContainsString('Audiência de conciliação', $html);
        $this->assertStringContainsString('Fórum Central · Presencial', $html);
        $this->assertStringContainsString('Ação pública de alimentos', $html);
        $this->assertStringContainsString('Levar os documentos originais.', $html);
        $this->assertStringContainsString('Prazo · Dia inteiro ou sem horário definido', $html);
        $this->assertStringContainsString('Compromisso em processo restrito', $html);
        $this->assertStringNotContainsString('Prazo do processo sigiloso', $html);
        $this->assertStringNotContainsString('Ação sigilosa', $html);
        $this->assertStringContainsString('Você tem 2 compromissos hoje: Audiência de conciliação', $html);
    }

    public function test_envio_confere_de_novo_o_acesso_e_cancela_quem_perdeu_o_vinculo(): void
    {
        ['client' => $c, 'tenant' => $tenant] = $this->createTenantWithOwner();
        ['user' => $lawyer] = $this->addMember($tenant->id, 'AUTONOMOUS_LAWYER');
        $this->userPreferences($lawyer->id);
        $c->post('/activities', $this->catalogTitle($c, 'TASK', 'Revisar contrato') + ['taskListId' => $this->defaultList($c), 'responsibleId' => $lawyer->id, 'dueDate' => '2027-01-10'])->assertStatus(201);
        $mail = $this->mails($lawyer->email, 'alert.task')->sole();
        OutboundMessage::admin()->where('id', $mail->id)->update(['status' => 'QUEUED', 'attempts' => 0]);
        Membership::admin()->where('tenantId', $tenant->id)->where('userId', $lawyer->id)->update(['status' => 'INACTIVE']);

        app(MailService::class)->deliver(['outboundId' => $mail->id]);

        $row = OutboundMessage::admin()->findOrFail($mail->id);
        $this->assertSame('CANCELED', $row->status);
        $this->assertSame('Destinatário sem acesso ou com envio por e-mail desativado.', $row->error);
    }

    public function test_texto_longo_recolhe_com_ver_mais_e_o_curto_fica_inteiro(): void
    {
        $short = MailTemplates::mailLongText("Primeira linha.\nSegunda linha.\n\nNovo parágrafo.");
        $this->assertSame('<p style="margin:0 0 12px">Primeira linha.<br>'."\n".'Segunda linha.</p><p style="margin:0">Novo parágrafo.</p>', $short);
        $long = MailTemplates::mailLongText(str_repeat('Texto & mais texto. ', 60).'ÚLTIMA FRASE SÓ');
        $this->assertStringStartsWith('<details class="email-more"', $long);
        $this->assertStringContainsString('Texto &amp; mais texto.', $long);
        // O trecho termina numa palavra inteira, e letras acentuadas no fim não se partem.
        preg_match('/<span class="email-more-excerpt"[^>]*>(.*?)<\/span>/s', $long, $excerpt);
        $this->assertStringEndsWith('…', $excerpt[1]);
        $this->assertLessThan(440, mb_strlen(html_entity_decode($excerpt[1])));
        $this->assertTrue(mb_check_encoding($long, 'UTF-8'));
        $this->assertStringContainsString('ÚLTIMA FRASE SÓ</p></div></details>', $long);
        // Sem `<details>` no corpo, o bloco de estilos do "Ver mais" nem entra na mensagem.
        $this->assertStringNotContainsString('email-more', MailTemplates::mailTemplate('alerts.dailyDigest', 'Seus compromissos do dia', '<p>Olá.</p>'));
    }
}
