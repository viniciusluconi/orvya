<?php

namespace App\Modules\Captain\Office;

use App\Core\Context\Ctx;
use App\Core\Errors\Errors;
use App\Core\Shared\Enums;
use App\Core\Shared\Permissions;
use App\Core\Shared\Validators;
use App\Models\Activity;
use App\Models\Bill;
use App\Models\CaptainContactInsight;
use App\Models\Consultation;
use App\Models\Contact;
use App\Models\Matter;
use App\Models\MatterParty;
use App\Models\Movement;
use App\Modules\Activities\ActivityUtils;
use Illuminate\Support\Collection;

/**
 * Insights do cliente pelo Assistente (card na ficha do contato, irmão do "Resumir processo"): de 3 a 6 tópicos, cada um
 * com a ação sugerida e as fontes clicáveis (processo, atendimento ou atividade), a partir do que a pessoa vê.
 *
 * - Sob demanda: o botão gera e desconta os créditos do Assistente (funcionalidade "Processos"); o resultado fica guardado
 *   por pessoa, porque depende do que cada um vê, e "Refazer" gera de novo.
 * - Pendências (atividades em aberto) e cobranças vencidas (só para quem acessa o financeiro) são lidas na hora, sem
 *   gastar crédito, e acompanham o card mesmo antes de gerar.
 * - Processo em segredo de justiça fica de fora do que vai para o modelo, como no resto do Assistente.
 */
class ContactInsights
{
    private const PROMPT = <<<'TXT'
        Tarefa: ajudar o advogado a se preparar para falar com um cliente do escritório, a partir dos dados enviados sobre ele (processos, atendimentos e atividades em aberto). Cada item dos dados tem uma referência entre colchetes, como [P1], [A2] ou [T3].
        - topicos: de 3 a 6 tópicos, do mais importante ao menos importante. Cada tópico tem:
          - titulo: o assunto em poucas palavras;
          - detalhe: o que está acontecendo, em até 2 frases, só com o que está nos dados;
          - acao: a ação sugerida ao escritório, no infinitivo (por exemplo, "Avisar o cliente da audiência de 10/03");
          - fontes: as referências dos itens usados (por exemplo, ["P1", "T2"]); só referências que existem nos dados.
        Priorize prazos e audiências próximos ou vencidos, atendimentos esperando retorno, decisões recentes e processos parados há muito tempo. Não prometa resultado nem avalie chances. Se houver pouco dado, faça menos tópicos (no mínimo 1) e diga isso no detalhe.
        Responda só com um objeto JSON, sem texto antes ou depois, neste formato:
        {"topicos":[{"titulo":"","detalhe":"","acao":"","fontes":["P1"]}]}
        TXT;

    private const MAX_MATTERS = 20;

    private const MAX_CONSULTATIONS = 10;

    private const MAX_ACTIVITIES = 30;

    public function __construct(private OfficeAccountService $account) {}

    /** O último insight da pessoa, com pendências e cobranças lidas agora. @return array<string, mixed> */
    public function stored(string $contactId): array
    {
        $contact = $this->contact($contactId);
        $row = CaptainContactInsight::query()->where('contactId', $contact->id)->where('userId', Ctx::userId())->first();
        $data = $this->gather($contact);
        $insight = null;
        $stale = false;
        if ($row) {
            $stored = (array) $row->result;
            // Os tópicos vieram de registros que a pessoa via ao gerar. Se algum deixou de ser visível (acesso revogado,
            // segredo de justiça, exclusão), o texto pode trazer o que ela não vê mais: o insight inteiro sai.
            $visible = array_flip(array_map(static fn ($r) => $r['type'].':'.$r['id'], $data['refs']));
            foreach ((array) ($stored['context'] ?? []) as $key) {
                if (! is_string($key) || ! isset($visible[$key])) {
                    $stale = true;
                    break;
                }
            }
            if (! $stale) {
                $insight = ['topics' => $this->resolveTopics((array) ($stored['topics'] ?? []), $data['refs']), 'notes' => (array) $row->notes, 'model' => $row->model, 'at' => $row->updatedAt?->toISOString()];
            }
        }

        return [
            'insight' => $insight,
            // Insight guardado que não vale mais: a tela pede para gerar de novo.
            'stale' => $stale,
            'pending' => $data['pending'],
            'overdueCharges' => $data['overdueCharges'],
        ];
    }

    /** Gera (ou refaz) os tópicos: uma resposta do Assistente. @return array<string, mixed> */
    public function generate(string $contactId): array
    {
        $contact = $this->contact($contactId);
        $data = $this->gather($contact);
        $r = $this->account->run('matters', 'contact', OfficeTasks::COMMON."\n\n".self::PROMPT, [['role' => 'user', 'content' => implode("\n", $data['lines'])]], maxTokens: 4000);
        $topics = [];
        foreach ((array) (OfficeTasks::json($r['text'])['topicos'] ?? []) as $t) {
            if (! is_array($t)) {
                continue;
            }
            $title = self::str($t['titulo'] ?? null, 200);
            if ($title === '') {
                continue;
            }
            // Guarda o registro (tipo e id), não a referência: a numeração muda quando a lista muda.
            $keys = array_values(array_unique(array_filter(array_map(static fn ($s) => is_string($s) ? strtoupper(trim($s, " []\t")) : '', (array) ($t['fontes'] ?? [])), static fn ($s) => isset($data['refs'][$s]))));
            $sources = array_map(static fn ($k) => ['type' => $data['refs'][$k]['type'], 'id' => $data['refs'][$k]['id']], array_slice($keys, 0, 6));
            $topics[] = ['title' => $title, 'detail' => self::str($t['detalhe'] ?? null, 800), 'action' => self::str($t['acao'] ?? null, 400), 'sources' => $sources];
        }
        $topics = array_slice($topics, 0, 6);
        // `context`: todos os registros enviados ao modelo; na leitura, um que a pessoa não veja mais invalida o insight.
        $context = array_values(array_map(static fn ($ref) => $ref['type'].':'.$ref['id'], $data['refs']));
        $row = CaptainContactInsight::query()->updateOrCreate(
            ['tenantId' => Ctx::tenantId(), 'contactId' => $contact->id, 'userId' => Ctx::userId()],
            ['result' => ['topics' => $topics, 'context' => $context], 'notes' => $data['notes'], 'model' => $r['model']],
        );

        return [
            'insight' => ['topics' => $this->resolveTopics($topics, $data['refs']), 'notes' => $data['notes'], 'model' => $r['model'], 'at' => $row->updatedAt?->toISOString()],
            'stale' => false,
            'pending' => $data['pending'],
            'overdueCharges' => $data['overdueCharges'],
        ];
    }

    private function contact(string $id): Contact
    {
        $c = Contact::query()->where('id', $id)->whereNull('deletedAt')->first();
        if (! $c) {
            throw Errors::notFound('Contato não encontrado.');
        }

        return $c;
    }

    /**
     * Fontes do insight, conferidas com o que a pessoa vê agora: a que ela deixou de ver (ou que saiu) some do tópico, e o
     * rótulo e o endereço são os de hoje.
     *
     * @param  array<int, mixed>  $topics
     * @param  array<string, array{type: string, id: string, label: string, link: string}>  $refs
     * @return list<array<string, mixed>>
     */
    private function resolveTopics(array $topics, array $refs): array
    {
        $byRecord = [];
        foreach ($refs as $ref) {
            $byRecord[$ref['type'].':'.$ref['id']] = $ref;
        }
        $out = [];
        foreach ($topics as $t) {
            if (! is_array($t)) {
                continue;
            }
            $sources = [];
            foreach ((array) ($t['sources'] ?? []) as $src) {
                $hit = is_array($src) ? ($byRecord[($src['type'] ?? '').':'.($src['id'] ?? '')] ?? null) : null;
                if ($hit !== null) {
                    $sources[] = $hit;
                }
            }
            $out[] = ['title' => (string) ($t['title'] ?? ''), 'detail' => (string) ($t['detail'] ?? ''), 'action' => (string) ($t['action'] ?? ''), 'sources' => $sources];
        }

        return $out;
    }

    /**
     * O que a pessoa vê do cliente: linhas para o modelo (com referências), as referências clicáveis, as pendências e as
     * cobranças vencidas.
     *
     * @return array{lines: list<string>, refs: array<string, array{type: string, id: string, label: string, link: string}>, notes: list<string>, pending: list<array<string, mixed>>, overdueCharges: list<array<string, mixed>>|null}
     */
    private function gather(Contact $contact): array
    {
        $member = Ctx::member();
        $notes = [];
        $refs = [];
        $lines = [OfficeContext::today(), '<cliente>', 'Nome: '.$contact->name, 'Pessoa '.($contact->kind === 'PERSON' ? 'física' : 'jurídica').'; '.($contact->isClient ? 'cliente' : 'contato').' desde '.OfficeContext::date($contact->createdAt), '</cliente>'];

        $matterIds = MatterParty::query()->where('contactId', $contact->id)->pluck('matterId')->unique()->values()->all();
        $visible = Matter::query()->whereIn('id', $matterIds)->where(ActivityUtils::visibleMatterWhere($member));
        $secretCount = (clone $visible)->where('judicialSecrecy', true)->count();
        if ($secretCount > 0) {
            $notes[] = $secretCount === 1 ? '1 processo em segredo de justiça ficou de fora.' : "$secretCount processos em segredo de justiça ficaram de fora.";
        }
        $visible->where('judicialSecrecy', false);
        $matterCount = (clone $visible)->count();
        /** @var Collection<int, Matter> $matters */
        $matters = $visible->orderByRaw("status = 'ACTIVE' desc")->orderByDesc('updatedAt')->limit(self::MAX_MATTERS)->get();
        if ($matters->isNotEmpty()) {
            $lines[] = '<processos total="'.$matterCount.'" enviados="'.$matters->count().'">';
            if ($matterCount > $matters->count()) {
                $notes[] = "O cliente tem $matterCount processos: o Assistente considerou {$matters->count()}, os ativos e os atualizados mais recentemente primeiro.";
            }
            foreach ($matters as $i => $m) {
                $ref = 'P'.($i + 1);
                $refs[$ref] = ['type' => 'MATTER', 'id' => $m->id, 'label' => $m->title, 'link' => "/app/matters/{$m->id}"];
                $last = Movement::query()->where('matterId', $m->id)->orderByDesc('occurredAt')->first(['occurredAt', 'contentHtml']);
                $lines[] = "[$ref] ".$m->title.' ('.($m->status === 'CLOSED' ? 'encerrado' : 'ativo').($m->cnjNumber ? ', '.Validators::formatCnj((string) $m->cnjNumber) : '').')'
                    .($last ? '; último andamento em '.OfficeContext::date($last->occurredAt).': '.mb_substr(trim(strip_tags((string) $last->contentHtml)), 0, 300) : '; sem andamentos');
            }
            $lines[] = '</processos>';
        }

        // Segredo de justiça: nem o processo, nem o atendimento ligado a ele, nem as atividades deles vão para o modelo.
        $mine = Consultation::query()->whereNull('deletedAt')->whereRaw('"clientIds" @> ARRAY[?]::text[]', [$contact->id])
            ->where(OfficeSecrecy::openConsultations())->where(ActivityUtils::visibleConsultationWhere($member));
        $consultationCount = (clone $mine)->count();
        $consultations = $mine->orderByRaw("status = 'ACTIVE' desc")->orderByDesc('updatedAt')->limit(self::MAX_CONSULTATIONS)->get();
        if ($consultations->isNotEmpty()) {
            $lines[] = '<atendimentos total="'.$consultationCount.'" enviados="'.$consultations->count().'">';
            if ($consultationCount > $consultations->count()) {
                $notes[] = "O cliente tem $consultationCount atendimentos: o Assistente considerou {$consultations->count()}, os ativos e os atualizados mais recentemente primeiro.";
            }
            foreach ($consultations as $i => $c) {
                $ref = 'A'.($i + 1);
                $refs[$ref] = ['type' => 'CONSULTATION', 'id' => $c->id, 'label' => $c->subject, 'link' => "/app/consultations/{$c->id}"];
                $waiting = match ($c->waitingOn) {
                    'CLIENT' => '; aguardando o cliente desde '.OfficeContext::date($c->waitingSince),
                    'OFFICE' => '; aguardando o escritório desde '.OfficeContext::date($c->waitingSince),
                    default => '',
                };
                $lines[] = "[$ref] ".$c->subject.' ('.($c->status === 'CLOSED' ? 'encerrado' : 'ativo').')'.$waiting;
            }
            $lines[] = '</atendimentos>';
        }

        $pending = [];
        $matterIds = $matters->pluck('id')->all();
        $consultationIds = $consultations->pluck('id')->all();
        if ($matterIds !== [] || $consultationIds !== []) {
            $open = Activity::query()->where(ActivityUtils::visibleActivityWhere($member))->whereNull('deletedAt')->where('status', 'OPEN')
                ->where(static fn ($q) => $q->whereIn('matterId', $matterIds)->orWhereIn('consultationId', $consultationIds))
                ->where(OfficeSecrecy::openItems());
            $activityCount = (clone $open)->count();
            $activities = $open->orderByRaw('coalesce("dueDate", "startAt"::date) asc nulls last')->limit(self::MAX_ACTIVITIES)->get(['id', 'type', 'title', 'dueDate', 'startAt', 'endAt', 'allDay', 'matterId', 'consultationId']);
            $today = ActivityUtils::spToday();
            if ($activities->isNotEmpty()) {
                $lines[] = '<atividades_em_aberto total="'.$activityCount.'" enviadas="'.$activities->count().'">';
                if ($activityCount > $activities->count()) {
                    $notes[] = "Há $activityCount atividades em aberto nesses processos e atendimentos: o Assistente considerou as {$activities->count()} mais próximas.";
                }
            }
            foreach ($activities as $i => $a) {
                $ref = 'T'.($i + 1);
                $link = ActivityUtils::activityLink($a->id, $a->type);
                $refs[$ref] = ['type' => 'ACTIVITY', 'id' => $a->id, 'label' => $a->title, 'link' => $link];
                $day = OfficeContext::activityDay($a);
                $overdue = $day !== null && $day < $today;
                $where = $a->matterId ? array_search($a->matterId, $matterIds, true) : false;
                $lines[] = "[$ref] ".(Enums::ACTIVITY_TYPE_LABEL[$a->type] ?? $a->type).': '.$a->title.'; '.OfficeContext::activityWhen($a).($overdue ? ' (vencida)' : '').($where !== false ? '; processo [P'.($where + 1).']' : '');
                $pending[] = ['id' => $a->id, 'type' => $a->type, 'title' => $a->title, 'date' => $day, 'overdue' => $overdue, 'link' => $link];
            }
            if ($activities->isNotEmpty()) {
                $lines[] = '</atividades_em_aberto>';
            }
        }

        // Cobranças vencidas: só para quem acessa o financeiro, e não vão para o modelo.
        $overdueCharges = null;
        if (Permissions::can($member, 'financial.access')) {
            $today = ActivityUtils::spToday();
            $overdueCharges = Bill::query()->where('clientId', $contact->id)
                ->where(static fn ($q) => $q->where('status', 'OVERDUE')->orWhere(static fn ($w) => $w->where('status', 'OPEN')->where('dueDate', '<', $today)))
                ->orderBy('dueDate')->limit(20)->get(['id', 'number', 'dueDate', 'netValue'])
                ->map(static fn (Bill $b) => ['id' => $b->id, 'number' => $b->number, 'dueDate' => $b->dueDate?->toDateString(), 'value' => number_format((float) $b->netValue, 2, '.', ''), 'link' => "/app/financial/bills?bill={$b->id}"])
                ->all();
        }
        if ($matters->isEmpty() && $consultations->isEmpty()) {
            $notes[] = 'Sem processos nem atendimentos visíveis para este contato: os tópicos saem só do cadastro.';
        }

        return ['lines' => $lines, 'refs' => $refs, 'notes' => $notes, 'pending' => $pending, 'overdueCharges' => $overdueCharges];
    }

    private static function str(mixed $v, int $max): string
    {
        return is_string($v) ? mb_substr(trim($v), 0, $max) : '';
    }
}
