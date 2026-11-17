<?php

namespace App\Modules\Alerts;

use App\Core\Context\MemberCtx;
use App\Core\Services\MailTemplates;
use App\Core\Shared\CourtHearings;
use App\Core\Shared\Enums;
use App\Core\Shared\Matters;
use App\Core\Shared\Permissions;
use App\Core\Shared\Validators;
use App\Core\Support\Js;
use App\Core\Support\Reports;
use App\Models\Activity;
use App\Models\ActivityParticipant;
use App\Models\Consultation;
use App\Models\Matter;
use App\Models\MatterInstance;
use App\Models\Movement;
use App\Models\Publication;
use App\Models\Team;
use App\Models\TeamMember;
use App\Models\Tenant;
use App\Models\User;
use App\Modules\Activities\ActivityUtils;
use DateTimeInterface;
use DateTimeZone;
use Exception;
use Illuminate\Support\Carbon;

/**
 * E-mails dos avisos com a notificação completa, como aparece no sino e na página Notificações (título, vínculo, texto,
 * categoria e hora), seguida do registro a que ela se refere: os andamentos inteiros, as publicações com o texto
 * integral, os dados e as observações da atividade ou a lista das atrasadas. Cada destinatário recebe só o que as
 * permissões dele mostram no aplicativo. Textos longos entram recolhidos, com "Ver mais" (`MailTemplates::mailLongText`).
 * Também monta os dois e-mails diários da agenda: Compromissos do dia, de manhã, e Relatório do dia, no fim da tarde.
 */
final class AlertMail
{
    /**
     * Teto do conteúdo variável (HTML, em bytes): com o layout, a mensagem fica abaixo dos 102 KB a partir dos quais o
     * Gmail corta o e-mail. O que passar disso continua no Orvya, indicado no próprio e-mail.
     */
    private const CONTENT_BYTES = 70_000;

    /** Andamentos ou publicações num e-mail; os demais ficam indicados, com o link para o Orvya. */
    private const MAX_ITEMS = 20;

    private const MAX_OVERDUE = 30;

    /** Abaixo disto não cabe mais um registro com texto. */
    private const MIN_ENTRY_BYTES = 1_500;

    private const HEARING_EVENT = ['SCHEDULED' => 'Audiência agendada', 'RESCHEDULED' => 'Audiência redesignada', 'CANCELED' => 'Audiência cancelada'];

    private const DETAILS_TITLE = ['TASK' => 'Detalhes da tarefa', 'EVENT' => 'Detalhes do evento', 'DEADLINE' => 'Detalhes do prazo', 'HEARING' => 'Detalhes da audiência', 'RECORD' => 'Detalhes do registro'];

    private const OPEN_LABEL = ['TASK' => 'Abrir tarefa', 'EVENT' => 'Abrir evento', 'DEADLINE' => 'Abrir prazo', 'HEARING' => 'Abrir audiência', 'RECORD' => 'Abrir registro'];

    private const CUT_NOTE = 'Texto resumido por ser longo demais para o e-mail. Leia a íntegra no Orvya.';

    private const CLOSING = 'As informações refletem o Orvya no momento do envio. Abra o Orvya para conferir as atualizações e as ações disponíveis.';

    /** Fuso dos horários quando o perfil não escolhe outro (Meu perfil › Agenda). */
    public const ZONE = 'America/Sao_Paulo';

    /** Cidade no rótulo do horário, para os fusos do seletor da Agenda com relógio diferente do de Brasília. */
    private const ZONE_CITY = [
        'America/Cuiaba' => 'Cuiabá', 'America/Campo_Grande' => 'Campo Grande', 'America/Manaus' => 'Manaus', 'America/Porto_Velho' => 'Porto Velho',
        'America/Boa_Vista' => 'Boa Vista', 'America/Rio_Branco' => 'Rio Branco', 'America/Noronha' => 'Fernando de Noronha',
    ];

    /**
     * Seções do relatório do dia, pela situação da atividade na Agenda: título, singular e plural da contagem, explicação
     * e o texto da seção vazia.
     */
    private const REPORT_SECTIONS = [
        'DONE' => ['Cumpridas', 'cumprida', 'cumpridas', 'Concluídas, com quem concluiu, quando e o resultado. Entram também as de outros dias concluídas hoje.', 'Nenhuma atividade foi concluída hoje.'],
        'CANCELED' => ['Não cumpridas', 'não cumprida', 'não cumpridas', 'Canceladas, com o motivo do cancelamento.', 'Nenhuma atividade de hoje foi cancelada.'],
        'OPEN' => ['Pendentes', 'pendente', 'pendentes', 'Continuam a concluir. Sem conclusão até o fim do dia, passam a constar como atrasadas na Agenda.', 'Nenhuma atividade de hoje ficou a concluir.'],
    ];

    /**
     * O que o e-mail reproduz, lido uma vez para todos os destinatários do aviso, na conexão da transação em andamento:
     * os andamentos da coleta e o aviso entram no mesmo commit.
     *
     * @param  array<string, mixed>  $input
     * @return array<string, mixed>
     */
    public function prepare(array $input, string $tenantId, string $db): array
    {
        $content = ['tenantName' => (string) Tenant::admin()->where('id', $tenantId)->value('name'), 'at' => Carbon::now()];
        if (! empty($input['movement'])) {
            return $content + $this->movements($input['movement'], $tenantId, $db);
        }
        if (Js::truthy($input['activityId'] ?? null)) {
            return $content + $this->activity((string) $input['activityId'], $tenantId, $db);
        }
        if (! empty($input['publicationIds'])) {
            return $content + ['publications' => Publication::on($db)->where('tenantId', $tenantId)->whereIn('id', array_values($input['publicationIds']))
                ->orderByDesc('publishedAt')->orderBy('id')->get(['id', 'publishedAt', 'journal', 'content', 'cnjNumber', 'matterId'])->all()];
        }

        return $content;
    }

    /**
     * Mensagem de um destinatário: o cartão da notificação e o registro completo, conforme as permissões dele.
     *
     * @param  array<string, mixed>  $content  resultado de `prepare`
     * @param  array<string, mixed>  $input
     * @param  object  $member  vínculo do destinatário (Membership: userId, profile, isAdmin…)
     * @return array{subject: string, html: string}
     */
    public function render(array $content, array $input, string $name, object $member, string $tenantId, string $db): array
    {
        $category = (string) $input['category'];
        $title = self::cnj(mb_substr((string) $input['title'], 0, 300));
        $body = Js::truthy($input['body'] ?? null) ? self::cnj((string) $input['body']) : null;
        $link = $input['link'] ?? null;
        $budget = self::CONTENT_BYTES;
        $section = ['html' => '', 'context' => null, 'subject' => null, 'cta' => null, 'body' => true, 'preheader' => null];
        if (array_key_exists('movements', $content)) {
            $section = $this->movementSection($content, $budget) + $section;
        } elseif (! empty($content['activity'])) {
            $section = $this->activitySection($content['activity'], $budget) + $section;
        } elseif (array_key_exists('publications', $content)) {
            $section = $this->publicationSection($content['publications'], $member, $tenantId, $db, $budget) + $section;
        } elseif (Js::truthy($input['overdueBefore'] ?? null)) {
            $section = $this->overdueSection((string) $input['overdueBefore'], $member, $tenantId, $db, $budget) + $section;
        }
        $context = $section['context'];
        $meta = (Enums::ALERT_CATEGORY_LABEL[$category] ?? Enums::ALERT_CATEGORY_LABEL['OTHER']).' · '.self::dateTime($content['at'] ?? Carbon::now());
        $office = Js::truthy($content['tenantName'] ?? null) ? 'no escritório <strong>'.MailTemplates::escapeHtml($content['tenantName']).'</strong>' : 'no seu escritório';
        // O texto do aviso de andamento não tem limite na gravação: no cartão, cabe no que sobra do e-mail.
        $cardBody = $section['body'] && $body !== null ? self::fit($body, max(4_000, min($budget, 12_000)))[0] : null;
        $html = '<p>Olá, '.MailTemplates::escapeHtml($name).".</p><p>Você tem uma nova notificação $office:</p>"
            .MailTemplates::mailNotification(['title' => $title, 'context' => $context, 'body' => $cardBody, 'meta' => $meta])
            .$section['html']
            .'<p style="margin:24px 0 0">'.self::CLOSING.'</p>';
        $cta = $section['cta'] ?? ['label' => self::link($link) !== null ? 'Abrir no Orvya' : 'Ver notificações'];
        $subject = $title.(Js::truthy($section['subject']) && ! str_contains($title, (string) $section['subject']) ? ' · '.$section['subject'] : '');

        return [
            'subject' => self::limit($subject, 150).' — Orvya',
            'html' => MailTemplates::mailTemplate(
                'alert.'.strtolower($category),
                MailTemplates::MAIL_ALERT_TITLES[$category] ?? MailTemplates::MAIL_ALERT_TITLES['OTHER'],
                $html,
                ['label' => $cta['label'], 'url' => self::url(self::link($link))],
                ['preheader' => self::limit(self::oneLine($section['preheader'] ?? $context ?? $body ?? $title), 150)],
            ),
        ];
    }

    /**
     * O e-mail anterior, só com o convite para abrir as notificações: reserva quando a montagem do conteúdo falha, para
     * não perder o aviso nem desfazer a transação de quem notificou.
     *
     * @param  array<string, mixed>  $input
     * @return array{subject: string, html: string}
     */
    public static function fallback(array $input): array
    {
        $category = (string) $input['category'];
        $title = MailTemplates::MAIL_ALERT_TITLES[$category] ?? MailTemplates::MAIL_ALERT_TITLES['OTHER'];

        return [
            'subject' => "$title — Orvya",
            'html' => MailTemplates::mailTemplate('alert.'.strtolower($category), $title, '<p>Há uma atualização para você no Orvya.</p><p>Acesse sua central de notificações com sua conta para conferir os detalhes e as ações disponíveis. As informações são exibidas conforme suas permissões de acesso.</p>', ['label' => 'Ver notificações', 'url' => self::url(null)]),
        ];
    }

    /**
     * E-mail "Compromissos do dia" (`alerts.dailyDigest`): os compromissos em aberto do dia, cada um completo
     * (`agendaEntries`).
     *
     * @param  list<Activity>  $activities  com `participantIds`, na ordem da Agenda
     * @param  array<string, mixed>  $lookups  ver `agendaEntries`
     * @param  list<string>  $visible  atividades (e atividades principais) que a pessoa vê na Agenda
     * @param  array{name: string, tenantName: string|null, day: string, zone: string}  $to
     * @return array{subject: string, html: string}
     */
    public static function dailyDigest(array $activities, array $lookups, array $visible, array $to): array
    {
        $count = count($activities);
        $date = self::isoDate($to['day']);
        $seen = array_flip($visible);
        $titles = array_map(static fn (Activity $a) => self::cnj((string) $a->title), array_values(array_filter($activities, static fn (Activity $a) => isset($seen[$a->id]))));
        $summary = "Você tem $count compromisso".($count === 1 ? '' : 's').' hoje'.($titles !== [] ? ': '.implode(' · ', $titles) : '.');
        $html = '<p>Olá, '.MailTemplates::escapeHtml($to['name']).".</p><p>Você tem <strong>$count compromisso".($count === 1 ? '' : 's')."</strong> em <strong>$date</strong> no escritório <strong>".MailTemplates::escapeHtml($to['tenantName'] ?? 'seu escritório').'</strong>:</p>'
            .self::agendaEntries($activities, $lookups, $visible, ['zone' => $to['zone'], 'day' => $to['day']])
            .'<p style="margin:24px 0 0">Este resumo reflete a agenda no momento do envio; confira as atualizações no aplicativo.</p>';

        return [
            'subject' => "Sua agenda de $date — Orvya",
            'html' => MailTemplates::mailTemplate('alerts.dailyDigest', 'Seus compromissos do dia', $html, ['label' => 'Abrir agenda', 'url' => self::url('/app/calendar')], [
                'preheader' => mb_strlen($summary) > 150 ? mb_substr($summary, 0, 149).'…' : $summary,
            ]),
        ];
    }

    /**
     * E-mail "Relatório do dia" (`alerts.dailyReport`): o quadro com as contagens e as atividades do dia em três seções,
     * pela situação na Agenda (`REPORT_SECTIONS`): cumpridas (concluídas, inclusive as de outros dias concluídas hoje),
     * não cumpridas (canceladas) e pendentes (a concluir). Cada atividade vem completa, como no e-mail da manhã, com quem
     * concluiu e quando, o resultado e o motivo do cancelamento. As seções dividem o mesmo limite de tamanho.
     *
     * @param  list<Activity>  $activities  com `participantIds`: as do dia na ordem da Agenda e, depois, as de outros dias concluídas hoje
     * @param  array<string, mixed>  $lookups  ver `agendaEntries`
     * @param  list<string>  $visible
     * @param  array{name: string, tenantName: string|null, day: string, zone: string}  $to
     * @return array{subject: string, html: string}
     */
    public static function dailyReport(array $activities, array $lookups, array $visible, array $to): array
    {
        $groups = array_fill_keys(array_keys(self::REPORT_SECTIONS), []);
        foreach ($activities as $a) {
            $groups[$a->status][] = $a;
        }
        $total = count($activities);
        $date = self::isoDate($to['day']);
        $budget = self::CONTENT_BYTES;
        $sections = '';
        $counts = [];
        foreach (self::REPORT_SECTIONS as $status => [$heading, $one, $many, $intro, $empty]) {
            $items = $groups[$status];
            $n = count($items);
            $counts[] = [$heading, $n, $n === 1 ? $one : $many];
            $sections .= MailTemplates::mailHeading("$heading ($n)").self::note($n ? $intro : $empty)
                .($n ? self::agendaEntries($items, $lookups, $visible, ['zone' => $to['zone'], 'day' => $to['day'], 'report' => true], $budget) : '');
        }
        $tally = implode(', ', array_map(static fn (array $c) => "$c[1] $c[2]", array_slice($counts, 0, -1))).' e '.$counts[2][1].' '.$counts[2][2];
        $html = '<p>Olá, '.MailTemplates::escapeHtml($to['name']).'.</p><p>'
            .($total === 1 ? 'Veja como ficou a sua <strong>atividade</strong>' : "Veja como ficaram as suas <strong>$total atividades</strong>")
            ." de <strong>$date</strong> no escritório <strong>".MailTemplates::escapeHtml($to['tenantName'] ?? 'seu escritório').'</strong>:</p>'
            .MailTemplates::mailDetails(array_map(static fn (array $c) => [$c[0], (string) $c[1]], $counts))
            .$sections
            .'<p style="margin:24px 0 0">Este relatório reflete a agenda no momento do envio; confira as atualizações no aplicativo.</p>';

        return [
            'subject' => "Relatório do dia $date — Orvya",
            'html' => MailTemplates::mailTemplate('alerts.dailyReport', 'Seu relatório do dia', $html, ['label' => 'Abrir agenda', 'url' => self::url('/app/calendar')], [
                'preheader' => "Atividades de $date: $tally.",
            ]),
        ];
    }

    /**
     * Atividades dos e-mails diários da agenda, cada uma completa como na página da atividade: tipo e horário, título,
     * responsável, envolvidos, prioridade, processo, atendimento e atividade principal, local, fórum, sala virtual,
     * alerta, autor, observações e checklists; no relatório (`report`), também quem concluiu e quando, o resultado e o
     * motivo do cancelamento. O que a pessoa não vê na Agenda (`$visible`) aparece só com o tipo e o horário. Os horários
     * seguem o fuso do perfil (`zone`), como na Agenda; a atividade de outro dia que não o do e-mail (`day`) traz a data.
     *
     * @param  iterable<Activity>  $activities  com `participantIds`
     * @param  array{names: array<string, string>, teams: array<string, string>, matters: array<string, array<string, mixed>>, consultations: array<string, string>, parents?: array<string, array{title: string, type: string}>, checklists?: array<string, list<array{title: string, items: mixed}>>}  $lookups
     * @param  list<string>  $visible
     * @param  array{zone?: string, day?: string, report?: bool}  $opts
     * @param  int|null  $budget  bytes que restam para o conteúdo, divididos entre as seções do relatório
     */
    public static function agendaEntries(iterable $activities, array $lookups, array $visible, array $opts = [], ?int &$budget = null): string
    {
        $budget ??= self::CONTENT_BYTES;
        $zone = $opts['zone'] ?? self::ZONE;
        $report = ! empty($opts['report']);
        [$one, $many, $restricted] = $report ? ['atividade', 'atividades', 'Atividade em processo restrito'] : ['compromisso', 'compromissos', 'Compromisso em processo restrito'];
        $visible = array_flip($visible);
        $entries = [];
        $omitted = 0;
        foreach ($activities as $a) {
            if ($budget < self::MIN_ENTRY_BYTES) {
                $omitted++;

                continue;
            }
            $meta = (Enums::ACTIVITY_TYPE_LABEL[$a->type] ?? 'Atividade').' · '.self::agendaWhen($a, $zone, $opts['day'] ?? null);
            $entry = isset($visible[$a->id])
                ? self::agendaEntry($a, $lookups, $visible, $meta, $zone, $report, $budget)
                : ['meta' => $meta, 'title' => $restricted, 'footer' => ['Os detalhes aparecem para quem tem acesso ao processo ou ao atendimento.']];
            $budget -= strlen(MailTemplates::mailEntries([$entry]));
            $entries[] = $entry;
        }

        return MailTemplates::mailEntries($entries).($omitted ? self::more($omitted, $one, $many, 'na agenda do Orvya') : '');
    }

    /**
     * Uma atividade na ordem da página da atividade: detalhes (no relatório, primeiro quem concluiu e quando),
     * observações, resultado ou motivo do cancelamento e checklists. Os textos cabem no que resta do e-mail.
     *
     * @param  array<string, mixed>  $lookups
     * @param  array<string, int>  $visible
     * @return array<string, mixed>
     */
    private static function agendaEntry(Activity $a, array $lookups, array $visible, string $meta, string $zone, bool $report, int $budget): array
    {
        $rows = [];
        if ($report && $a->status === 'DONE' && $a->completedAt) {
            $by = $a->completedById ? ($lookups['names'][$a->completedById] ?? null) : null;
            $rows[] = ['Concluída em', MailTemplates::escapeHtml(self::dateTime($a->completedAt, $zone).($by !== null ? ", por $by" : ''))];
        }
        // Atividade principal só quando a pessoa também a vê, como o vínculo da página da atividade.
        $parent = $a->parentActivityId && isset($visible[$a->parentActivityId]) ? ($lookups['parents'][$a->parentActivityId] ?? null) : null;
        array_push($rows, ...self::activityRows($a, ['parents' => $parent ? [$a->parentActivityId => $parent] : []] + $lookups, ['responsible', 'participants', 'priority', 'link', 'parent', 'place', 'alert', 'createdBy']));
        $html = self::compactRows($rows);
        $budget -= strlen($html);
        [$text, $cut] = self::fit(self::description($a), $budget);
        $budget -= (int) (strlen($text) * 1.15);
        $after = '';
        $result = $report && $a->status !== 'OPEN' ? MailTemplates::normalizeText((string) $a->completionResult) : '';
        if ($result !== '') {
            [$result, $resultCut] = self::fit($result, $budget);
            $cut = $cut || $resultCut;
            $budget -= (int) (strlen($result) * 1.15);
            $after .= MailTemplates::mailBlockLabel($a->status === 'CANCELED' ? 'Motivo do cancelamento' : 'Resultado')
                .'<div style="font-size:14px;line-height:22px;color:'.MailTemplates::theme()['body'].'">'.MailTemplates::mailLongText($result).'</div>';
        }
        $after .= self::checklists($lookups['checklists'][$a->id] ?? [], $budget);

        return [
            'meta' => $meta,
            'title' => self::cnj((string) $a->title),
            'html' => $html,
            'text' => $text,
            'textLabel' => 'Observações',
            'after' => $after,
            'footer' => $cut ? [self::CUT_NOTE] : [],
        ];
    }

    /**
     * Checklists como na aba Checklists da atividade: o título com o progresso ("2 de 5") e os itens, com os feitos
     * marcados e riscados. Lista longa demais para o e-mail termina com a contagem do que ficou de fora.
     *
     * @param  list<array{title: string, items: mixed}>  $checklists
     */
    private static function checklists(array $checklists, int $budget): string
    {
        $t = MailTemplates::theme();
        $e = MailTemplates::escapeHtml(...);
        $html = '';
        foreach ($checklists as $c) {
            $items = array_values(array_filter(is_array($c['items']) ? $c['items'] : [], static fn ($i) => is_array($i) && trim((string) ($i['text'] ?? '')) !== ''));
            $done = count(array_filter($items, static fn (array $i) => ! empty($i['done'])));
            $html .= MailTemplates::mailBlockLabel("Checklist: {$c['title']} ($done de ".count($items).')');
            foreach ($items as $k => $i) {
                if (strlen($html) > $budget - self::MIN_ENTRY_BYTES) {
                    $left = count($items) - $k;
                    $html .= '<p style="margin:0 0 2px;font-size:13px;line-height:20px;color:'.$t['muted'].'">'.($left === 1 ? 'Mais 1 item no Orvya.' : "Mais $left itens no Orvya.").'</p>';
                    break;
                }
                $html .= ! empty($i['done'])
                    ? '<p style="margin:0 0 2px;font-size:14px;line-height:22px;color:'.$t['muted'].'">✓ <span style="text-decoration:line-through">'.$e((string) $i['text']).'</span></p>'
                    : '<p style="margin:0 0 2px;font-size:14px;line-height:22px;color:'.$t['body'].'">○ '.$e((string) $i['text']).'</p>';
            }
        }

        return $html;
    }

    /** Horário da atividade como na Agenda: só a hora no dia do e-mail; de outro dia, a data e a hora, se houver. */
    private static function agendaWhen(Activity $a, string $zone, ?string $day): string
    {
        $time = $a->startAt && ! $a->allDay
            ? self::time($a->startAt, $zone).($a->endAt ? ' – '.self::time($a->endAt, $zone) : '').' ('.self::zoneLabel($a->startAt, $zone).')'
            : null;
        $date = $a->dueDate?->format('Y-m-d');
        if ($day === null || $date === $day) {
            return $time ?? 'Dia inteiro ou sem horário definido';
        }

        return $date === null ? 'Sem data' : Reports::fmtDate($a->dueDate).($time !== null ? " às $time" : '');
    }

    /**
     * Fuso do perfil (`UserPreference.timezone`), o mesmo em que a Agenda mostra os horários; sem ele ou com um nome
     * inválido, o horário de Brasília.
     */
    public static function zone(?string $zone): string
    {
        if (! is_string($zone) || trim($zone) === '') {
            return self::ZONE;
        }
        try {
            return (new DateTimeZone(trim($zone)))->getName();
        } catch (Exception) {
            return self::ZONE;
        }
    }

    /** "horário de Brasília" quando o relógio do fuso coincide com o de Brasília naquele instante; senão, a cidade. */
    private static function zoneLabel(DateTimeInterface $at, string $zone): string
    {
        if (self::local($at, $zone)->getOffset() === self::local($at)->getOffset()) {
            return 'horário de Brasília';
        }

        return isset(self::ZONE_CITY[$zone]) ? 'horário de '.self::ZONE_CITY[$zone] : "fuso $zone";
    }

    /** Explicação curta abaixo do título de uma seção, em Grafite. */
    private static function note(string $text): string
    {
        return '<p style="margin:0 0 16px;font-size:14px;line-height:22px;color:'.MailTemplates::theme()['muted'].'">'.MailTemplates::escapeHtml($text).'</p>';
    }

    /** @param array{matterId: string, movementIds: list<string>} $movement @return array<string, mixed> */
    private function movements(array $movement, string $tenantId, string $db): array
    {
        $matter = Matter::on($db)->where('id', $movement['matterId'])->where('tenantId', $tenantId)->first(['id', 'title', 'cnjNumber', 'recordNumber']);
        $rows = Movement::on($db)->where('tenantId', $tenantId)->where('matterId', $movement['matterId'])->whereIn('id', $movement['movementIds'])
            ->orderByDesc('occurredAt')->orderByDesc('createdAt')->orderByDesc('id')->get(['id', 'instanceId', 'occurredAt', 'contentHtml']);
        $instanceIds = $rows->pluck('instanceId')->filter()->unique()->values()->all();
        $instances = $instanceIds !== [] ? MatterInstance::on($db)->where('tenantId', $tenantId)->whereIn('id', $instanceIds)->get(['id', 'kind', 'instance'])->keyBy('id') : collect();

        return [
            'matter' => $matter ? self::matterInfo($matter) : null,
            'movements' => $rows->map(static function (Movement $m) use ($instances): array {
                $instance = $m->instanceId ? $instances->get($m->instanceId) : null;

                return [
                    'occurredAt' => $m->occurredAt,
                    'contentHtml' => (string) $m->contentHtml,
                    // Como o filtro de instâncias da ficha: "Recurso · 2º Grau".
                    'instance' => $instance ? ($instance->kind === 'APPEAL' ? 'Recurso' : 'Desdobramento').' · '.(Enums::INSTANCE_LABEL[$instance->instance] ?? $instance->instance) : null,
                ];
            })->all(),
        ];
    }

    /** @return array<string, mixed> */
    private function activity(string $id, string $tenantId, string $db): array
    {
        $a = Activity::on($db)->where('id', $id)->where('tenantId', $tenantId)->whereNull('deletedAt')->first();
        if (! $a) {
            return [];
        }
        $participants = ActivityParticipant::on($db)->where('tenantId', $tenantId)->where('activityId', $a->id)->pluck('userId')->all();
        $userIds = array_values(array_unique(array_filter([$a->responsibleId, $a->createdById, $a->completedById, ...$participants], Js::truthy(...))));
        $matter = $a->matterId ? Matter::on($db)->where('id', $a->matterId)->where('tenantId', $tenantId)->first(['id', 'title', 'cnjNumber', 'recordNumber']) : null;

        return ['activity' => [
            'model' => $a,
            'participants' => $participants,
            'lookups' => [
                'names' => $userIds !== [] ? User::admin()->whereIn('id', $userIds)->pluck('name', 'id')->all() : [],
                'teams' => $a->responsibleTeamId ? Team::on($db)->where('tenantId', $tenantId)->where('id', $a->responsibleTeamId)->pluck('name', 'id')->all() : [],
                'matters' => $matter ? [$matter->id => self::matterInfo($matter)] : [],
                'consultations' => $a->consultationId ? Consultation::on($db)->where('tenantId', $tenantId)->where('id', $a->consultationId)->pluck('subject', 'id')->all() : [],
            ],
        ]];
    }

    /** @param array<string, mixed> $content @return array<string, mixed> */
    private function movementSection(array $content, int &$budget): array
    {
        $matter = $content['matter'];
        $movements = $content['movements'];
        $count = count($movements);
        $context = $matter ? self::join([$matter['cnj'], $matter['title']]) : null;
        if ($count === 0) {
            return ['context' => $context, 'subject' => $matter['title'] ?? null, 'cta' => ['label' => 'Ver andamentos']];
        }
        // O processo já está no vínculo do cartão; a seção traz cada andamento inteiro, do mais recente.
        $html = MailTemplates::mailHeading($count > 1 ? "Andamentos recebidos ($count)" : 'Andamento recebido');
        $budget -= strlen($html);
        $entries = [];
        $omitted = 0;
        foreach ($movements as $i => $m) {
            if ($i >= self::MAX_ITEMS || $budget < self::MIN_ENTRY_BYTES) {
                $omitted = $count - $i;
                break;
            }
            $parsed = self::parseMovement($m['contentHtml']);
            [$text, $cut] = self::fit($parsed['body'], $budget);
            $footer = [];
            if ($parsed['by']) {
                $footer[] = "Movimentado por: {$parsed['by']}";
            }
            // Só com data: "designação de audiência" sem data é sugestão a conferir na notificação, não uma audiência marcada.
            $hearing = CourtHearings::detectCourtHearing($m['contentHtml']);
            if ($hearing && $hearing['date']) {
                $details = self::join([self::isoDate($hearing['date']), $hearing['time'], $hearing['modality'] ? (Enums::MODALITY_LABEL[$hearing['modality']] ?? null) : null]);
                $footer[] = (self::HEARING_EVENT[$hearing['event']] ?? 'Audiência identificada').": $details. Abra a notificação no Orvya para atualizar a agenda.";
            }
            if ($cut) {
                $footer[] = self::CUT_NOTE;
            }
            $entry = ['meta' => self::join([self::movementWhen($m['occurredAt']), $m['instance']]), 'title' => $parsed['title'] !== null ? self::cnj($parsed['title']) : null, 'text' => self::cnj($text), 'footer' => $footer];
            $budget -= strlen(MailTemplates::mailEntries([$entry]));
            $entries[] = $entry;
        }
        $html .= MailTemplates::mailEntries($entries).($omitted ? self::more($omitted, 'andamento', 'andamentos', 'na ficha do processo, no Orvya') : '');

        return ['html' => $html, 'context' => $context, 'subject' => $matter['title'] ?? null, 'cta' => ['label' => 'Ver andamentos'], 'body' => false];
    }

    /** @param array{model: Activity, participants: list<string>, lookups: array<string, array<string, mixed>>} $data @return array<string, mixed> */
    private function activitySection(array $data, int &$budget): array
    {
        $a = $data['model'];
        $a->setAttribute('participantIds', $data['participants']);
        $lookups = $data['lookups'];
        $matter = $a->matterId ? ($lookups['matters'][$a->matterId] ?? null) : null;
        $consultation = $a->consultationId ? ($lookups['consultations'][$a->consultationId] ?? null) : null;
        // Mesmo vínculo da página Notificações: título da atividade, atendimento (sem processo), número e título do processo.
        $context = self::join([self::cnj((string) $a->title), $matter ? null : $consultation, $matter['cnj'] ?? null, $matter['title'] ?? null]);
        $rows = [
            ['Tipo', MailTemplates::escapeHtml(Enums::ACTIVITY_TYPE_LABEL[$a->type] ?? 'Atividade')],
            ['Título', MailTemplates::escapeHtml(self::cnj((string) $a->title))],
            ['Data', MailTemplates::escapeHtml(self::activityWhen($a))],
            ['Status', MailTemplates::escapeHtml(self::status($a))],
            ...self::activityRows($a, $lookups, ['responsible', 'participants', 'priority', 'link', 'place', 'alert', 'result', 'createdBy']),
        ];
        $html = MailTemplates::mailHeading(self::DETAILS_TITLE[$a->type] ?? 'Detalhes da atividade').MailTemplates::mailDetailsHtml($rows);
        $budget -= strlen($html);
        [$text, $cut] = self::fit(self::description($a), $budget);
        if ($text !== '') {
            $t = MailTemplates::theme();
            $html .= MailTemplates::mailHeading('Observações').'<div style="font-size:14px;line-height:22px;color:'.$t['body'].'">'.MailTemplates::mailLongText($text).'</div>'
                .($cut ? '<p style="margin:8px 0 0;font-size:13px;line-height:20px;color:'.$t['muted'].'">'.self::CUT_NOTE.'</p>' : '');
        }

        return ['html' => $html, 'context' => $context, 'cta' => ['label' => self::OPEN_LABEL[$a->type] ?? 'Abrir atividade']];
    }

    /** @param list<Publication> $publications @return array<string, mixed> */
    private function publicationSection(array $publications, object $member, string $tenantId, string $db, int &$budget): array
    {
        $ctx = self::memberCtx($member, $tenantId, $db);
        // Colaborador não abre Publicações no aplicativo: recebe só o aviso.
        if ($publications === [] || ! Permissions::can($ctx, 'publications.access')) {
            return ['cta' => ['label' => 'Ver publicações']];
        }
        $matterIds = array_values(array_unique(array_filter(array_map(static fn (Publication $p) => $p->matterId, $publications), Js::truthy(...))));
        $cnjs = array_values(array_unique(array_filter(array_map(static fn (Publication $p) => $p->cnjNumber, $publications), Js::truthy(...))));
        // Processo oculto ao destinatário não aparece, como na tela de Publicações.
        $matters = Matter::on($db)->where('tenantId', $tenantId)->where(ActivityUtils::visibleMatterWhere($ctx))
            ->where(static fn ($w) => $w->whereIn('id', $matterIds)->orWhereIn('cnjNumber', $cnjs))->orderBy('id')->get(['id', 'title', 'cnjNumber', 'recordNumber']);
        $byId = $matters->keyBy('id');
        $byCnj = $matters->filter(static fn (Matter $m) => Js::truthy($m->cnjNumber))->keyBy('cnjNumber');
        $count = count($publications);
        $html = MailTemplates::mailHeading($count > 1 ? "Publicações recebidas ($count)" : 'Publicação recebida');
        $budget -= strlen($html);
        $entries = [];
        $omitted = 0;
        $single = null;
        $labels = [];
        foreach ($publications as $i => $p) {
            if ($i >= self::MAX_ITEMS || $budget < self::MIN_ENTRY_BYTES) {
                $omitted = $count - $i;
                break;
            }
            $cnj = Js::truthy($p->cnjNumber) ? Validators::formatCnj($p->cnjNumber) : null;
            $linked = Js::truthy($p->matterId) ? $byId->get($p->matterId) : null;
            $suggested = ! $linked && Js::truthy($p->cnjNumber) ? $byCnj->get($p->cnjNumber) : null;
            $matter = $linked ?? $suggested;
            $single ??= ['cnj' => $cnj, 'matter' => $matter?->title];
            // Prévia na caixa de entrada: o processo (ou o diário) de cada publicação, e não o texto fixo do aviso.
            $labels[] = $matter?->title ?? ($cnj ? "Processo $cnj" : (Js::truthy($p->journal) ? (string) $p->journal : 'Publicação'));
            $rows = $matter ? [[$linked ? 'Processo' : 'Processo com este número', MailTemplates::escapeHtml(implode(' - ', array_filter(['Ficha '.Matters::formatMatterRecordNumber((int) $matter->recordNumber), $matter->title])))]] : [];
            [$text, $cut] = self::fit(self::plain((string) $p->content, false), $budget);
            $entry = [
                'meta' => self::join([self::civilDate($p->publishedAt), Js::truthy($p->journal) ? (string) $p->journal : null]),
                'title' => $cnj ? "Processo $cnj" : null,
                'html' => self::compactRows($rows),
                'text' => $text !== '' ? $text : 'Conteúdo da publicação não informado.',
                'footer' => $cut ? [self::CUT_NOTE] : [],
            ];
            $budget -= strlen(MailTemplates::mailEntries([$entry]));
            $entries[] = $entry;
        }
        $html .= MailTemplates::mailEntries($entries).($omitted ? self::more($omitted, 'publicação', 'publicações', 'em Publicações, no Orvya') : '');

        return [
            'html' => $html,
            'context' => $count === 1 && $single ? self::join([$single['cnj'], $single['matter']]) : null,
            'subject' => $count === 1 ? ($single['matter'] ?? null) : null,
            'cta' => ['label' => 'Ver publicações'],
            'preheader' => ($count > 1 ? "$count publicações: " : '').implode(' · ', array_slice(array_values(array_unique($labels)), 0, 3)).(count(array_unique($labels)) > 3 ? '…' : ''),
        ];
    }

    /** As atividades em aberto vencidas antes de `$before` sob a responsabilidade do destinatário, das mais antigas. @return array<string, mixed> */
    private function overdueSection(string $before, object $member, string $tenantId, string $db, int &$budget): array
    {
        $ctx = self::memberCtx($member, $tenantId, $db);
        $query = Activity::on($db)->where('tenantId', $tenantId)->whereNull('deletedAt')->where('status', 'OPEN')->where('dueDate', '<', $before)
            // Como a contagem do aviso: o responsável direto ou, sem ele, os membros da equipe responsável.
            ->where(static fn ($w) => $w->where('responsibleId', $ctx->userId)->orWhere(static fn ($t) => $t->whereNull('responsibleId')->whereIn('responsibleTeamId', $ctx->teamIds)))
            ->where(ActivityUtils::visibleActivityWhere($ctx));
        $total = (clone $query)->count();
        if ($total === 0) {
            return ['cta' => ['label' => 'Ver atividades atrasadas']];
        }
        $rows = $query->orderBy('dueDate')->orderBy('id')->limit(self::MAX_OVERDUE)->get(['id', 'type', 'title', 'dueDate', 'matterId', 'consultationId']);
        $matterIds = $rows->pluck('matterId')->filter()->unique()->values()->all();
        $matters = $matterIds !== [] ? Matter::on($db)->where('tenantId', $tenantId)->whereIn('id', $matterIds)->get(['id', 'title', 'cnjNumber', 'recordNumber'])->keyBy('id') : collect();
        $consultationIds = $rows->pluck('consultationId')->filter()->unique()->values()->all();
        $consultations = $consultationIds !== [] ? Consultation::on($db)->where('tenantId', $tenantId)->whereIn('id', $consultationIds)->pluck('subject', 'id')->all() : [];
        $entries = [];
        foreach ($rows as $a) {
            $matter = $a->matterId && $matters->has($a->matterId) ? self::matterInfo($matters->get($a->matterId)) : null;
            $entries[] = [
                'meta' => (Enums::ACTIVITY_TYPE_LABEL[$a->type] ?? 'Atividade').' · venceu em '.Reports::fmtDate($a->dueDate),
                'title' => self::cnj((string) $a->title),
                'html' => self::compactRows(array_values(array_filter([
                    $matter ? ['Processo', MailTemplates::escapeHtml(self::join([$matter['cnj'], $matter['title']]))] : null,
                    ! $matter && $a->consultationId && isset($consultations[$a->consultationId]) ? ['Atendimento', MailTemplates::escapeHtml($consultations[$a->consultationId])] : null,
                ]))),
            ];
        }
        $html = MailTemplates::mailHeading("Atividades atrasadas ($total)").MailTemplates::mailEntries($entries)
            .($total > count($entries) ? self::more($total - count($entries), 'atividade atrasada', 'atividades atrasadas', 'na Agenda do Orvya') : '');
        $budget -= strlen($html);

        return ['html' => $html, 'cta' => ['label' => 'Ver atividades atrasadas']];
    }

    /**
     * Linhas de detalhe da atividade (valor em HTML), na ordem da ficha: responsável, envolvidos, prioridade, processo ou
     * atendimento, atividade principal, local, fórum, sala virtual, alerta, resultado e autor.
     *
     * @param  array<string, array<string, mixed>>  $lookups
     * @param  list<string>  $fields
     * @return list<array{0: string, 1: string}>
     */
    private static function activityRows(Activity $a, array $lookups, array $fields): array
    {
        $e = MailTemplates::escapeHtml(...);
        $names = $lookups['names'] ?? [];
        $rows = [];
        $want = array_flip($fields);
        if (isset($want['responsible'])) {
            $team = $a->responsibleTeamId ? ($lookups['teams'][$a->responsibleTeamId] ?? null) : null;
            $responsible = $team !== null ? "Equipe $team" : ($a->responsibleId ? ($names[$a->responsibleId] ?? null) : null);
            if ($responsible !== null) {
                $rows[] = ['Responsável', $e($responsible)];
            }
        }
        if (isset($want['participants'])) {
            $participants = array_values(array_filter(array_map(static fn ($id) => $names[$id] ?? null, (array) ($a->getAttribute('participantIds') ?? []))));
            if ($participants !== []) {
                $rows[] = ['Envolvidos', $e(implode(', ', $participants))];
            }
        }
        if (isset($want['priority']) && (int) $a->priority > 0) {
            $rows[] = ['Prioridade', $e(Enums::PRIORITY_LABEL[(int) $a->priority] ?? (string) $a->priority)];
        }
        if (isset($want['link'])) {
            $matter = $a->matterId ? ($lookups['matters'][$a->matterId] ?? null) : null;
            $consultation = $a->consultationId ? ($lookups['consultations'][$a->consultationId] ?? null) : null;
            if ($matter) {
                $rows[] = ['Processo', $e(self::join([$matter['cnj'], $matter['title']]))];
            }
            if ($consultation !== null) {
                $rows[] = ['Atendimento', $e($consultation)];
            }
        }
        if (isset($want['parent']) && $a->parentActivityId && isset($lookups['parents'][$a->parentActivityId])) {
            $parent = $lookups['parents'][$a->parentActivityId];
            $rows[] = ['Atividade principal', $e((Enums::ACTIVITY_TYPE_LABEL[$parent['type']] ?? 'Atividade').': '.self::cnj((string) $parent['title']))];
        }
        if (isset($want['place'])) {
            $place = self::join([Js::truthy($a->location) ? (string) $a->location : null, $a->modality ? (Enums::MODALITY_LABEL[$a->modality] ?? null) : null]);
            if ($place) {
                $rows[] = ['Local', $e($place)];
            }
            $court = implode(' — ', array_filter([(string) $a->courthouse, (string) $a->courtRoom], Js::truthy(...)));
            if ($court !== '') {
                $rows[] = ['Fórum', $e($court)];
            }
            if (Js::truthy($a->meetingUrl)) {
                $url = (string) $a->meetingUrl;
                $safe = in_array(parse_url($url, PHP_URL_SCHEME), ['http', 'https'], true) && ! preg_match('/[\s"<>]/', $url);
                $t = MailTemplates::theme();
                $rows[] = ['Sala virtual', $safe ? '<a href="'.$e($url).'" style="color:'.$t['link'].';font-weight:600;text-decoration:underline;word-break:break-all;overflow-wrap:anywhere">Acessar sala virtual</a>' : $e($url)];
            }
        }
        if (isset($want['alert']) && $a->alertAmount) {
            $rows[] = ['Alerta', $e($a->alertAmount.' '.($a->alertUnit === 'HOURS' ? 'hora(s)' : 'dia(s)').' antes')];
        }
        if (isset($want['result']) && Js::truthy($a->completionResult) && $a->status !== 'OPEN') {
            $rows[] = [$a->status === 'CANCELED' ? 'Motivo' : 'Resultado', $e((string) $a->completionResult)];
        }
        if (isset($want['createdBy']) && isset($names[$a->createdById])) {
            $rows[] = ['Criado por', $e($names[$a->createdById])];
        }

        return $rows;
    }

    /** Detalhes curtos dentro de um registro: rótulo em Grafite e valor em Marinho, uma linha cada. @param list<array{0: string, 1: string}> $rows */
    private static function compactRows(array $rows): string
    {
        $t = MailTemplates::theme();
        $html = '';
        foreach ($rows as [$label, $value]) {
            $html .= '<p style="margin:0 0 6px;font-size:13px;line-height:20px;color:'.$t['muted'].'">'.MailTemplates::escapeHtml($label).': <span style="color:'.$t['text'].';font-weight:500">'.$value.'</span></p>';
        }

        return $html;
    }

    /**
     * Título (o primeiro trecho em negrito, quando abre o texto), corpo e "Movimentado por", como a lista de andamentos
     * da ficha do processo.
     *
     * @return array{title: string|null, body: string, by: string|null}
     */
    public static function parseMovement(string $html): array
    {
        $lines = array_values(array_filter(array_map('trim', explode("\n", self::plain($html, true))), static fn (string $line) => $line !== ''));
        $by = null;
        if ($lines !== [] && preg_match('/^movimentado por:\s*(.+)$/iu', $lines[count($lines) - 1], $match)) {
            $by = trim($match[1]);
            array_pop($lines);
        }
        $strong = preg_match('~<(strong|b)\b[^>]*>([\s\S]*?)</\1\s*>~i', $html, $found) ? trim(self::plain($found[2], true)) : '';
        $title = $strong !== '' && ($lines[0] ?? null) === $strong ? array_shift($lines) : null;

        return ['title' => $title, 'body' => implode("\n", $lines), 'by' => $by];
    }

    /**
     * HTML do tribunal ou de uma importação em texto, com as quebras de linha da tela. Publicações em texto puro ficam
     * como vieram, como na tela de Publicações.
     */
    private static function plain(string $value, bool $html): string
    {
        if ($html || preg_match('~</?(?:p|div|span|br|table|td|tr|ul|ol|li|h[1-6]|script|style)\b~i', $value)) {
            $value = (string) preg_replace('~<(script|style|template)\b[^>]*>[\s\S]*?</\1\s*>~i', '', $value);
            $value = (string) preg_replace('~<br\s*/?>~i', "\n", $value);
            $value = (string) preg_replace('~</(?:p|div|tr|li|h[1-6])\s*>~i', "\n", $value);
            $value = html_entity_decode(strip_tags($value), ENT_QUOTES | ENT_HTML5, 'UTF-8');
        }

        return MailTemplates::normalizeText($value);
    }

    private static function description(Activity $a): string
    {
        $text = (string) $a->description;

        // Registro guarda HTML do editor; as demais atividades, o texto do campo Observações.
        return $a->type === 'RECORD' ? self::plain($text, true) : MailTemplates::normalizeText($text);
    }

    /**
     * Texto que cabe no que resta do e-mail, cortado no fim de uma palavra.
     *
     * @return array{0: string, 1: bool} texto e se houve corte
     */
    private static function fit(string $text, int $budget): array
    {
        // Margem para a marcação, o trecho do "Ver mais" e o escape do HTML.
        $max = max(0, (int) (($budget - 1_200) / 1.15));
        if (strlen($text) <= $max) {
            return [$text, false];
        }
        $cut = mb_strcut($text, 0, $max, 'UTF-8');
        $space = max((int) mb_strrpos($cut, ' '), (int) mb_strrpos($cut, "\n"));
        if ($space > mb_strlen($cut) * 0.8) {
            $cut = mb_substr($cut, 0, $space);
        }

        return [rtrim($cut, " \n\t,;:").'…', true];
    }

    private static function more(int $count, string $one, string $many, string $where): string
    {
        $t = MailTemplates::theme();
        $text = $count === 1 ? "Mais 1 $one não coube neste e-mail. Veja $where." : "Mais $count $many não couberam neste e-mail. Veja $where.";

        return '<p style="margin:16px 0 0;font-size:14px;line-height:22px;color:'.$t['muted'].'">'.MailTemplates::escapeHtml($text).'</p>';
    }

    private static function memberCtx(object $member, string $tenantId, string $db): MemberCtx
    {
        return MemberCtx::from($member, TeamMember::on($db)->where('tenantId', $tenantId)->where('userId', data_get($member, 'userId'))->pluck('teamId')->all());
    }

    /** @return array{id: string, title: string, cnj: string|null, record: string|null} */
    private static function matterInfo(Matter $m): array
    {
        return [
            'id' => $m->id,
            'title' => (string) $m->title,
            'cnj' => Js::truthy($m->cnjNumber) ? Validators::formatCnj($m->cnjNumber) : null,
            'record' => $m->recordNumber !== null ? Matters::formatMatterRecordNumber((int) $m->recordNumber) : null,
        ];
    }

    /** Dia e horário como na Agenda (`whenLabel`), no horário de Brasília. */
    private static function activityWhen(Activity $a): string
    {
        $day = $a->dueDate ? Reports::fmtDate($a->dueDate) : ($a->startAt ? self::local($a->startAt)->format('d/m/Y') : '');
        if ($day === '') {
            return 'Sem data';
        }
        if ($a->startAt && ! $a->allDay) {
            return "$day às ".self::time($a->startAt).($a->endAt ? ' – '.self::time($a->endAt) : '').' (horário de Brasília)';
        }

        return $day;
    }

    private static function status(Activity $a): string
    {
        if ($a->status === 'OPEN' && $a->dueDate && $a->dueDate->format('Y-m-d') < ActivityUtils::spToday()) {
            return 'Atrasada';
        }

        return Enums::ACTIVITY_STATUS_LABEL[$a->status] ?? (string) $a->status;
    }

    private static function local(DateTimeInterface $at, string $zone = self::ZONE): Carbon
    {
        return Carbon::instance($at)->setTimezone($zone);
    }

    private static function time(DateTimeInterface $at, string $zone = self::ZONE): string
    {
        return self::local($at, $zone)->format('H:i');
    }

    private static function dateTime(DateTimeInterface $at, string $zone = self::ZONE): string
    {
        $local = self::local($at, $zone);

        return $local->format('d/m/Y').' às '.$local->format('H:i');
    }

    /** Andamento sem horário informado pelo tribunal chega à meia-noite: só o dia, como na ficha. */
    private static function movementWhen(?DateTimeInterface $at): ?string
    {
        if (! $at) {
            return null;
        }
        $local = self::local($at);

        return $local->format('H:i') === '00:00' ? $local->format('d/m/Y') : $local->format('d/m/Y').' às '.$local->format('H:i');
    }

    /** Data civil gravada à meia-noite UTC sem mudar de dia; demais instantes, no dia de Brasília (o `date` do app). */
    private static function civilDate(?DateTimeInterface $at): ?string
    {
        if (! $at) {
            return null;
        }
        $utc = Carbon::instance($at)->utc();

        return $utc->format('H:i:s.u') === '00:00:00.000000' ? $utc->format('d/m/Y') : self::local($at)->format('d/m/Y');
    }

    private static function isoDate(string $date): string
    {
        return preg_match('/^(\d{4})-(\d{2})-(\d{2})/', $date, $m) ? "$m[3]/$m[2]/$m[1]" : $date;
    }

    /** Números CNJ sem máscara no título ou no texto, formatados como na tela (`formatAlertText`). */
    private static function cnj(string $text): string
    {
        return (string) preg_replace_callback('/\b\d{20}\b/', static fn (array $m) => Validators::formatCnj($m[0]), $text);
    }

    /** @param list<string|null> $parts */
    private static function join(array $parts): ?string
    {
        $parts = array_values(array_unique(array_filter(array_map(static fn ($part) => is_string($part) ? trim($part) : null, $parts), static fn ($part) => $part !== null && $part !== '')));

        return $parts !== [] ? implode(' · ', $parts) : null;
    }

    private static function oneLine(string $text): string
    {
        return trim((string) preg_replace('/\s+/u', ' ', $text));
    }

    private static function limit(string $text, int $max): string
    {
        $text = self::oneLine($text);
        if (mb_strlen($text) <= $max) {
            return $text;
        }
        $cut = mb_substr($text, 0, $max - 1);
        $space = (int) mb_strrpos($cut, ' ');

        return self::trimEnd($space > $max * 0.6 ? mb_substr($cut, 0, $space) : $cut).'…';
    }

    /** Pontuação e espaços no fim, com `/u`: o `rtrim` com travessão ou ponto médio cortaria bytes de letras como "Ó" e "À". */
    private static function trimEnd(string $text): string
    {
        return (string) preg_replace('/[\s,;:.·–—-]+$/u', '', $text);
    }

    /** Destino do aviso dentro do aplicativo (`/app/...`), como o clique na notificação. */
    private static function link(mixed $link): ?string
    {
        return is_string($link) && str_starts_with($link, '/app/') && ! preg_match('/[\s"<>\\\\]/', $link) ? $link : null;
    }

    private static function url(?string $path): string
    {
        return rtrim((string) config('orvya.app_url'), '/').($path ?? '/app/alerts');
    }
}
