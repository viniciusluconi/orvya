<?php

namespace App\Modules\Ical;

use App\Core\Context\MemberCtx;
use App\Core\Errors\Errors;
use App\Core\Shared\Enums;
use App\Core\Support\Js;
use App\Core\Support\Reports;
use App\Models\Activity;
use App\Models\Membership;
use App\Models\TeamMember;
use App\Models\UserPreference;
use App\Modules\Activities\ActivityUtils;
use Illuminate\Support\Carbon;

/** Feed iCal por usuário: eventos, audiências e prazos em que é responsável ou envolvido (lógica de ical.controller.ts). */
class IcalService
{
    /**
     * CR isolado também encerra a linha para vários leitores de calendário: sem escapá-lo, um título com
     * `\rURL:...` injetaria propriedades no feed de outro usuário. Demais controles C0 são descartados.
     */
    private static function esc(string $s): string
    {
        $s = str_replace(['\\', ';', ','], ['\\\\', '\\;', '\\,'], $s);
        $s = (string) preg_replace('/\r\n|\r|\n/', '\\n', $s);

        return (string) preg_replace('/[\x00-\x08\x0b-\x1f\x7f]/', '', $s);
    }

    private static function utc(Carbon $d): string
    {
        return $d->copy()->utc()->format('Ymd\THis\Z');
    }

    private static function dateVal(Carbon $d): string
    {
        return $d->copy()->utc()->format('Ymd');
    }

    /** Dobra linhas em 75 octetos (RFC 5545 §3.1). */
    private static function fold(string $line): string
    {
        if (strlen($line) <= 75) {
            return $line;
        }
        $parts = [];
        $cur = '';
        foreach (mb_str_split($line, 1, 'UTF-8') as $ch) {
            if (strlen($cur.$ch) > ($parts !== [] ? 74 : 75)) {
                $parts[] = $cur;
                $cur = '';
            }
            $cur .= $ch;
        }
        $parts[] = $cur;

        return implode("\r\n ", $parts);
    }

    public function feed(string $token): string
    {
        $pref = UserPreference::admin()->where('icalToken', $token)->with('user:id,name,isActive')->first();
        if (! $pref || ! $pref->user->isActive) {
            throw Errors::notFound();
        }
        $userId = $pref->userId;
        $memberships = Membership::admin()->where('userId', $userId)->where('status', 'ACTIVE')->where('isCustomerPortal', false)
            ->whereHas('tenant', static fn ($t) => $t->whereNull('deletedAt'))->with('tenant:id,status,trialEndsAt')->get();
        $teams = TeamMember::admin()->where('userId', $userId)->whereIn('tenantId', $memberships->pluck('tenantId')->all())->get(['tenantId', 'teamId']);
        $now = Carbon::now();
        $scopes = $memberships
            ->filter(static fn ($m) => $m->isAdmin || ! (in_array($m->tenant->status, ['SUSPENDED', 'CANCELED'], true) || ($m->tenant->status === 'TRIAL' && $m->tenant->trialEndsAt && $m->tenant->trialEndsAt->lt($now))))
            ->map(static fn ($m) => ['tenantId' => $m->tenantId, 'member' => new MemberCtx($userId, $m->profile, $m->isAdmin, $m->canAccessFinancial, $m->canAccessHonoraries, $teams->where('tenantId', $m->tenantId)->pluck('teamId')->values()->all())])
            ->values()->all();
        $from = $now->copy()->subMilliseconds(90 * 86400000);
        $to = $now->copy()->addMilliseconds(400 * 86400000);
        $fromDate = ActivityUtils::pureDate($from->format('Y-m-d'));
        $toDate = ActivityUtils::pureDate($to->format('Y-m-d'));
        $rows = $scopes !== []
            ? Activity::admin()
                ->where(static function ($or) use ($scopes) {
                    foreach ($scopes as $scope) {
                        $or->orWhere(static fn ($w) => $w->where('tenantId', $scope['tenantId'])->where(ActivityUtils::visibleActivityWhere($scope['member'])));
                    }
                })
                ->where(static fn ($or) => $or->where(static fn ($w) => $w->where('dueDate', '>=', $fromDate)->where('dueDate', '<=', $toDate))->orWhere(static fn ($w) => $w->where('startAt', '>=', $from)->where('startAt', '<=', $to)))
                ->whereNull('deletedAt')->where('status', '!=', 'CANCELED')->whereIn('type', ['EVENT', 'HEARING', 'DEADLINE'])
                ->where(static fn ($or) => $or->where(ActivityUtils::responsibleWhere([$userId]))->orWhereHas('participants', static fn ($p) => $p->where('userId', $userId)))
                ->with('matter:id,title')->orderBy('dueDate')->limit(5000)->get()
            : collect();
        $host = (string) parse_url((string) config('orvya.app_url'), PHP_URL_HOST);
        $stamp = self::utc($now);
        $lines = ['BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//Orvya//Agenda//PT-BR', 'CALSCALE:GREGORIAN', 'METHOD:PUBLISH', 'X-WR-CALNAME:'.self::esc("Orvya — {$pref->user->name}"), 'X-WR-TIMEZONE:America/Sao_Paulo'];
        foreach ($rows as $a) {
            $label = Enums::ACTIVITY_TYPE_LABEL[$a->type];
            array_push($lines, 'BEGIN:VEVENT', "UID:{$a->id}@$host", "DTSTAMP:$stamp", 'LAST-MODIFIED:'.self::utc($a->updatedAt));
            if ($a->startAt && ! $a->allDay) {
                $end = $a->endAt && $a->endAt->gt($a->startAt) ? $a->endAt : $a->startAt->copy()->addHour();
                array_push($lines, 'DTSTART:'.self::utc($a->startAt), 'DTEND:'.self::utc($end));
            } else {
                $d = $a->dueDate ?? $a->startAt;
                array_push($lines, 'DTSTART;VALUE=DATE:'.self::dateVal($d), 'DTEND;VALUE=DATE:'.self::dateVal($d->copy()->addDay()));
            }
            $lines[] = 'SUMMARY:'.self::esc("[$label] {$a->title}");
            $desc = implode("\n", array_filter([
                $a->matter?->title ? "Processo/caso: {$a->matter->title}" : '',
                $a->modality ? 'Modalidade: '.(Enums::MODALITY_LABEL[$a->modality] ?? $a->modality) : '',
                $a->courthouse ? "Fórum: {$a->courthouse}".($a->courtRoom ? " — {$a->courtRoom}" : '') : '',
                $a->meetingUrl ? "Sala virtual: {$a->meetingUrl}" : '',
                Reports::htmlToText($a->description),
            ], Js::truthy(...)));
            if ($desc !== '') {
                $lines[] = 'DESCRIPTION:'.self::esc($desc);
            }
            if ($a->location) {
                $lines[] = 'LOCATION:'.self::esc($a->location);
            }
            if ($a->meetingUrl) {
                $lines[] = 'URL:'.self::esc($a->meetingUrl);
            }
            array_push($lines, 'STATUS:CONFIRMED', 'CATEGORIES:'.self::esc($label), 'END:VEVENT');
        }
        $lines[] = 'END:VCALENDAR';

        return implode("\r\n", array_map(self::fold(...), $lines))."\r\n";
    }
}
