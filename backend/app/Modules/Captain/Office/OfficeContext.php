<?php

namespace App\Modules\Captain\Office;

use App\Core\Errors\Errors;
use App\Core\Shared\Matters;
use App\Core\Shared\Validators;
use App\Core\Support\Js;
use App\Models\Activity;
use App\Models\Court;
use App\Models\Matter;
use App\Models\MatterParty;
use App\Models\Movement;
use App\Models\Publication;
use App\Models\StakeholderRole;
use App\Modules\Activities\ActivityUtils;
use App\Modules\Publications\PublicationRules;
use Illuminate\Support\Carbon;

/**
 * Dados que o Assistente lê de publicações e processos (porte de `AiAnalysisContext`, removido em 01/12/2026): o texto
 * vai cortado nos tetos de caracteres, com o aviso do corte, e nunca entra processo em segredo de justiça.
 */
final class OfficeContext
{
    public const TZ = 'America/Sao_Paulo';

    public const MAX_PUBLICATION_CHARS = 60000;

    public const MAX_SUMMARY_MOVEMENTS = 200;

    public const MAX_SUMMARY_MOVEMENT_CHARS = 4000;

    public const MAX_SUMMARY_CHARS = 120000;

    public const MAX_SUMMARY_PUBLICATIONS = 20;

    public const MAX_SUMMARY_PUBLICATION_CHARS = 30000;

    public const SECRECY = 'Processo em segredo de justiça: o Assistente fica desligado para ele e para as publicações e andamentos dele.';

    /** Recusa o processo em segredo de justiça. */
    public static function guard(?string $matterId): void
    {
        if (Js::truthy($matterId) && Matter::query()->where('id', $matterId)->value('judicialSecrecy')) {
            throw Errors::rule('CAPTAIN_SECRECY', self::SECRECY);
        }
    }

    /** Dia de um instante (andamento, publicação, alteração) em Brasília. Para coluna `date`, use {@see day()}. */
    public static function date(?Carbon $d): string
    {
        return $d ? $d->copy()->setTimezone(self::TZ)->format('d/m/Y') : 'sem data';
    }

    /**
     * Data pura (coluna `date`: vencimento, nascimento, distribuição), gravada como meia-noite UTC: o dia gravado, sem
     * passar pelo fuso. Pelo fuso de Brasília, ela voltaria um dia (o vencimento de 15/12 sairia 14/12).
     */
    public static function day(?Carbon $d): string
    {
        return $d ? $d->copy()->utc()->format('d/m/Y') : 'sem data';
    }

    /** Dia da atividade (AAAA-MM-DD): o vencimento gravado ou, sem ele, o dia do início em Brasília. */
    public static function activityDay(Activity $a): ?string
    {
        return ActivityUtils::isoOf($a->dueDate) ?? $a->startAt?->copy()->setTimezone(self::TZ)->format('Y-m-d');
    }

    /**
     * Quando é a atividade, como a pessoa lê: "15/12/2026" no prazo e na tarefa; "15/12/2026 14:00" na audiência e no
     * evento, com "às 15:00" quando o término é no mesmo dia; "15/12/2026 (dia inteiro)" no evento sem hora.
     */
    public static function activityWhen(Activity $a): string
    {
        if (! in_array($a->type, ['HEARING', 'EVENT'], true) || $a->startAt === null) {
            $day = self::activityDay($a);

            return $day !== null ? Carbon::parse($day)->format('d/m/Y') : 'sem data';
        }
        $start = $a->startAt->copy()->setTimezone(self::TZ);
        if ($a->allDay) {
            return self::allDay($start, $a->endAt?->copy()->setTimezone(self::TZ));
        }
        $text = $start->format('d/m/Y H:i');
        $end = $a->endAt?->copy()->setTimezone(self::TZ);
        if ($end !== null && $end->gt($start)) {
            $text .= $end->isSameDay($start) ? ' às '.$end->format('H:i') : ' até '.$end->format('d/m/Y H:i');
        }

        return $text;
    }

    /** "15/12/2026 (dia inteiro)" ou, com mais de um dia, "15/12/2026 a 18/12/2026 (dia inteiro)". */
    public static function allDay(Carbon $start, ?Carbon $end): string
    {
        return $start->format('d/m/Y').($end !== null && $end->gt($start) && ! $end->isSameDay($start) ? ' a '.$end->format('d/m/Y') : '').' (dia inteiro)';
    }

    /** Distância de um dia (AAAA-MM-DD) até hoje, em Brasília: "hoje", "amanhã", "ontem", "em 3 dias", "há 2 dias". */
    public static function relativeDay(?string $day): ?string
    {
        if ($day === null || preg_match('/^\d{4}-\d{2}-\d{2}$/', $day) !== 1) {
            return null;
        }
        $diff = (int) round(Carbon::parse(ActivityUtils::spToday())->diffInDays(Carbon::parse($day), false));

        return match (true) {
            $diff === 0 => 'hoje',
            $diff === 1 => 'amanhã',
            $diff === -1 => 'ontem',
            $diff > 1 => "em $diff dias",
            default => 'há '.abs($diff).' dias',
        };
    }

    public static function today(): string
    {
        return 'Hoje é '.Carbon::now(self::TZ)->format('d/m/Y').'.';
    }

    /** @param list<string> $notes */
    public static function clip(string $text, int $max, string $what, array &$notes): string
    {
        if (mb_strlen($text) <= $max) {
            return $text;
        }
        $notes[] = "O texto d$what passou de $max caracteres e foi cortado.";

        return mb_substr($text, 0, $max).' [cortado]';
    }

    /**
     * O marco de `calcular_prazo` para a data da publicação: a do DJEN é a da disponibilização (a publicação é o dia útil
     * seguinte); a importada, a da própria publicação.
     *
     * @return 'disponibilizacao'|'publicacao'
     */
    public static function publicationMark(Publication $p): string
    {
        return $p->source === 'DJEN' ? 'disponibilizacao' : 'publicacao';
    }

    /**
     * O marco dos andamentos que vieram de publicação, pelo id do andamento; os outros ficam de fora.
     *
     * @param  iterable<Movement>  $movements
     * @return array<string, 'disponibilizacao'|'publicacao'>
     */
    public static function movementMarks(iterable $movements): array
    {
        $keys = [];
        foreach ($movements as $mv) {
            if ($mv->source === 'PUBLICATION' && str_starts_with((string) $mv->sourceKey, 'publication:')) {
                $keys[$mv->id] = substr((string) $mv->sourceKey, strlen('publication:'));
            }
        }
        $publications = $keys === [] ? collect() : Publication::query()->whereIn('id', array_values($keys))->get(['id', 'source'])->keyBy('id');

        return array_map(static fn (string $id) => self::publicationMark($publications[$id]), array_filter($keys, static fn (string $id) => isset($publications[$id])));
    }

    /**
     * @param  list<string>  $notes
     * @return list<string>
     */
    public static function publicationLines(Publication $p, array &$notes): array
    {
        $text = self::clip(PublicationRules::stripHtml($p->content), self::MAX_PUBLICATION_CHARS, 'a publicação', $notes);
        $fromPublication = self::publicationMark($p) === 'publicacao';

        return [
            '<publicacao>',
            'Data: '.self::date($p->publishedAt).($fromPublication ? ' (data da publicação, informada na importação)' : ' (data de disponibilização no DJEN; a publicação é o 1º dia útil seguinte)'),
            'Diário ou tribunal: '.($p->journal ?: 'não informado'),
            'Número do processo: '.(Js::truthy($p->cnjNumber) ? Validators::formatCnj((string) $p->cnjNumber) : 'não informado'),
            'Texto:',
            $text,
            '</publicacao>',
        ];
    }

    /**
     * Cadastro do processo. Com $names, as partes vão com o nome; sem, só o papel do cliente do escritório.
     *
     * @return list<string>
     */
    public static function matterLines(Matter $m, bool $names): array
    {
        $parties = MatterParty::query()->where('matterId', $m->id)->with('contact:id,name')->get();
        $roleIds = $parties->pluck('roleId')->filter(Js::truthy(...))->values()->all();
        $roles = $roleIds !== [] ? StakeholderRole::query()->whereIn('id', $roleIds)->get()->keyBy('id') : collect();
        $courtRow = Js::truthy($m->courtId) ? Court::admin()->find($m->courtId) : null;
        $pole = static fn (?string $p) => match ($p) {
            'ACTIVE' => 'polo ativo', 'PASSIVE' => 'polo passivo', 'THIRD' => 'terceiro', default => 'polo não informado',
        };
        $court = implode(', ', array_filter([$m->courtDivision, $m->courtForum, $m->courtBranch, $courtRow?->code], Js::truthy(...)));
        $lines = array_values(array_filter([
            'Título: '.$m->title,
            'Tipo: '.($m->type === 'CASE' ? 'caso (sem processo judicial)' : 'processo judicial').'; situação: '.($m->status === 'CLOSED' ? 'encerrado' : 'ativo'),
            Js::truthy($m->cnjNumber) ? 'Número CNJ: '.Validators::formatCnj((string) $m->cnjNumber) : null,
            Js::truthy($m->actionType) ? 'Ação: '.$m->actionType : null,
            Js::truthy($m->subject) ? 'Assunto: '.$m->subject : null,
            $court !== '' ? 'Juízo: '.$court : null,
            Js::truthy($m->instance) ? 'Instância: '.$m->instance : null,
            $names && $m->distributedAt ? 'Distribuído em: '.self::day($m->distributedAt) : null,
            $names && $m->claimValue !== null ? 'Valor da causa: R$ '.number_format((float) $m->claimValue, 2, ',', '.') : null,
        ]));
        $people = [];
        foreach ($parties as $p) {
            /** @var MatterParty $p */
            $role = Js::truthy($p->roleId) ? $roles->get($p->roleId) : null;
            $side = $pole($p->pole ?? Matters::matterPartyPole($role?->name));
            if ($names) {
                $people[] = '- '.($p->contact?->name ?? 'Parte').' ('.implode(', ', array_filter([$role?->name, $side, $p->isClient ? 'cliente do escritório' : null])).')';
            } elseif ($p->isClient) {
                $people[] = '- Cliente do escritório: '.implode(', ', array_filter([$role?->name, $side]));
            }
        }
        if ($people !== []) {
            $lines = [...$lines, $names ? 'Partes:' : 'Papel do cliente:', ...$people];
        }

        return $lines;
    }

    /**
     * Andamentos do mais recente ao mais antigo, até o limite de itens e de caracteres.
     *
     * @param  list<string>  $notes
     * @return list<string>
     */
    public static function movementLines(Matter $m, int $limit, int $itemChars, int $totalChars, array &$notes): array
    {
        $total = Movement::query()->where('matterId', $m->id)->count();
        $rows = Movement::query()->where('matterId', $m->id)->orderByDesc('occurredAt')->orderByDesc('createdAt')->orderByDesc('id')
            ->limit($limit)->get(['id', 'occurredAt', 'contentHtml', 'source', 'sourceKey']);
        $marks = self::movementMarks($rows);
        $used = 0;
        $items = [];
        foreach ($rows as $mv) {
            $text = PublicationRules::stripHtml((string) $mv->contentHtml);
            if (mb_strlen($text) > $itemChars) {
                $text = mb_substr($text, 0, $itemChars).' [cortado]';
            }
            if ($used + mb_strlen($text) > $totalChars) {
                break;
            }
            $used += mb_strlen($text);
            $origin = match ($mv->source) {
                'AUTOMATIC' => 'tribunal', 'PUBLICATION' => ($marks[$mv->id] ?? null) === 'disponibilizacao' ? 'publicação, data de disponibilização' : 'publicação', default => 'escritório',
            };
            $items[] = '['.self::date($mv->occurredAt)."] ($origin) $text";
        }
        if (count($items) < $total) {
            $notes[] = "O processo tem $total andamentos: o Assistente considerou os ".count($items).' mais recentes.';
        }

        return ["<andamentos total=\"$total\" enviados=\"".count($items).'">', ...($items ?: ['Nenhum andamento cadastrado.']), '</andamentos>'];
    }

    /**
     * Publicações do processo, das mais recentes, até o limite de itens e de caracteres.
     *
     * @param  list<string>  $notes
     * @return list<string>
     */
    public static function matterPublicationLines(Matter $m, int $limit, int $itemChars, int $totalChars, array &$notes): array
    {
        $total = Publication::query()->where('matterId', $m->id)->where('status', '!=', 'EXCLUDED')->count();
        $rows = Publication::query()->where('matterId', $m->id)->where('status', '!=', 'EXCLUDED')->orderByDesc('publishedAt')
            ->limit($limit)->get(['id', 'source', 'publishedAt', 'content', 'journal']);
        $used = 0;
        $items = [];
        foreach ($rows as $p) {
            $text = PublicationRules::stripHtml($p->content);
            $text = mb_strlen($text) > $itemChars ? mb_substr($text, 0, $itemChars).' [cortado]' : $text;
            if ($used + mb_strlen($text) > $totalChars) {
                break;
            }
            $used += mb_strlen($text);
            $items[] = '['.(self::publicationMark($p) === 'disponibilizacao' ? 'disponibilizada em ' : '').self::date($p->publishedAt).'] '.($p->journal ? "({$p->journal}) " : '').$text;
        }
        if (count($items) < $total) {
            $notes[] = "O processo tem $total publicações: o Assistente considerou as ".count($items).' mais recentes.';
        }

        return ["<publicacoes total=\"$total\" enviadas=\"".count($items).'">', ...($items ?: ['Nenhuma publicação vinculada.']), '</publicacoes>'];
    }
}
