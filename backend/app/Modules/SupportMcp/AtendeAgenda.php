<?php

namespace App\Modules\SupportMcp;

use App\Core\Shared\Enums;
use App\Core\Shared\Validators;
use App\Models\Activity;
use Illuminate\Support\Carbon;

/** Prazos, eventos e audiências. A data do prazo vem sempre da pessoa: nada aqui calcula prazo. */
class AtendeAgenda
{
    public const SITUATIONS = ['em_aberto' => 'OPEN', 'atrasados' => 'OVERDUE', 'concluidos' => 'DONE', 'cancelados' => 'CANCELED', 'todos' => 'ALL'];

    public const KINDS = ['evento' => 'EVENT', 'audiencia' => 'HEARING', 'tarefa' => 'TASK'];

    private const PAGE = 15;

    private const ZONE = 'America/Sao_Paulo';

    private const CHECK = 'A conferência final do prazo é do advogado, na publicação ou no processo.';

    /** @return array<string, mixed> */
    public function deadlines(AtendeCall $call): array
    {
        return $this->list($call, ['types' => 'DEADLINE', 'from' => $call->date('de'), 'to' => $call->date('ate')], 'prazos') + ['orientacao' => 'Informe as datas como estão registradas. '.self::CHECK];
    }

    /** @return array<string, mixed> */
    public function agenda(AtendeCall $call): array
    {
        $types = $call->has('tipo') ? self::KINDS[$call->choice('tipo', array_keys(self::KINDS))] : 'EVENT,HEARING';

        return $this->list($call, ['types' => $types, 'from' => $call->date('de') ?? Carbon::now(self::ZONE)->format('Y-m-d'), 'to' => $call->date('ate')], 'compromissos');
    }

    /**
     * @param  array<string, string|null>  $filters
     * @return array<string, mixed>
     */
    private function list(AtendeCall $call, array $filters, string $name): array
    {
        if ($call->has('processo_id')) {
            $filters['matterId'] = AtendeMatters::visible($call)['id'];
        }
        $page = $call->get('activities', $filters + ['status' => self::SITUATIONS[$call->choice('situacao', array_keys(self::SITUATIONS), 'em_aberto')], 'q' => $call->text('busca'), 'limit' => self::PAGE]);
        [$items, $hidden] = AtendeSecrecy::filter($call->person, Activity::class, AtendeSecrecy::activities(), $page['items']);

        return [$name => array_map(self::record(...), $items), 'total' => $page['total'] - $hidden] + AtendeSecrecy::note($hidden);
    }

    /**
     * @param  array<string, mixed>  $a
     * @return array<string, mixed>
     */
    private static function record(array $a): array
    {
        $matter = $a['matter'] ?? null;

        return [
            'id' => $a['id'], 'tipo' => Enums::ACTIVITY_TYPE_LABEL[$a['type']] ?? $a['type'], 'titulo' => $a['title'],
            'data' => $a['dueDate'] ?? null, 'inicio' => $a['startAt'] ?? null, 'termino' => $a['endAt'] ?? null, 'dia_inteiro' => ($a['allDay'] ?? false) ?: null,
            'situacao' => Enums::ACTIVITY_STATUS_LABEL[$a['status']] ?? $a['status'], 'atrasado' => ($a['overdue'] ?? false) ?: null, 'local' => $a['location'] ?? null, 'link_da_reuniao' => $a['meetingUrl'] ?? null,
            'processo' => $matter ? ['id' => $matter['id'], 'titulo' => $matter['title'], 'numero' => ! empty($matter['cnjNumber']) ? Validators::formatCnj($matter['cnjNumber']) : null] : null,
        ];
    }

    /** O registro que a pessoa vê, do tipo certo e fora do segredo de justiça. @param list<string> $types @return array<string, mixed> */
    private function visible(AtendeCall $call, string $key, string $from, array $types): array
    {
        $a = $call->get('activities/'.$call->id($key, $from));
        AtendeSecrecy::assertOpen($call->person, Activity::class, AtendeSecrecy::activities(), $a['id']);
        if (! in_array($a['type'], $types, true)) {
            throw new SupportToolDenied('Este registro é do tipo '.(Enums::ACTIVITY_TYPE_LABEL[$a['type']] ?? $a['type']).", que esta ferramenta não altera. Procure o id em $from.");
        }

        return $a;
    }

    public function manageDeadline(AtendeCall $call): AtendeStep
    {
        $action = $call->choice('acao', ['criar', 'corrigir', 'concluir', 'reabrir']);
        if ($action === 'criar') {
            $date = $call->date('data') ?? throw new SupportToolDenied('Pergunte à pessoa a data final do prazo. Nunca calcule nem sugira uma.');

            return $this->createStep($call, ['type' => 'DEADLINE', 'dueDate' => $date], ['data' => $date, 'aviso' => self::CHECK]);
        }
        $a = $this->visible($call, 'prazo_id', 'orvya_prazos', ['DEADLINE']);

        return match ($action) {
            'corrigir' => $this->correctStep($call, $a, $call->has('data') ? ['dueDate' => $call->date('data')] : [], ['aviso' => self::CHECK]),
            'concluir' => $this->close($call, $a, 'complete', 'concluir o prazo', 'O prazo sai da lista de pendentes. Isso não protocola nada no tribunal.'),
            default => $this->reopen($call, $a),
        };
    }

    public function manageAppointment(AtendeCall $call): AtendeStep
    {
        $action = $call->choice('acao', ['criar', 'corrigir', 'cancelar']);
        $start = $call->moment('inicio');
        $end = $call->moment('termino');
        $fields = [];
        foreach (['local' => 'location', 'link_da_reuniao' => 'meetingUrl'] as $field => $column) {
            $fields += $call->has($field) ? [$column => $call->text($field)] : [];
        }
        if ($action === 'criar') {
            $hearing = $call->choice('tipo', ['evento', 'audiencia'], 'evento') === 'audiencia';
            if ($start === null) {
                throw new SupportToolDenied('Pergunte o dia e a hora do compromisso.');
            }
            if ($hearing && ! $call->has('processo_id')) {
                throw new SupportToolDenied('Toda audiência é de um processo. Descubra o processo_id em orvya_buscar_processos.');
            }
            $end ??= Carbon::parse($start)->addHour()->format('Y-m-d\TH:i:s.v\Z');

            return $this->createStep($call, ['type' => $hearing ? 'HEARING' : 'EVENT', 'startAt' => $start, 'endAt' => $end] + $fields, ['inicio' => $start, 'termino' => $end, 'local' => $fields['location'] ?? null, 'link_da_reuniao' => $fields['meetingUrl'] ?? null]);
        }
        $a = $this->visible($call, 'compromisso_id', 'orvya_agenda', ['EVENT', 'HEARING']);
        if ($action === 'cancelar') {
            return $this->close($call, $a, 'cancel', 'cancelar o compromisso', 'Ele fica como cancelado na agenda do escritório. O Orvya não avisa o tribunal nem a outra parte.');
        }
        if ($start !== null) {
            $fields['startAt'] = $start;
            // Só a hora de início mudou: o compromisso mantém a duração.
            if ($end === null && ! empty($a['startAt']) && ! empty($a['endAt'])) {
                $end = Carbon::parse($start)->addSeconds((int) Carbon::parse($a['startAt'])->diffInSeconds(Carbon::parse($a['endAt'])))->format('Y-m-d\TH:i:s.v\Z');
            }
        }

        return $this->correctStep($call, $a, $fields + ($end !== null ? ['endAt' => $end] : []));
    }

    /**
     * @param  array<string, mixed>  $body
     * @param  array<string, mixed>  $preview
     */
    private function createStep(AtendeCall $call, array $body, array $preview): AtendeStep
    {
        $matter = $call->has('processo_id') ? AtendeMatters::visible($call) : null;
        $responsible = AtendeLookup::responsible($call);
        $title = $this->title($call, $body['type'], $call->required('titulo', 'Informe o título.'));
        $body += ['title' => $title['name']] + ($call->has('descricao') ? ['description' => $call->text('descricao')] : []) + ['matterId' => $matter['id'] ?? null, 'responsibleId' => $responsible['id']];

        return new AtendeStep(
            ['acao' => 'criar '.mb_strtolower(Enums::ACTIVITY_TYPE_LABEL[$body['type']]), 'titulo' => $title['name']] + $title['notes'] + $preview + ['processo' => $matter ? AtendeMatters::label($matter) : 'nenhum', 'responsavel' => $responsible['name'], 'descricao' => $body['description'] ?? null],
            fn (): array => ['feito' => true, 'registro' => self::record($call->send('POST', 'activities', $body + ['titleItemId' => $this->titleId($call, $title)]) + ['title' => $body['title'], 'type' => $body['type'], 'status' => 'OPEN'])],
        );
    }

    /**
     * @param  array<string, mixed>  $a
     * @param  array<string, mixed>  $fields
     * @param  array<string, mixed>  $extra
     */
    private function correctStep(AtendeCall $call, array $a, array $fields, array $extra = []): AtendeStep
    {
        $title = $call->has('titulo') ? $this->title($call, $a['type'], $call->text('titulo')) : null;
        $fields += ($title ? ['title' => $title['name']] : []) + ($call->has('descricao') ? ['description' => $call->text('descricao')] : []);
        $names = ['title' => 'titulo', 'description' => 'descricao', 'dueDate' => 'data', 'startAt' => 'inicio', 'endAt' => 'termino', 'location' => 'local', 'meetingUrl' => 'link_da_reuniao'];
        $changes = [];
        foreach ($fields as $column => $value) {
            $current = $a[$column] ?? null;
            $current = $column === 'dueDate' && $current !== null ? substr($current, 0, 10) : $current;
            if ($value === $current) {
                unset($fields[$column]);
            } else {
                $changes[$names[$column]] = ['de' => $current ?? 'em branco', 'para' => $value];
            }
        }
        if ($call->has('responsavel')) {
            $responsible = AtendeLookup::responsible($call);
            if ($responsible['id'] !== ($a['responsibleId'] ?? null)) {
                $fields += ['responsibleId' => $responsible['id'], 'responsibleTeamId' => null];
                $changes['responsavel'] = ['para' => $responsible['name']];
            }
        }
        if ($changes === []) {
            throw new SupportToolDenied('Informe ao menos um dado diferente do atual.');
        }

        return new AtendeStep(['acao' => 'corrigir', 'registro' => $a['title'], 'mudancas' => $changes] + ($title['notes'] ?? []) + $extra, function () use ($call, $a, $fields, $title): array {
            $call->send('PUT', "activities/{$a['id']}", $fields + (isset($fields['title']) ? ['titleItemId' => $this->titleId($call, $title)] : []));

            return ['feito' => true];
        }, $a['version'] ?? $a['updatedAt'] ?? null);
    }

    /** @param array<string, mixed> $a */
    private function close(AtendeCall $call, array $a, string $path, string $action, string $effect): AtendeStep
    {
        if ($a['status'] !== 'OPEN') {
            throw new SupportToolDenied('Este registro já está como '.mb_strtolower(Enums::ACTIVITY_STATUS_LABEL[$a['status']]).'.');
        }

        return new AtendeStep(['acao' => $action, 'registro' => self::record($a), 'observacao' => $call->has('observacao') ? $call->text('observacao') : null, 'efeito' => $effect], static function () use ($call, $a, $path): array {
            $call->send('POST', "activities/{$a['id']}/$path", $call->has('observacao') ? ['result' => $call->text('observacao')] : []);

            return ['feito' => true];
        });
    }

    /** @param array<string, mixed> $a */
    private function reopen(AtendeCall $call, array $a): AtendeStep
    {
        if ($a['status'] === 'OPEN') {
            throw new SupportToolDenied('Este prazo já está em aberto.');
        }

        return new AtendeStep(['acao' => 'reabrir o prazo', 'registro' => self::record($a), 'aviso' => self::CHECK], static function () use ($call, $a): array {
            $call->send('POST', "activities/{$a['id']}/reopen");

            return ['feito' => true];
        });
    }

    /**
     * O título sai da tabela do escritório, como no formulário do app. Fora dela, entra um novo ao confirmar, e a prévia diz.
     *
     * @return array{id: ?string, type: string, name: string, notes: array<string, mixed>}
     */
    private function title(AtendeCall $call, string $type, string $text): array
    {
        $plain = static fn (string $value) => mb_strtolower(trim($value), 'UTF-8');
        $similar = [];
        foreach ($call->get("activity-title-items/$type") as $item) {
            if ($plain($item['name']) === $plain($text)) {
                return ['id' => $item['id'], 'type' => $type, 'name' => $item['name'], 'notes' => []];
            }
            if (str_contains($plain($item['name']), $plain($text)) || str_contains($plain($text), $plain($item['name']))) {
                $similar[] = $item['name'];
            }
        }

        return ['id' => null, 'type' => $type, 'name' => $text, 'notes' => ['titulo_novo' => 'Este título ainda não está na tabela do escritório e entra nela ao confirmar.', 'titulos_parecidos' => array_slice($similar, 0, 5)]];
    }

    /** @param array{id: ?string, type: string, name: string, notes: array<string, mixed>} $title */
    private function titleId(AtendeCall $call, array $title): string
    {
        return $title['id'] ?? $call->send('POST', "activity-title-items/{$title['type']}", ['name' => $title['name']])['id'];
    }
}
