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
 * sugestões por regra), monta a minuta em HTML com as pendências e as citações a conferir e organiza a leitura, a
 * revisão de peça e a jurisprudência em seções com as citações (trecho e página, ou a página oficial encontrada).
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
            return $this->sections($res['blocks'], AiPrompts::DOCUMENT_SECTIONS[0], 'O modelo não devolveu a leitura do documento. Tente de novo.') + ['notes' => $notes];
        }
        if ($a->kind === 'DOCUMENT_REVIEW') {
            $r = $this->sections($res['blocks'], AiPrompts::REVIEW_SECTIONS[0], 'O modelo não devolveu a revisão da peça. Tente de novo.');

            return $r + ['flags' => CaseLawCitations::find(implode('', array_column($res['blocks'], 'text'))), 'notes' => $notes];
        }
        if ($a->kind === 'CASE_LAW') {
            $r = $this->sections($res['blocks'], AiPrompts::CASE_LAW_SECTIONS[0], 'O modelo não devolveu a pesquisa. Tente de novo.');
            $sources = [];
            foreach ($r['sections'] as $section) {
                foreach ($section['parts'] as $part) {
                    foreach ($part['citations'] as $c) {
                        if (isset($c['url'])) {
                            $sources[$c['url']] ??= ['url' => $c['url'], 'title' => $c['title'] ?? $c['url']];
                        }
                    }
                }
            }
            if ($sources === []) {
                $notes[] = 'A pesquisa não trouxe fontes oficiais: não use o texto sem conferir cada julgado no site do tribunal.';
            }

            return $r + ['sources' => array_values($sources), 'searches' => (int) ($res['usage']['webSearch'] ?? 0), 'notes' => $notes];
        }
        $data = json_decode($res['text'], true);
        if (! is_array($data)) {
            throw new AiAnalysisException('O modelo devolveu uma resposta em formato inesperado. Tente de novo.');
        }

        return match ($a->kind) {
            'PUBLICATION' => $this->publication($data, $meta),
            'MATTER_SUMMARY' => $this->matter($data),
            'MOVEMENT_CLIENT' => $this->movement($data),
            'DRAFT' => $this->draft($data, $meta),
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
        $t = is_array($d['tarefa'] ?? null) ? $d['tarefa'] : [];
        $taskTitle = ($t['existe'] ?? false) === true ? self::text($t['titulo'] ?? null, 120) : '';
        $action = self::text($d['providencia'] ?? null, 1000);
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
            'action' => $action,
            'deadline' => $deadline,
            'hearing' => $hearing,
            'urgency' => in_array($d['urgencia'] ?? null, ['ALTA', 'MEDIA', 'BAIXA'], true) ? $d['urgencia'] : 'MEDIA',
            'attention' => self::list($d['pontosDeAtencao'] ?? null, 5),
            'confidence' => in_array($d['confianca'] ?? null, ['ALTA', 'MEDIA', 'BAIXA'], true) ? $d['confianca'] : 'BAIXA',
            'suggestions' => [...$this->suggestions($deadline, $hearing, $meta), ...($taskTitle !== '' ? [[
                'type' => 'TASK',
                'title' => $taskTitle,
                'dueDate' => null,
                'reason' => 'Sugerido pela IA'.($action !== '' ? ': '.rtrim($action, '. ').'.' : '.').' Confira antes de salvar.',
                'source' => 'AI',
            ]] : [])],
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
     * Minuta em HTML (títulos e parágrafos, com o texto escapado), as pendências que o modelo listou e as que estão no
     * texto entre colchetes, e as citações de jurisprudência para conferir.
     *
     * @param  array<string, mixed>  $d
     * @param  array<string, mixed>  $meta
     * @return array<string, mixed>
     */
    private function draft(array $d, array $meta): array
    {
        $esc = static fn (string $t) => htmlspecialchars($t, ENT_QUOTES | ENT_HTML5, 'UTF-8');
        $title = self::text($d['titulo'] ?? null, 300);
        if ($title === '') {
            $title = (string) ($meta['typeLabel'] ?? 'Minuta');
        }
        $html = [];
        $plain = [];
        foreach (is_array($d['secoes'] ?? null) ? $d['secoes'] : [] as $section) {
            if (! is_array($section)) {
                continue;
            }
            $heading = self::text($section['titulo'] ?? null, 300);
            $paragraphs = [];
            foreach (is_array($section['paragrafos'] ?? null) ? $section['paragrafos'] : [] as $p) {
                $p = self::text($p, 20000);
                if ($p !== '') {
                    $paragraphs[] = $p;
                }
            }
            if ($heading === '' && $paragraphs === []) {
                continue;
            }
            if ($heading !== '') {
                $html[] = '<h2>'.$esc($heading).'</h2>';
                $plain[] = $heading;
            }
            foreach ($paragraphs as $p) {
                $html[] = '<p>'.nl2br($esc($p), false).'</p>';
                $plain[] = $p;
            }
        }
        if ($html === []) {
            throw new AiAnalysisException('O modelo não devolveu a minuta. Tente de novo.');
        }
        $text = implode("\n", $plain);
        preg_match_all('/\[(?:preencher|inserir|conferir)[^\]]{0,300}\]/iu', $text, $marks);
        $pending = array_values(array_unique([...self::list($d['pendencias'] ?? null, 30), ...array_map(static fn ($m) => trim($m), $marks[0])]));

        return [
            'title' => $title,
            'html' => '<h1>'.$esc($title).'</h1>'.implode('', $html),
            'pending' => array_slice($pending, 0, 40),
            'flags' => CaseLawCitations::find($text),
            'remarks' => self::text($d['observacoes'] ?? null, 3000),
            'typeLabel' => (string) ($meta['typeLabel'] ?? ''),
            'savedDocumentId' => null,
        ];
    }

    /**
     * Seções em texto com citações (leitura e revisão de documento, jurisprudência): cada linha "## Título" abre uma
     * seção; os trechos citados entram na seção em que aparecem, com o texto citado e a página (PDF), só o trecho
     * (texto) ou a página oficial encontrada (endereço e título).
     *
     * @param  list<array{text: string, citations: list<array<string, mixed>>}>  $blocks
     * @return array<string, mixed>
     */
    private function sections(array $blocks, string $defaultTitle, string $emptyMessage): array
    {
        $sections = [];
        $current = -1;
        $append = static function (string $text, array $citations) use (&$sections, &$current, $defaultTitle): void {
            if ($text === '' || ($citations === [] && trim($text) === '')) {
                return;
            }
            if ($current < 0) {
                $sections[] = ['title' => $defaultTitle, 'parts' => []];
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
                $url = isset($c['url']) && is_string($c['url']) && preg_match('#^https://#i', $c['url']) ? mb_substr($c['url'], 0, 2000) : null;
                $citations[] = ['quote' => $quote, 'page' => $start, 'endPage' => $end !== null && $end !== $start ? $end : null]
                    + ($url !== null ? ['url' => $url, 'title' => self::text($c['title'] ?? null, 300) ?: $url] : []);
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
                $sections[] = ['title' => mb_substr($title !== '' ? $title : $defaultTitle, 0, 120), 'parts' => []];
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
            throw new AiAnalysisException($emptyMessage);
        }

        return ['sections' => $sections, 'citedParts' => $cited];
    }
}
