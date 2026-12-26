<?php

namespace App\Modules\SupportMcp;

use App\Core\Errors\AppError;
use App\Core\Services\RateLimitService;
use App\Core\Shared\Enums;
use App\Core\Shared\Money;
use App\Core\Shared\Validators;
use App\Models\Contact;
use App\Models\Matter;
use App\Models\MonitoringTarget;
use App\Models\ProcessMonitoring;

/** Contatos e processos, com a visibilidade e as permissões da pessoa e sem os processos em segredo de justiça. */
class AtendeMatters
{
    private const PAGE = 15;

    private const CHECK_SECONDS = 1800;

    private const CHECKS_PER_DAY = 20;

    /** O cadastro inteiro que a tela manda de volta ao salvar: o que faltar aqui seria apagado. */
    private const MATTER_BODY = ['type', 'title', 'instance', 'cnjNumber', 'courtId', 'courtDivision', 'courtBranch', 'courtForum', 'actionType', 'tribunalUrl', 'subject', 'notes', 'claimValue', 'convictionValue', 'responsibleId', 'responsibleTeamId', 'visibility', 'teamId'];

    private const TEXT_FIELDS = ['classe' => 'actionType', 'assunto' => 'subject', 'juizo' => 'courtDivision', 'observacoes' => 'notes'];

    public function __construct(private RateLimitService $rate) {}

    /** @return array<string, mixed> */
    public function contacts(AtendeCall $call): array
    {
        $page = $call->get('contacts', ['q' => $call->required('busca', 'Informe o nome, o e-mail, o telefone ou o documento do contato.'), 'limit' => self::PAGE]);

        return ['contatos' => array_map(static fn (array $c) => ['id' => $c['id'], 'nome' => $c['name'], 'e_cliente' => $c['isClient'], 'tipo' => $c['kind'] === 'PERSON' ? 'pessoa' : 'empresa'], $page['items']), 'total' => $page['total'] ?? count($page['items'])];
    }

    /** @return array<string, mixed> */
    public function search(AtendeCall $call): array
    {
        $query = $call->required('busca', 'Informe o número do processo ou o nome de uma parte ou do cliente.');
        $digits = Validators::onlyDigits($query);
        $page = $call->send('POST', 'matters/search', ['status' => 'ALL', 'q' => strlen($digits) === 20 ? $digits : $query, 'limit' => self::PAGE]);
        [$items, $hidden] = AtendeSecrecy::filter($call->person, Matter::class, AtendeSecrecy::openMatters(), $page['items']);

        return ['processos' => array_map(static fn (array $m) => [
            'id' => $m['id'], 'titulo' => $m['title'], 'numero' => $m['cnjNumber'] ? Validators::formatCnj($m['cnjNumber']) : null, 'clientes' => $m['clientNames'],
            'tipo' => Enums::MATTER_TYPE_LABEL[$m['type']], 'situacao' => Enums::MATTER_STATUS_LABEL[$m['status']], 'juizo' => $m['forum'],
            'monitorado' => $m['isMonitored'], 'ultima_movimentacao' => $m['lastMovementAt'],
        ], $items)] + AtendeSecrecy::note($hidden) + (! empty($page['nextCursor']) ? ['orientacao' => 'Há mais resultados. Peça um dado mais específico, como o número do processo.'] : []);
    }

    /** O processo que a pessoa vê e que não está em segredo de justiça. @return array<string, mixed> */
    public static function visible(AtendeCall $call, string $key = 'processo_id'): array
    {
        $matter = $call->get('matters/'.$call->id($key, 'orvya_buscar_processos'));
        AtendeSecrecy::assertMatter($call->person, $matter['id']);

        return $matter;
    }

    /** @return array<string, mixed> */
    public static function label(array $matter): array
    {
        return ['id' => $matter['id'], 'titulo' => $matter['title'], 'numero' => $matter['cnjNumber'] ? Validators::formatCnj($matter['cnjNumber']) : null];
    }

    /** @return array<string, mixed> */
    public function view(AtendeCall $call): array
    {
        $m = self::visible($call);
        $overview = $call->get("matters/{$m['id']}/overview");

        return self::label($m) + [
            'tipo' => Enums::MATTER_TYPE_LABEL[$m['type']], 'situacao' => Enums::MATTER_STATUS_LABEL[$m['status']], 'instancia' => $m['instanceLabel'],
            'tribunal' => $m['court']['name'] ?? null, 'juizo' => $m['courtDivision'], 'classe' => $m['actionType'], 'assunto' => $m['subject'],
            'partes' => array_map(static fn (array $p) => ['nome' => $p['contactName'], 'qualificacao' => $p['roleName'], 'cliente' => $p['isClient']], $m['parties']),
            'responsavel' => $m['responsibleName'], 'valor_da_causa' => $m['claimValue'] !== null ? Money::formatBRL($m['claimValue']) : null, 'distribuido_em' => $m['distributedAt'],
            'pode_editar' => $m['permissions']['canEdit'],
            'monitoramento' => $this->monitoring($call, $m),
            'ultimos_andamentos' => array_map(static fn (array $x) => ['data' => $x['occurredAt'], 'texto' => $x['contentHtml']], $overview['movements']['items']),
            'total_de_andamentos' => $overview['movements']['total'], 'total_de_publicacoes' => $overview['publications']['total'],
            'proximas_atividades' => array_map(static fn (array $a) => ['tipo' => Enums::ACTIVITY_TYPE_LABEL[$a['type']] ?? $a['type'], 'titulo' => $a['title'], 'data' => $a['startAt'] ?? $a['dueDate'], 'responsavel' => $a['responsibleName']], $overview['nextActivities']['items']),
        ];
    }

    /** @return array<string, mixed> */
    private function monitoring(AtendeCall $call, array $matter): array
    {
        if ($matter['type'] !== 'LAWSUIT' || ! $matter['cnjNumber']) {
            return ['situacao' => 'sem número CNJ, não pode ser monitorado'];
        }
        $rows = $call->person->run(static fn () => ProcessMonitoring::query()
            ->whereIn('id', MonitoringTarget::query()->where('matterId', $matter['id'])->select('monitoringId'))->get());
        $requested = $rows->where('requested', true);
        if ($requested->isEmpty()) {
            return ['situacao' => 'desligado'];
        }

        return [
            'situacao' => $requested->every(static fn (ProcessMonitoring $r) => $r->suspended) ? 'suspenso: o limite de processos monitorados do plano foi atingido' : 'ligado',
            'numeros' => $requested->map(static function (ProcessMonitoring $r): array {
                // A mensagem técnica do erro fica no Orvya: ao cliente interessa que a última consulta não terminou.
                $failed = $r->lastError !== null && ($r->lastCompleteAt === null || $r->lastAttemptAt?->gt($r->lastCompleteAt));

                return [
                    'numero' => Validators::formatCnj($r->cnjNumber), 'ligado_em' => $r->enabledAt->toIso8601String(), 'ultima_verificacao_completa' => $r->lastCompleteAt?->toIso8601String() ?? 'ainda não houve',
                    'ultima_tentativa' => $r->lastAttemptAt?->toIso8601String(), 'erro' => $failed ? 'a última consulta ao tribunal não foi concluída; o Orvya tenta de novo sozinho' : null,
                    'proxima_tentativa' => $r->suspended ? null : $r->nextAttemptAt->toIso8601String(),
                ];
            })->values()->all(),
        ];
    }

    public function create(AtendeCall $call): AtendeStep
    {
        $cnj = Validators::onlyDigits($call->required('numero', 'Informe o número CNJ do processo.'));
        if (! Validators::isValidCnj($cnj)) {
            throw new SupportToolDenied('O número CNJ não confere. Peça para a pessoa copiar o número completo, com 20 dígitos.');
        }
        $monitor = $call->choice('monitorar', ['sim', 'nao'], 'sim') === 'sim';
        $existing = $call->send('POST', 'matters/search', ['status' => 'ALL', 'q' => $cnj, 'limit' => 5])['items'];
        foreach ($existing as $row) {
            if ($row['cnjNumber'] === $cnj) {
                throw new SupportToolDenied('Este processo já está cadastrado no escritório. Procure por ele em orvya_buscar_processos.');
            }
        }
        $client = $this->party($call, 'cliente', true);
        $other = $call->has('parte_contraria') || $call->has('parte_contraria_id') ? $this->party($call, 'parte_contraria', false) : null;
        $responsible = AtendeLookup::responsible($call);
        $body = [
            'type' => 'LAWSUIT', 'cnjNumber' => $cnj, 'instance' => 'FIRST', 'parties' => array_values(array_filter([$client, $other])), 'responsibleId' => $responsible['id'],
            'actionType' => $call->has('classe') ? $call->text('classe') : null, 'subject' => $call->has('assunto') ? $call->text('assunto') : null, 'visibility' => 'PUBLIC',
        ];
        $describe = static fn (?array $p) => $p === null ? null : ['nome' => $p['contactName'], 'qualificacao' => $p['roleName'], 'contato' => isset($p['contactId']) ? 'já cadastrado' : 'será criado'];

        return new AtendeStep(
            ['acao' => 'cadastrar o processo', 'numero' => Validators::formatCnj($cnj), 'cliente' => $describe($client), 'parte_contraria' => $describe($other), 'classe' => $body['actionType'], 'assunto' => $body['subject'],
                'responsavel' => $responsible['name'], 'quem_ve' => 'todos do escritório', 'monitorar' => $monitor ? 'sim, ocupa uma vaga de processo monitorado do plano' : 'não'],
            function () use ($call, $body, $monitor): array {
                $matter = $call->send('POST', 'matters', $body);
                $out = ['feito' => true, 'processo' => self::label($matter)];
                if ($monitor) {
                    try {
                        $call->send('POST', "matters/{$matter['id']}/monitor");
                        $out['monitoramento'] = 'ligado; a primeira consulta sai nas próximas horas';
                    } catch (SupportToolDenied $e) {
                        $out['monitoramento'] = 'o processo foi cadastrado, mas o monitoramento não foi ligado. '.$e->getMessage();
                    }
                }

                return $out;
            },
        );
    }

    /**
     * Uma parte: o contato escolhido por id, o único com exatamente aquele nome, ou um contato novo.
     *
     * @return array<string, mixed>
     */
    private function party(AtendeCall $call, string $key, bool $client): array
    {
        $role = $call->required($key === 'cliente' ? 'qualificacao_do_cliente' : 'qualificacao_da_parte_contraria', 'Informe a qualificação de cada parte, como Autor ou Réu.');
        $party = ['roleName' => $role, 'isClient' => $client, 'isMainClient' => $client];
        if ($call->has("{$key}_id")) {
            $contact = AtendeLookup::contact($call, "{$key}_id");

            return $party + ['contactId' => $contact['id'], 'contactName' => $contact['name']];
        }
        $name = $call->required($key, 'Informe o nome do cliente.');
        $same = $call->person->run(static fn () => Contact::query()->whereNull('deletedAt')->whereRaw('lower("name") = lower(?)', [$name])->limit(2)->get(['id', 'name'])->all());
        if (count($same) > 1) {
            throw new SupportToolDenied("Há mais de um contato chamado $name. Use orvya_buscar_contatos, confirme qual é e mande {$key}_id.");
        }

        return $party + ($same === [] ? [] : ['contactId' => $same[0]->id]) + ['contactName' => $same[0]->name ?? $name];
    }

    public function correct(AtendeCall $call): AtendeStep
    {
        $m = self::visible($call);
        $body = array_intersect_key($m, array_flip(self::MATTER_BODY)) + [
            'distributedAt' => $m['distributedAt'] ? substr($m['distributedAt'], 0, 10) : null,
            'parties' => array_map(static fn (array $p) => array_intersect_key($p, array_flip(['id', 'contactId', 'roleId', 'pole', 'isClient', 'isMainClient'])), $m['parties']),
        ];
        $changes = [];
        $change = static function (string $label, string $column, mixed $value, mixed $from, mixed $to) use (&$body, &$changes, $m) {
            if ($value !== ($m[$column] ?? null)) {
                $body[$column] = $value;
                $changes[$label] = ['de' => $from ?? 'em branco', 'para' => $to];
            }
        };
        foreach (self::TEXT_FIELDS as $field => $column) {
            if ($call->has($field)) {
                $change($field, $column, $call->text($field), $m[$column], $call->text($field));
            }
        }
        if ($call->has('numero')) {
            $cnj = Validators::onlyDigits($call->text('numero'));
            if (! Validators::isValidCnj($cnj)) {
                throw new SupportToolDenied('O número CNJ não confere. Peça para a pessoa copiar o número completo, com 20 dígitos.');
            }
            if ($m['isMonitored'] && $cnj !== $m['cnjNumber']) {
                throw new SupportToolDenied('O número só muda com o monitoramento desligado. Desligue com orvya_monitoramento_do_processo, corrija o número e ligue de novo.');
            }
            $change('numero', 'cnjNumber', $cnj, $m['cnjFormatted'], Validators::formatCnj($cnj));
        }
        if ($call->has('valor_da_causa')) {
            $value = Money::parseBRL($call->text('valor_da_causa'));
            $change('valor_da_causa', 'claimValue', $value, $m['claimValue'] !== null ? Money::formatBRL($m['claimValue']) : null, Money::formatBRL($value));
        }
        if ($call->has('responsavel')) {
            $responsible = AtendeLookup::responsible($call);
            $change('responsavel', 'responsibleId', $responsible['id'], $m['responsibleName'], $responsible['name']);
            $body['responsibleTeamId'] = isset($changes['responsavel']) ? null : $body['responsibleTeamId'];
        }
        if ($changes === []) {
            throw new SupportToolDenied('Informe ao menos um dado diferente do atual: numero, classe, assunto, juizo, valor_da_causa, observacoes ou responsavel.');
        }

        return new AtendeStep(['processo' => self::label($m), 'mudancas' => $changes], static function () use ($call, $m, $body): array {
            $call->send('PUT', "matters/{$m['id']}", $body);

            return ['feito' => true];
        }, $m['version']);
    }

    public function toggleMonitoring(AtendeCall $call): AtendeStep
    {
        $on = $call->choice('acao', ['ligar', 'desligar']) === 'ligar';
        $m = self::visible($call);
        if ($on === (bool) $m['isMonitored']) {
            throw new SupportToolDenied($on ? 'O monitoramento deste processo já está ligado. Veja a última verificação em orvya_ver_processo.' : 'O monitoramento deste processo já está desligado.');
        }

        return new AtendeStep(
            ['acao' => $on ? 'ligar o monitoramento' : 'desligar o monitoramento', 'processo' => self::label($m),
                'efeito' => $on ? 'O Orvya passa a consultar o processo no tribunal. Ocupa uma vaga de processo monitorado do plano.' : 'O Orvya para de buscar andamentos deste processo e libera a vaga. Os andamentos já trazidos continuam. As publicações do DJEN seguem pelos nomes e OABs acompanhados.'],
            static function () use ($call, $m, $on): array {
                $call->send($on ? 'POST' : 'DELETE', "matters/{$m['id']}/monitor");

                return ['feito' => true];
            },
        );
    }

    /** @return array<string, mixed> */
    public function checkNow(AtendeCall $call): array
    {
        $m = self::visible($call);
        $key = "atende:check:{$m['id']}";
        try {
            $this->rate->hit($key, 1, self::CHECK_SECONDS);
        } catch (AppError $e) {
            throw $e->status === 429 ? new SupportToolDenied('Este processo já teve uma nova consulta pedida há menos de 30 minutos. Veja o resultado em orvya_ver_processo.') : $e;
        }
        try {
            $this->rate->hit("atende:checks:{$call->person->user->id}", self::CHECKS_PER_DAY, 86400);
            $result = $call->send('POST', "matters/{$m['id']}/sync");
        } catch (SupportToolDenied|AppError $e) {
            $this->rate->refund($key);
            throw $e;
        }

        return ['feito' => true, 'processo' => self::label($m), 'situacao' => $result['queued'] > 0 ? 'nova consulta ao tribunal na fila' : 'já há uma consulta em andamento',
            'orientacao' => 'O resultado depende do tribunal e pode levar alguns minutos ou mais. Não diga que há ou não há novidade antes de ver orvya_ver_processo.'];
    }
}
