<?php

namespace App\Modules\Contacts;

use App\Core\Services\MailTemplates;
use App\Core\Shared\Enums;
use App\Core\Shared\Validators;
use App\Core\Support\Reports;
use App\Modules\Alerts\AlertMail;
use DateTimeInterface;
use Illuminate\Support\Carbon;

/**
 * Os e-mails dos avisos ao cliente (aba Notificações do contato): andamentos dos processos, audiências agendadas e
 * faturas emitidas. Vão para quem não tem conta no Orvya, em nome do escritório: o rodapé leva o descadastro em um
 * clique e manda falar com o escritório, não com o suporte do Orvya. Recebe arrays simples, para a prévia usar os
 * mesmos métodos sem banco.
 */
final class ContactNotificationMail
{
    /** O que cada cadastro envia, no fim da frase "cadastrou este e-mail para receber ...". */
    public const LABEL = [
        'MOVEMENTS' => 'os andamentos dos seus processos',
        'HEARINGS' => 'as audiências agendadas nos seus processos',
        'BILLS' => 'as faturas emitidas em seu nome',
    ];

    /** Teto do HTML dos andamentos (provedores cortam e-mails grandes demais); o que passar vira "mais N". */
    private const BUDGET = 80_000;

    private const MIN_ENTRY_BYTES = 1_500;

    private const MAX_ITEMS = 30;

    private const ZONE = 'America/Sao_Paulo';

    /**
     * Andamentos agrupados por processo, do processo com o andamento mais recente; dentro de cada um, do mais recente.
     *
     * @param  array{name: string, email?: string|null, phone?: string|null}  $office
     * @param  array{name: string}  $contact
     * @param  list<array{matter: array{title: string, cnj?: string|null}, movements: list<array{occurredAt: DateTimeInterface|string, contentHtml: string, instance?: string|null}>}>  $groups
     * @return array{subject: string, html: string}
     */
    public static function movements(array $office, array $contact, array $groups, int $total): array
    {
        $html = self::greeting($contact).self::p(($total === 1 ? 'Há 1 andamento novo' : "Há $total andamentos novos").' nos seus processos acompanhados pelo escritório '.$office['name'].'.');
        $budget = self::BUDGET;
        $shown = 0;
        foreach ($groups as $group) {
            $entries = [];
            foreach ($group['movements'] as $m) {
                if ($shown >= self::MAX_ITEMS || $budget < self::MIN_ENTRY_BYTES) {
                    break;
                }
                $parsed = AlertMail::parseMovement($m['contentHtml']);
                [$text, $cut] = self::fit($parsed['body'], $budget);
                $entry = [
                    'meta' => self::join([self::movementWhen($m['occurredAt']), $m['instance'] ?? null]),
                    'title' => $parsed['title'] !== null ? self::cnj($parsed['title']) : null,
                    'text' => self::cnj($text),
                    'footer' => $cut ? ['Texto resumido por ser longo demais para o e-mail. Peça a íntegra ao escritório.'] : [],
                ];
                $budget -= strlen(MailTemplates::mailEntries([$entry]));
                $entries[] = $entry;
                $shown++;
            }
            if ($entries === []) {
                break;
            }
            $html .= MailTemplates::mailHeading($group['matter']['title']);
            if (! empty($group['matter']['cnj'])) {
                $html .= self::muted('Processo '.$group['matter']['cnj']);
            }
            $html .= MailTemplates::mailEntries($entries);
        }
        $omitted = $total - $shown;
        if ($omitted > 0) {
            $html .= self::muted(($omitted === 1 ? 'Mais 1 andamento não coube' : "Mais $omitted andamentos não couberam").' neste e-mail. Peça os detalhes ao escritório.', '16px 0 0');
        }
        $subject = $office['name'].': '.($total === 1 ? '1 andamento novo' : "$total andamentos novos").' nos seus processos';

        return ['subject' => $subject, 'html' => self::layout('MOVEMENTS', $office, $total === 1 ? 'Andamento novo no seu processo' : 'Andamentos novos nos seus processos', $html, $subject)];
    }

    /**
     * @param  array{name: string, email?: string|null, phone?: string|null}  $office
     * @param  array{name: string}  $contact
     * @param  list<array{title: string, startAt?: DateTimeInterface|string|null, dueDate?: DateTimeInterface|string|null, allDay?: bool, location?: string|null, modality?: string|null, meetingUrl?: string|null, matter?: array{title: string, cnj?: string|null}|null, change?: 'RESCHEDULED'|'UPDATED'|null}>  $hearings
     * @return array{subject: string, html: string}
     */
    public static function hearings(array $office, array $contact, array $hearings): array
    {
        $n = count($hearings);
        $changed = count(array_filter($hearings, static fn ($h) => ($h['change'] ?? null) !== null));
        $first = $hearings[0] ?? null;
        $change = $n === 1 ? ($first['change'] ?? null) : null;
        $html = self::greeting($contact).self::p('O escritório '.$office['name'].match (true) {
            $change === 'RESCHEDULED' => ' remarcou uma audiência de um dos seus processos.',
            $change === 'UPDATED' => ' atualizou o local ou o link de uma audiência de um dos seus processos.',
            $n === 1 => ' agendou uma audiência em um dos seus processos.',
            $changed > 0 => " agendou ou atualizou $n audiências nos seus processos.",
            default => " agendou $n audiências nos seus processos.",
        });
        foreach ($hearings as $h) {
            $html .= MailTemplates::mailHeading($h['title']);
            $rows = [['Data', MailTemplates::escapeHtml(self::hearingWhen($h))]];
            if ($n > 1 && ($h['change'] ?? null) !== null) {
                $rows[] = ['Mudança', $h['change'] === 'RESCHEDULED' ? 'Audiência remarcada' : 'Local ou link atualizado'];
            }
            if (! empty($h['matter'])) {
                // O número CNJ na linha de baixo, inteiro (não quebra no hífen ao lado do nome).
                $cnj = $h['matter']['cnj'] ?? null;
                $rows[] = ['Processo', MailTemplates::escapeHtml($h['matter']['title']).($cnj ? '<br><span style="white-space:nowrap">'.MailTemplates::escapeHtml($cnj).'</span>' : '')];
            }
            if (! empty($h['modality']) && $h['modality'] !== 'NAO_SE_APLICA') {
                $rows[] = ['Modalidade', MailTemplates::escapeHtml(Enums::MODALITY_LABEL[$h['modality']] ?? $h['modality'])];
            }
            if (! empty($h['location'])) {
                $rows[] = ['Local', MailTemplates::escapeHtml($h['location'])];
            }
            $room = self::httpUrl($h['meetingUrl'] ?? null);
            if ($room !== null) {
                $rows[] = ['Sala virtual', self::link($room)];
            }
            $html .= MailTemplates::mailDetailsHtml($rows);
        }
        $day = $first ? self::hearingDay($first) : '';
        [$title, $what] = match (true) {
            $change === 'RESCHEDULED' => ['Audiência remarcada', "audiência remarcada para $day"],
            $change === 'UPDATED' => ['Audiência atualizada', "audiência de $day atualizada"],
            $n === 1 => ['Audiência agendada', "audiência agendada para $day"],
            $changed > 0 => ['Audiências agendadas ou atualizadas', "$n audiências agendadas ou atualizadas"],
            default => ['Audiências agendadas', "$n audiências agendadas"],
        };
        $subject = $office['name'].': '.$what;

        return ['subject' => $subject, 'html' => self::layout('HEARINGS', $office, $title, $html, $subject)];
    }

    /**
     * @param  array{name: string, email?: string|null, phone?: string|null}  $office
     * @param  array{name: string}  $contact
     * @param  list<array{number: int|string, issueDate?: DateTimeInterface|string|null, dueDate: DateTimeInterface|string, netValue: mixed, chargeUrl?: string|null, boletoUrl?: string|null, pixPayload?: string|null, identificationField?: string|null}>  $bills
     * @return array{subject: string, html: string}
     */
    public static function bills(array $office, array $contact, array $bills): array
    {
        $n = count($bills);
        $html = self::greeting($contact).self::p($n === 1
            ? 'O escritório '.$office['name'].' emitiu uma fatura em seu nome.'
            : 'O escritório '.$office['name']." emitiu $n faturas em seu nome.");
        $cta = null;
        foreach ($bills as $b) {
            $html .= MailTemplates::mailHeading('Fatura nº '.$b['number']);
            $rows = [['Valor', MailTemplates::escapeHtml(Reports::fmtMoney($b['netValue']))], ['Vencimento', MailTemplates::escapeHtml(Reports::fmtDate($b['dueDate']))]];
            if (! empty($b['issueDate'])) {
                $rows[] = ['Emissão', MailTemplates::escapeHtml(Reports::fmtDate($b['issueDate']))];
            }
            $pay = self::httpUrl($b['chargeUrl'] ?? null) ?? self::httpUrl($b['boletoUrl'] ?? null);
            // Uma fatura: o botão do fim leva à cobrança. Várias: um link em cada uma.
            if ($pay !== null && $n === 1) {
                $cta = ['label' => 'Pagar a fatura', 'url' => $pay];
            } elseif ($pay !== null) {
                $rows[] = ['Pagamento', self::link($pay, 'Abrir a cobrança')];
            }
            if (! empty($b['identificationField'])) {
                $rows[] = ['Linha digitável', MailTemplates::escapeHtml($b['identificationField'])];
            }
            if (! empty($b['pixPayload'])) {
                $rows[] = ['Pix copia e cola', '<span style="word-break:break-all;overflow-wrap:anywhere">'.MailTemplates::escapeHtml($b['pixPayload']).'</span>'];
            }
            $html .= MailTemplates::mailDetailsHtml($rows);
        }
        $first = $bills[0] ?? null;
        $subject = $office['name'].': '.($n === 1 && $first ? 'fatura nº '.$first['number'].' emitida, com vencimento em '.Reports::fmtDate($first['dueDate']) : "$n faturas emitidas");

        return ['subject' => $subject, 'html' => self::layout('BILLS', $office, $n === 1 ? 'Fatura emitida' : 'Faturas emitidas', $html, $subject, $cta)];
    }

    /** @param array{label: string, url: string}|null $cta */
    private static function layout(string $type, array $office, string $title, string $body, string $preheader, ?array $cta = null): string
    {
        $name = $office['name'];
        $reach = self::join([$office['email'] ?? null, self::phone($office['phone'] ?? null)]);

        return MailTemplates::mailLayout($title, $body, $cta, [
            'category' => 'Avisos ao cliente',
            'preheader' => $preheader,
            'reason' => 'Você recebe este aviso porque o escritório '.$name.' cadastrou este e-mail para receber '.self::LABEL[$type].'.',
            'note' => 'Para tratar do assunto, fale com o escritório '.$name.($reach !== null ? " ($reach)" : '').'.',
            'help' => 'Este é um aviso automático do Orvya, o sistema que o escritório '.$name.' usa para acompanhar seus processos. Não responda a este e-mail.',
            'unsubscribe' => 'Parar de receber estes avisos',
        ]);
    }

    /** @param array{name: string} $contact */
    private static function greeting(array $contact): string
    {
        $name = trim($contact['name']);

        return self::p($name !== '' ? "Olá, $name." : 'Olá.');
    }

    private static function p(string $text): string
    {
        return '<p>'.MailTemplates::escapeHtml($text).'</p>';
    }

    private static function muted(string $text, string $margin = '0 0 12px'): string
    {
        return '<p style="margin:'.$margin.';font-size:14px;line-height:22px;color:'.MailTemplates::theme()['muted'].'">'.MailTemplates::escapeHtml($text).'</p>';
    }

    private static function link(string $url, ?string $label = null): string
    {
        return '<a href="'.MailTemplates::escapeHtml($url).'" style="color:'.MailTemplates::theme()['link'].';word-break:break-all;overflow-wrap:anywhere">'.MailTemplates::escapeHtml($label ?? $url).'</a>';
    }

    /** Só endereços http(s) sem usuário nem quebras viram link ou botão. */
    private static function httpUrl(?string $value): ?string
    {
        $value = trim((string) $value);
        if ($value === '' || preg_match('/[\s\r\n\t]/', $value)) {
            return null;
        }
        $parts = parse_url($value);

        return is_array($parts) && in_array(strtolower($parts['scheme'] ?? ''), ['http', 'https'], true) && ! empty($parts['host']) && ! isset($parts['user']) && ! isset($parts['pass']) ? $value : null;
    }

    /** Telefone gravado só com dígitos (10 ou 11), na máscara da tela; outro formato fica como veio. */
    private static function phone(?string $value): ?string
    {
        $digits = preg_replace('/\D/', '', (string) $value) ?? '';
        if (strlen($digits) === 11) {
            return '('.substr($digits, 0, 2).') '.substr($digits, 2, 5).'-'.substr($digits, 7);
        }
        if (strlen($digits) === 10) {
            return '('.substr($digits, 0, 2).') '.substr($digits, 2, 4).'-'.substr($digits, 6);
        }

        return trim((string) $value) !== '' ? trim((string) $value) : null;
    }

    /** @param array{startAt?: DateTimeInterface|string|null, dueDate?: DateTimeInterface|string|null, allDay?: bool} $h */
    private static function hearingWhen(array $h): string
    {
        if (! empty($h['startAt']) && empty($h['allDay'])) {
            $at = Carbon::parse($h['startAt'])->setTimezone(self::ZONE);

            return $at->format('d/m/Y').' às '.$at->format('H:i').' (horário de Brasília)';
        }

        return self::hearingDay($h);
    }

    /** @param array{startAt?: DateTimeInterface|string|null, dueDate?: DateTimeInterface|string|null} $h */
    private static function hearingDay(array $h): string
    {
        if (! empty($h['dueDate'])) {
            return Reports::fmtDate($h['dueDate']);
        }

        return ! empty($h['startAt']) ? Carbon::parse($h['startAt'])->setTimezone(self::ZONE)->format('d/m/Y') : '';
    }

    /** Andamento sem horário informado pelo tribunal chega à meia-noite: só o dia, como na ficha do processo. */
    private static function movementWhen(DateTimeInterface|string|null $at): ?string
    {
        if ($at === null || $at === '') {
            return null;
        }
        $local = Carbon::parse($at)->setTimezone(self::ZONE);

        return $local->format('H:i') === '00:00' ? $local->format('d/m/Y') : $local->format('d/m/Y').' às '.$local->format('H:i');
    }

    /**
     * Texto que cabe no que resta do e-mail, cortado no fim de uma palavra.
     *
     * @return array{0: string, 1: bool} texto e se houve corte
     */
    private static function fit(string $text, int $budget): array
    {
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

    /** Números CNJ sem máscara no título ou no texto, formatados como na tela. */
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
}
