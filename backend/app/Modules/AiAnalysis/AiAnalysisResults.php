<?php

namespace App\Modules\AiAnalysis;

use App\Core\Context\Ctx;
use App\Core\Shared\Dates;
use App\Models\AiAnalysis;
use App\Modules\Publications\PublicationRules;
use Illuminate\Support\Carbon;

/**
 * Interpretação da resposta do modelo: valida e limpa o JSON das tarefas estruturadas, calcula no código o vencimento
 * do prazo sugerido (feriados nacionais e do escritório, suspensão de 20/12 a 20/01 e a regra do DJEN, como as
 * sugestões por regra) e organiza a leitura de documento em seções com as citações (trecho e página).
 */
class AiAnalysisResults
{
    private const MAX_LIST = 8;

    private const MAX_TIMELINE = 15;

    /**
     * @param  array{blocks: list<array{text: string, citations: list<array<string, mixed>>}>, text: string, stop: ?string, usage: array<string, int>}  $res
     * @param  array<string, mixed>  $meta
     * @return array<string, mixed>
     */
    public function parse(AiAnalysis $a, array $res, array $meta): array
    {
        $notes = array_values(array_filter((array) ($meta['notes'] ?? []), 'is_string'));
        if ($a->kind === 'DOCUMENT') {
            return $this->document($res['blocks']) + ['notes' => $notes];
        }
        $data = json_decode($res['text'], true);
        if (! is_array($data)) {
            throw new AiAnalysisException('O modelo devolveu uma resposta em formato inesperado. Tente de novo.');
        }

        return match ($a->kind) {
            'PUBLICATION' => $this->publication($data, $meta),
            'MATTER_SUMMARY' => $this->matter($data),
            'MOVEMENT_CLIENT' => $this->movement($data),
        } + ['notes' => $notes];
    }

    private static function text(mixed $v, int $max = 2000): string
    {
        return is_string($v) ? mb_substr(trim($v), 0, $max) : '';
    }

    /** @return list<string> */
    private static function list(mixed $v, int $max = self::MAX_LIST): array
    {
        $out = [];
        foreach (is_array($v) ? $v : [] as $item) {
            $t = self::text($item, 600);
            if ($t !== '') {
                $out[] = $t;
            }
        }

        return array_slice($out, 0, $max);
    }

    private static function isoDate(mixed $v): ?string
    {
        if (! is_string($v) || ! preg_match('/^(\d{4})-(\d{2})-(\d{2})$/', $v, $m) || ! checkdate((int) $m[2], (int) $m[3], (int) $m[1])) {
            return null;
        }

        return $v;
    }

    /**
     * @param  array<string, mixed>  $d
     * @param  array<string, mixed>  $meta
     * @return array<string, mixed>
     */
    private function publication(array $d, array $meta): array
    {
        $act = in_array($d['ato'] ?? null, AiPrompts::ACTS, true) ? $d['ato'] : 'OUTRO';
        $p = is_array($d['prazo'] ?? null) ? $d['prazo'] : [];
        $h = is_array($d['audiencia'] ?? null) ? $d['audiencia'] : [];
        $days = is_numeric($p['dias'] ?? null) ? (int) $p['dias'] : 0;
        $deadline = ($p['existe'] ?? false) === true && $days >= 1 && $days <= 365 ? [
            'days' => $days,
            'business' => ($p['contagem'] ?? 'UTEIS') !== 'CORRIDOS',
            'purpose' => self::text($p['finalidade'] ?? null, 160),
            'basis' => self::text($p['fundamento'] ?? null, 400),
        ] : null;
        $hearingDate = self::isoDate($h['data'] ?? null);
        $hearing = ($h['existe'] ?? false) === true && $hearingDate !== null ? [
            'date' => $hearingDate,
            'time' => is_string($h['hora'] ?? null) && preg_match('/^([01]\d|2[0-3]):([0-5]\d)$/', $h['hora']) ? $h['hora'] : null,
            'kind' => self::text($h['tipo'] ?? null, 160),
            'place' => self::text($h['local'] ?? null, 400),
        ] : null;

        return [
            'summary' => self::text($d['resumo'] ?? null),
            'act' => $act,
            'actLabel' => AiPrompts::ACT_LABELS[$act],
            'actDescription' => self::text($d['atoDescricao'] ?? null, 300),
            'action' => self::text($d['providencia'] ?? null, 1000),
            'deadline' => $deadline,
            'hearing' => $hearing,
            'urgency' => in_array($d['urgencia'] ?? null, ['ALTA', 'MEDIA', 'BAIXA'], true) ? $d['urgencia'] : 'MEDIA',
            'attention' => self::list($d['pontosDeAtencao'] ?? null, 5),
            'confidence' => in_array($d['confianca'] ?? null, ['ALTA', 'MEDIA', 'BAIXA'], true) ? $d['confianca'] : 'BAIXA',
            'suggestions' => $this->suggestions($deadline, $hearing, $meta),
        ];
    }

    /**
     * Atividades sugeridas no mesmo formato das sugestões por regra (`GET /publications/:id/suggestions`), com o
     * vencimento calculado aqui. O modelo só diz quantos dias e como contar.
     *
     * @param  array<string, mixed>|null  $deadline
     * @param  array<string, mixed>|null  $hearing
     * @param  array<string, mixed>  $meta
     * @return list<array<string, mixed>>
     */
    private function suggestions(?array $deadline, ?array $hearing, array $meta): array
    {
        $out = [];
        $br = static fn (Carbon $d) => $d->format('d/m/Y');
        if ($deadline !== null && is_string($meta['publishedAt'] ?? null)) {
            $fromPublication = (bool) ($meta['fromPublication'] ?? true);
            $suspension = (bool) ($meta['suspension'] ?? true);
            $base = Dates::parseISODate(Dates::toISODate(Carbon::parse($meta['publishedAt'])->utc()->subHours(3)));
            $year = (int) $base->format('Y');
            $holidays = PublicationRules::holidaySet((string) Ctx::tenantId(), [$year - 1, $year, $year + 1]);
            $due = Dates::deadline($base, $deadline['days'], $holidays, $deadline['business'], $suspension, $fromPublication);
            $origin = $fromPublication
                ? "Data informada ({$br($base)}) tratada como a da publicação"
                : "Disponibilizada em {$br($base)} e publicada em {$br($due['published'])}";
            $basis = $deadline['basis'] !== '' ? " ({$deadline['basis']})" : '';
            $out[] = [
                'type' => 'DEADLINE',
                'title' => $deadline['purpose'] !== '' ? $deadline['purpose'] : 'Prazo para manifestação',
                'dueDate' => Dates::toISODate($due['due']),
                'reason' => "Sugerido pela IA: prazo de {$deadline['days']} dias ".($deadline['business'] ? 'úteis' : 'corridos')."$basis. $origin; contagem a partir de {$br($due['start'])} (CPC, art. 224), com os feriados nacionais e os do escritório"
                    .($due['suspended'] ? ' e a suspensão de 20/12 a 20/01 (CPC, art. 220)' : '').'. Confira antes de salvar.',
                'source' => 'AI',
            ];
        }
        if ($hearing !== null && $hearing['date'] >= Carbon::now(AiAnalysisUsage::TZ)->subDay()->format('Y-m-d')) {
            [$hh, $mm] = $hearing['time'] !== null ? array_map('intval', explode(':', $hearing['time'])) : [9, 0];
            $date = Dates::parseISODate($hearing['date']);
            $isExam = (bool) preg_match('/per[ií]cia/iu', $hearing['kind']);
            $where = $hearing['place'] !== '' ? " Local: {$hearing['place']}." : '';
            $out[] = [
                'type' => $isExam ? 'EVENT' : 'HEARING',
                'title' => $hearing['kind'] !== '' ? mb_substr($hearing['kind'], 0, 120) : ($isExam ? 'Perícia' : 'Audiência'),
                // Instante no fuso de Brasília (UTC-3 fixo), como nas sugestões por regra.
                'startAt' => $date->copy()->addHours($hh + 3)->addMinutes($mm)->format('Y-m-d\TH:i:s.v\Z'),
                'reason' => "Sugerido pela IA: {$br($date)}".($hearing['time'] !== null ? " às {$hearing['time']}" : ', sem hora no texto (ajuste)').".$where Confira antes de salvar.",
                'source' => 'AI',
            ];
        }

        return $out;
    }

    /**
     * @param  array<string, mixed>  $d
     * @return array<string, mixed>
     */
    private function matter(array $d): array
    {
        $timeline = [];
        foreach (is_array($d['linhaDoTempo'] ?? null) ? $d['linhaDoTempo'] : [] as $item) {
            $event = is_array($item) ? self::text($item['evento'] ?? null, 500) : '';
            if ($event !== '') {
                $timeline[] = ['date' => self::isoDate($item['data'] ?? null), 'event' => $event];
            }
        }

        return [
            'summary' => self::text($d['resumo'] ?? null, 3000),
            'current' => self::text($d['situacaoAtual'] ?? null, 1000),
            'timeline' => array_slice($timeline, 0, self::MAX_TIMELINE),
            'nextSteps' => self::list($d['proximosPassos'] ?? null),
            'attention' => self::list($d['pontosDeAtencao'] ?? null),
        ];
    }

    /**
     * @param  array<string, mixed>  $d
     * @return array<string, mixed>
     */
    private function movement(array $d): array
    {
        $text = self::text($d['texto'] ?? null, 3000);
        if ($text === '') {
            throw new AiAnalysisException('O modelo não devolveu a explicação. Tente de novo.');
        }

        return ['texto' => $text, 'internalNote' => self::text($d['observacaoInterna'] ?? null, 600)];
    }

    /**
     * Seções da leitura de documento: cada linha "## Título" abre uma seção; os trechos citados entram na seção em que
     * aparecem, com o texto citado e a página (PDF) ou só o trecho (texto).
     *
     * @param  list<array{text: string, citations: list<array<string, mixed>>}>  $blocks
     * @return array<string, mixed>
     */
    private function document(array $blocks): array
    {
        $sections = [];
        $current = -1;
        $append = static function (string $text, array $citations) use (&$sections, &$current): void {
            if ($text === '' || ($citations === [] && trim($text) === '')) {
                return;
            }
            if ($current < 0) {
                $sections[] = ['title' => AiPrompts::DOCUMENT_SECTIONS[0], 'parts' => []];
                $current = 0;
            }
            $sections[$current]['parts'][] = ['text' => $text, 'citations' => $citations];
        };
        $cited = 0;
        foreach ($blocks as $b) {
            $citations = [];
            foreach ($b['citations'] as $c) {
                $quote = self::text($c['citedText'] ?? null, 600);
                if ($quote === '') {
                    continue;
                }
                $start = isset($c['startPageNumber']) ? (int) $c['startPageNumber'] : null;
                // A página final da API é exclusiva.
                $end = isset($c['endPageNumber']) ? max((int) $start, (int) $c['endPageNumber'] - 1) : null;
                $citations[] = ['quote' => $quote, 'page' => $start, 'endPage' => $end !== null && $end !== $start ? $end : null];
            }
            if ($citations !== []) {
                $cited++;
                $append($b['text'], $citations);

                continue;
            }
            $pieces = preg_split('/^[ \t]*#{2,3}[ \t]+(.+?)[ \t]*$/mu', $b['text'], -1, PREG_SPLIT_DELIM_CAPTURE) ?: [$b['text']];
            $append((string) $pieces[0], []);
            for ($i = 1; $i < count($pieces); $i += 2) {
                $title = (string) preg_replace('/^[\s*#:—–-]+|[\s*#:—–-]+$/u', '', (string) $pieces[$i]);
                $sections[] = ['title' => mb_substr($title !== '' ? $title : AiPrompts::DOCUMENT_SECTIONS[0], 0, 120), 'parts' => []];
                $current = count($sections) - 1;
                $append((string) ($pieces[$i + 1] ?? ''), []);
            }
        }
        foreach ($sections as &$s) {
            $n = count($s['parts']);
            if ($n > 0) {
                $s['parts'][0]['text'] = ltrim($s['parts'][0]['text']);
                $s['parts'][$n - 1]['text'] = rtrim($s['parts'][$n - 1]['text']);
            }
        }
        unset($s);
        $sections = array_values(array_filter($sections, static fn (array $s) => $s['parts'] !== [] && implode('', array_column($s['parts'], 'text')) !== ''));
        if ($sections === []) {
            throw new AiAnalysisException('O modelo não devolveu a leitura do documento. Tente de novo.');
        }

        return ['sections' => $sections, 'citedParts' => $cited];
    }
}
