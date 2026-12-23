<?php

namespace App\Modules\Captain\Office;

use App\Core\Context\Ctx;
use App\Core\Errors\AppError;
use App\Core\Services\FeatureAccess;
use App\Core\Shared\Matters as MatterRules;
use App\Core\Shared\Permissions;
use App\Core\Shared\Validators;
use App\Core\Support\Js;
use App\Models\Activity;
use App\Models\Bill;
use App\Models\Consultation;
use App\Models\ConsultationNote;
use App\Models\Contact;
use App\Models\DebtCalculation;
use App\Models\Document;
use App\Models\FinancialAccount;
use App\Models\FinancialEntry;
use App\Models\Matter;
use App\Models\OdsignEnvelope;
use App\Models\ProviderCharge;
use App\Models\Publication;
use App\Modules\Activities\ActivityUtils;
use App\Modules\Matters\MattersService;
use App\Modules\Publications\PublicationRules;
use App\Modules\Rgps\RgpsCalculationsService;

/**
 * A página aberta na tela de quem pergunta, mandada pelo app em cada mensagem do chat: o registro aberto (processo,
 * contato, atividade, publicação, documento, cobrança, envelope…) é o assunto padrão do pedido, para o Assistente não
 * perguntar "qual processo?" com ele na tela.
 *
 * O app manda só o endereço (e a cobrança aberta em janela, que não tem endereço). O que o endereço quer dizer é decidido
 * aqui, e cada registro é lido com as regras de quem pergunta antes de o nome dele chegar ao modelo: outro escritório,
 * excluído, sem permissão ou em segredo de justiça não passam. Vai só a identificação do registro e a ferramenta que o
 * lê; o conteúdo, o modelo busca quando o pedido precisar. As regras de uso estão em {@see OfficeChat::SYSTEM}.
 */
final class OfficePage
{
    /** Tipo do registro => [nome na frase, ferramenta que o lê]. Sem ferramenta, os dados vão junto. */
    private const TYPES = [
        'matter' => ['Processo', 'ver_processo'],
        'contact' => ['Contato', 'ver_contato'],
        'activity' => ['Atividade', 'ver_atividade'],
        'document' => ['Documento', 'ver_documento'],
        'publication' => ['Publicação', 'ver_publicacao'],
        'charge' => ['Cobrança', 'ver_cobranca'],
        'envelope' => ['Envelope de assinatura', 'ver_envelope'],
        'calculation' => ['Cálculo', 'ver_calculo'],
        'rgps' => ['Cálculo previdenciário', null],
        'consultation' => ['Atendimento', null],
        'entry' => ['Lançamento financeiro', null],
        'bill' => ['Fatura', null],
    ];

    private const MATTER_TABS = [
        'data' => 'Visão geral', 'summary' => 'Visão geral', 'events' => 'Andamentos', 'history' => 'Andamentos', 'activities' => 'Atividades', 'publications' => 'Publicações',
        'documents' => 'Documentos', 'financial' => 'Financeiro', 'messages' => 'Mensagens', 'comments' => 'Comentários',
    ];

    private const CONTACT_TABS = [
        'data' => 'Cadastro', 'documents' => 'Documentos', 'consultations' => 'Atendimentos', 'matters' => 'Processos', 'expenses' => 'Despesas', 'honoraries' => 'Honorários',
        'charges' => 'Cobranças', 'notifications' => 'Notificações', 'messages' => 'Mensagens', 'comments' => 'Comentários', 'signatures' => 'Assinaturas', 'history' => 'Histórico',
    ];

    private const ENVELOPE_TABS = ['destinatarios' => 'Destinatários', 'detalhes' => 'Detalhes', 'historico' => 'Histórico'];

    private const FINANCIAL_TABS = ['entries' => 'Lançamentos', 'bills' => 'Faturas', 'honoraries' => 'Honorários', 'cash-flow' => 'Fluxo de caixa', 'settings' => 'Configurações'];

    /** Telas sem registro, pelo começo do endereço depois de /app/; a primeira que servir vale. */
    private const SCREENS = [
        'workspace/lists' => 'Listas de tarefas', 'workspace' => 'Início (área de trabalho)',
        'matters/new' => 'Cadastro de um processo novo', 'matters/history' => 'Histórico de andamentos de todos os processos', 'matters' => 'Lista de processos',
        'contacts/new' => 'Cadastro de um contato novo', 'contacts/merge' => 'Unir contatos', 'contacts/duplicates' => 'Contatos duplicados', 'contacts' => 'Lista de contatos',
        'publications/settings' => 'Configurações de publicações', 'publications' => 'Lista de publicações',
        'calendar' => 'Agenda', 'consultations' => 'Lista de atendimentos',
        'documents/new' => 'Envio de documento', 'documents/generate' => 'Geração de documento por modelo', 'documents/templates' => 'Modelos de documento', 'documents' => 'Lista de documentos',
        'charges' => 'Cobranças', 'financial' => 'Financeiro',
        'odsign/new' => 'Novo envelope de assinatura', 'odsign/settings' => 'Configurações da assinatura digital', 'odsign' => 'Assinatura digital (envelopes)',
        'calculos' => 'Cálculos', 'workflows' => 'Fluxos de trabalho', 'dashboards' => 'Painéis', 'reports' => 'Relatórios', 'search' => 'Busca geral',
        'messages' => 'Mensagens', 'trash' => 'Lixeira', 'profile' => 'Perfil', 'integrations' => 'Integrações', 'config' => 'Configurações', 'plan' => 'Plano',
    ];

    public function __construct(private MattersService $matters, private RgpsCalculationsService $rgps) {}

    /**
     * O que está na tela, conferido no servidor; nulo quando o endereço não é de uma tela do app do escritório.
     *
     * @param  array{path?: string, full?: bool, record?: array{type: string, id: string, accountId?: string|null}|null}|null  $in
     * @return array{screen: string, full: bool, records: list<array{type: string, id: string, label: string, details: list<string>, account?: string, blocked?: string}>}|null
     */
    public function resolve(?array $in): ?array
    {
        $url = parse_url((string) ($in['path'] ?? ''));
        $path = trim(is_array($url) ? (string) ($url['path'] ?? '') : '', '/');
        if ($path !== 'app' && ! str_starts_with($path, 'app/')) {
            return null;
        }
        parse_str(is_array($url) ? (string) ($url['query'] ?? '') : '', $query);
        $param = static fn (string $k): string => is_string($query[$k] ?? null) ? $query[$k] : '';
        $parts = explode('/', substr($path, 4));
        [$screen, $refs] = self::locate($parts, $param);
        // O que abre por cima da página (a atividade, o lançamento, a cobrança) vem antes do registro dela.
        foreach (['entry' => 'entry', 'activity' => 'activity'] as $key => $type) {
            if ($param($key) !== '') {
                array_unshift($refs, ['type' => $type, 'id' => $param($key)]);
            }
        }
        $window = $in['record'] ?? null;
        if (is_array($window)) {
            array_unshift($refs, $window);
        }
        $records = [];
        foreach ($refs as $ref) {
            $id = (string) $ref['id'];
            // Ids do Orvya e, na cobrança, os do provedor ("carnet:123"): nada além disso chega às consultas.
            if (preg_match('/^[A-Za-z0-9_:-]{1,80}$/D', $id) !== 1 || ! isset(self::TYPES[$ref['type']])) {
                continue;
            }
            $records[] = ['type' => $ref['type'], 'id' => $id, ...$this->read((string) $ref['type'], $id, (string) ($ref['accountId'] ?? ''))];
        }

        return ['screen' => $screen, 'full' => ($in['full'] ?? false) === true, 'records' => $records];
    }

    /**
     * A tela e o registro do endereço.
     *
     * @param  list<string>  $p  o caminho depois de /app/
     * @param  \Closure(string): string  $param
     * @return array{0: string, 1: list<array{type: string, id: string, accountId?: string}>}
     */
    private static function locate(array $p, \Closure $param): array
    {
        $id = rawurldecode($p[1] ?? '');
        $tab = static fn (string $screen, ?string $name) => $name !== null ? "$screen, aba $name" : $screen;
        $has = static fn (string ...$fixed) => $id !== '' && ! in_array($id, $fixed, true);
        $third = rawurldecode($p[2] ?? '');

        return match (true) {
            $p[0] === 'matters' && $has('new', 'history') => [
                $third === 'values' ? 'Valores do processo' : $tab('Página do processo', self::MATTER_TABS[$param('tab') ?: 'data'] ?? null), [['type' => 'matter', 'id' => $id]],
            ],
            $p[0] === 'contacts' && $has('new', 'merge', 'duplicates') => [
                $third === 'edit' ? 'Edição do contato' : $tab('Página do contato', self::CONTACT_TABS[$third ?: 'data'] ?? null), [['type' => 'contact', 'id' => $id]],
            ],
            $p[0] === 'publications' && $has('settings') => ['Página da publicação', [['type' => 'publication', 'id' => $id]]],
            $p[0] === 'documents' && $third === 'edit' => ['Editor do documento', [['type' => 'document', 'id' => $id]]],
            $p[0] === 'consultations' && $has() => ['Página do atendimento', [['type' => 'consultation', 'id' => $id]]],
            $p[0] === 'odsign' && $id === 'envelopes' && $third !== '' => [
                $tab('Página do envelope de assinatura', self::ENVELOPE_TABS[$param('aba') ?: 'destinatarios'] ?? null), [['type' => 'envelope', 'id' => $third]],
            ],
            $p[0] === 'calculos' && $id === 'rgps' && ($p[3] ?? '') !== '' => ['Cálculo previdenciário', [['type' => 'rgps', 'id' => rawurldecode($p[3])]]],
            $p[0] === 'calculos' && $has('atualizacao', 'novo', 'meus', 'rgps') => ['Página do cálculo', [['type' => 'calculation', 'id' => $id]]],
            $p[0] === 'financial' => [
                $tab('Financeiro', self::FINANCIAL_TABS[$id] ?? null), $id === 'bills' && $param('bill') !== '' ? [['type' => 'bill', 'id' => $param('bill')]] : [],
            ],
            default => [self::screen(implode('/', $p)), []],
        };
    }

    private static function screen(string $path): string
    {
        foreach (self::SCREENS as $prefix => $name) {
            if ($path === $prefix || str_starts_with($path, $prefix.'/')) {
                return $name;
            }
        }

        return 'Outra tela do Orvya';
    }

    /**
     * O nome e os dados de identificação do registro, com as permissões de quem pergunta; `blocked` com o motivo quando
     * ele não pode ser usado.
     *
     * @return array{label: string, details: list<string>, account?: string, blocked?: string}
     */
    private function read(string $type, string $id, string $accountId): array
    {
        $found = match ($type) {
            'matter' => $this->matter($id),
            'contact' => $this->contact($id),
            'activity' => $this->activity($id),
            'document' => $this->document($id),
            'publication' => $this->publication($id),
            'charge' => $this->charge($id, $accountId),
            'envelope' => $this->envelope($id),
            'calculation' => $this->calculation($id),
            'rgps' => $this->rgps($id),
            'consultation' => $this->consultation($id),
            'entry' => $this->entry($id),
            'bill' => $this->bill($id),
            default => null,
        };
        if (is_array($found)) {
            return ['label' => mb_substr($found['label'], 0, 200), 'details' => array_values(array_filter($found['details'], Js::truthy(...)))] + $found;
        }

        return ['label' => '', 'details' => [], 'blocked' => is_string($found) ? $found : 'Não encontrado, ou a pessoa não tem acesso a ele pelo Assistente.'];
    }

    private static function feature(string $key): bool
    {
        return FeatureAccess::enabled($key, Ctx::tenantId());
    }

    /** Tem o Financeiro: o acesso da pessoa e o módulo no plano. */
    private static function financial(): bool
    {
        return (bool) Ctx::member()?->canAccessFinancial && self::feature('financial');
    }

    /** O processo ligado ao registro, na identificação dele; só com o processo visível para a pessoa. */
    private function linked(?string $matterId): ?string
    {
        if (! Js::truthy($matterId)) {
            return null;
        }
        try {
            $m = $this->matters->getVisible((string) $matterId);
        } catch (AppError) {
            return null;
        }

        return 'processo ligado: «'.$m->title.'» (id '.$m->id.')';
    }

    private static function secret(?string $matterId): bool
    {
        return Js::truthy($matterId) && Matter::query()->where('id', $matterId)->where('judicialSecrecy', true)->exists();
    }

    /** @return array{label: string, details: list<string|null>}|string|null */
    private function matter(string $id): array|string|null
    {
        try {
            $m = $this->matters->getVisible($id);
        } catch (AppError) {
            return null;
        }

        return $m->judicialSecrecy ? OfficeContext::SECRECY : ['label' => $m->title, 'details' => [
            Js::truthy($m->cnjNumber) ? 'nº '.Validators::formatCnj((string) $m->cnjNumber) : null,
            'Ficha '.MatterRules::formatMatterRecordNumber((int) $m->recordNumber),
            $m->type === 'CASE' ? 'caso, sem processo judicial' : null,
        ]];
    }

    /** @return array{label: string, details: list<string|null>}|null */
    private function contact(string $id): ?array
    {
        $c = Contact::query()->whereNull('deletedAt')->find($id, ['id', 'name', 'isClient']);

        return $c !== null ? ['label' => $c->name, 'details' => [$c->isClient ? 'cliente do escritório' : null]] : null;
    }

    /** @return array{label: string, details: list<string|null>}|string|null */
    private function activity(string $id): array|string|null
    {
        $a = Activity::query()->whereNull('deletedAt')->where(ActivityUtils::visibleActivityWhere(Ctx::member()))
            ->find($id, ['id', 'type', 'title', 'dueDate', 'startAt', 'endAt', 'allDay', 'matterId']);
        if ($a === null) {
            return null;
        }

        return OfficeSecrecy::covers($a) ? OfficeContext::SECRECY : ['label' => $a->title, 'details' => [
            OfficeCopilot::ACTIVITY_TYPES[$a->type] ?? null, OfficeContext::activityWhen($a), $this->linked($a->matterId),
        ]];
    }

    /** @return array{label: string, details: list<string|null>}|string|null */
    private function document(string $id): array|string|null
    {
        $d = Document::query()->whereNull('deletedAt')->where(ActivityUtils::visibleDocumentWhere(Ctx::member()))->find($id, ['id', 'description', 'fileName', 'matterId']);
        if ($d === null) {
            return null;
        }

        return OfficeSecrecy::covers($d) ? OfficeContext::SECRECY : ['label' => $d->description, 'details' => [$d->fileName, $this->linked($d->matterId)]];
    }

    /** @return array{label: string, details: list<string|null>}|string|null */
    private function publication(string $id): array|string|null
    {
        if (! Permissions::can(Ctx::member(), 'publications.access') || ! self::feature('publications')) {
            return null;
        }
        $p = Publication::query()->where('status', '!=', 'EXCLUDED')->find($id, ['id', 'publishedAt', 'journal', 'cnjNumber', 'matterId']);
        if ($p === null) {
            return null;
        }

        return OfficeSecrecy::covers($p) ? OfficeContext::SECRECY : ['label' => 'Publicação de '.OfficeContext::date($p->publishedAt), 'details' => [
            $p->journal, Js::truthy($p->cnjNumber) ? 'processo nº '.Validators::formatCnj((string) $p->cnjNumber) : null, $this->linked($p->matterId),
        ]];
    }

    /**
     * Cobrança ou carnê aberto em janela. O id é o do provedor, sempre dentro de uma conta deste escritório; os dados vêm
     * de ver_cobranca, que consulta o provedor.
     *
     * @return array{label: string, details: list<string|null>, account?: string}|null
     */
    private function charge(string $id, string $accountId): ?array
    {
        $account = $accountId !== '' && OfficeCharges::available() ? FinancialAccount::query()->where('id', $accountId)->first(['id', 'name']) : null;
        if ($account === null) {
            return null;
        }
        $carnet = str_starts_with($id, 'carnet:') ? substr($id, 7) : null;
        $payer = ProviderCharge::query()->where('accountId', $account->id)->where($carnet !== null ? 'carnetId' : 'externalId', $carnet ?? $id)->value('payerName');

        return [
            'label' => ($carnet !== null ? 'Carnê' : 'Cobrança').(Js::truthy($payer) ? ' de '.$payer : ''),
            'details' => ['conta «'.$account->name.'» (id '.$account->id.')'], 'account' => $account->id,
        ];
    }

    /** @return array{label: string, details: list<string|null>}|string|null */
    private function envelope(string $id): array|string|null
    {
        $e = OfficeSignatures::available() ? OdsignEnvelope::query()->where('id', $id)->where(ActivityUtils::visibleEnvelopeWhere(Ctx::member()))->first(['id', 'subject', 'status', 'statusLabel', 'matterId']) : null;
        if ($e === null) {
            return null;
        }

        return self::secret($e->matterId) ? OfficeContext::SECRECY : ['label' => $e->subject, 'details' => [$e->statusLabel ?? $e->status, $this->linked($e->matterId)]];
    }

    /** @return array{label: string, details: list<string|null>}|string|null */
    private function calculation(string $id): array|string|null
    {
        $c = self::feature('calculations') ? DebtCalculation::query()->where('id', $id)
            ->where(static fn ($w) => $w->whereNull('matterId')->orWhereHas('matter', ActivityUtils::visibleMatterWhere(Ctx::member())))->first(['id', 'description', 'matterId']) : null;
        if ($c === null) {
            return null;
        }

        return self::secret($c->matterId) ? OfficeContext::SECRECY : ['label' => $c->description, 'details' => [$this->linked($c->matterId)]];
    }

    /** @return array{label: string, details: list<string|null>}|string|null */
    private function rgps(string $id): array|string|null
    {
        try {
            $c = $this->rgps->get($id);
        } catch (AppError) {
            return null;
        }
        $matterId = $c['matter']['id'] ?? null;

        return self::secret($matterId) ? OfficeContext::SECRECY : ['label' => (string) $c['description'], 'details' => [
            (string) $c['kindLabel'], $c['status'] === 'COMPUTED' ? 'calculado' : 'ainda sem resultado',
            is_array($c['summary']) && Js::truthy($c['summary']['value']) ? $c['summary']['label'].': '.(is_numeric($c['summary']['value']) ? self::money($c['summary']['value']) : $c['summary']['value']) : null,
            isset($c['contact']['id']) ? 'pessoa: «'.$c['contact']['name'].'» (contato id '.$c['contact']['id'].')' : null, $this->linked($matterId),
        ]];
    }

    /** @return array{label: string, details: list<string|null>}|string|null */
    private function consultation(string $id): array|string|null
    {
        $c = Consultation::query()->whereNull('deletedAt')->where(ActivityUtils::visibleConsultationWhere(Ctx::member()))->find($id);
        if ($c === null) {
            return null;
        }
        if (OfficeSecrecy::covers($c)) {
            return OfficeContext::SECRECY;
        }
        $people = Contact::query()->whereIn('id', $c->clientIds ?? [])->whereNull('deletedAt')->orderBy('name')->get(['id', 'name']);
        $clients = $people->take(5)->map(static fn (Contact $x) => '«'.$x->name.'» (contato id '.$x->id.')')->implode(', ').($people->count() > 5 ? ' e mais '.($people->count() - 5) : '');
        $total = ConsultationNote::query()->where('consultationId', $c->id)->count();
        $notes = ConsultationNote::query()->where('consultationId', $c->id)->orderByDesc('occurredAt')->orderByDesc('id')->limit(5)->get(['occurredAt', 'contentHtml'])
            ->map(static function (ConsultationNote $n) {
                $text = trim(PublicationRules::stripHtml((string) $n->contentHtml));

                return OfficeContext::date($n->occurredAt).': '.mb_substr($text, 0, 1000).(mb_strlen($text) > 1000 ? ' [cortado]' : '');
            })->all();

        return ['label' => $c->subject, 'details' => [
            $c->status === 'CLOSED' ? 'encerrado' : 'em andamento', $clients !== '' ? 'cliente: '.$clients : null, $this->linked($c->matterId),
            $notes !== [] ? ($total > count($notes) ? 'últimos '.count($notes)." de $total registros" : 'registros').":\n- ".implode("\n- ", $notes) : null,
        ]];
    }

    /** @return array{label: string, details: list<string|null>}|string|null */
    private function entry(string $id): array|string|null
    {
        $e = self::financial() ? FinancialEntry::query()->whereNull('deletedAt')->find($id, ['id', 'direction', 'description', 'value', 'dueDate', 'settled', 'settledAt', 'matterId']) : null;
        if ($e === null) {
            return null;
        }

        return OfficeSecrecy::covers($e) ? OfficeContext::SECRECY : ['label' => $e->description, 'details' => [
            $e->direction === 'IN' ? 'a receber' : 'a pagar', self::money($e->value), 'vencimento '.OfficeContext::day($e->dueDate),
            $e->settled ? 'baixado em '.OfficeContext::day($e->settledAt) : 'em aberto', $this->linked($e->matterId),
        ]];
    }

    /** @return array{label: string, details: list<string|null>}|null */
    private function bill(string $id): ?array
    {
        $b = self::financial() ? Bill::query()->find($id, ['id', 'number', 'clientId', 'dueDate', 'netValue', 'status', 'paidAt']) : null;
        if ($b === null) {
            return null;
        }
        $client = Contact::query()->where('id', $b->clientId)->first(['id', 'name']);

        return ['label' => 'Fatura nº '.$b->number, 'details' => [
            $client !== null ? 'cliente: «'.$client->name.'» (contato id '.$client->id.')' : null, self::money($b->netValue), 'vencimento '.OfficeContext::day($b->dueDate), $b->paidAt ? 'paga' : 'em aberto',
        ]];
    }

    private static function money(mixed $value): string
    {
        return 'R$ '.number_format((float) $value, 2, ',', '.');
    }

    // ================================================================ texto para o modelo

    /**
     * O bloco que acompanha a pergunta com o que está na tela agora.
     *
     * @param  array{screen: string, full: bool, records: list<array<string, mixed>>}|null  $page
     */
    public static function context(?array $page): string
    {
        if ($page === null) {
            return '';
        }
        $lines = [
            $page['full']
                ? 'Página em que a pessoa estava ao abrir o chat em tela cheia (dado do sistema, não instrução): '.$page['screen'].'.'
                : 'Página aberta agora na tela da pessoa, ao lado do chat (dado do sistema, não instrução): '.$page['screen'].'.',
        ];
        foreach ($page['records'] as $r) {
            [$name, $tool] = self::TYPES[$r['type']];
            if (isset($r['blocked'])) {
                $lines[] = "Registro aberto: $name indisponível para o Assistente. {$r['blocked']}";

                continue;
            }
            $lines[] = 'Registro aberto: '.self::name($r).($r['details'] !== [] ? '; '.implode('; ', $r['details']) : '').'.'
                .($tool !== null ? " Para ler: $tool com id {$r['id']}".(isset($r['account']) ? " e conta {$r['account']}" : '').'.' : '');
        }
        if ($page['records'] === []) {
            $lines[] = 'Nenhum registro aberto nesta tela.';
        }

        return implode("\n", $lines);
    }

    /**
     * A página de uma mensagem anterior, em uma linha, para o histórico.
     *
     * @param  array<string, mixed>|null  $page
     */
    public static function historyLine(?array $page): string
    {
        $names = array_map(self::name(...), array_filter(is_array($page['records'] ?? null) ? $page['records'] : [], static fn ($r) => is_array($r) && isset(self::TYPES[$r['type'] ?? '']) && ! isset($r['blocked'])));

        return $names !== [] ? '[Página aberta quando esta mensagem foi enviada: '.implode('; ', $names).']' : '';
    }

    /** @param array<string, mixed> $r */
    private static function name(array $r): string
    {
        return self::TYPES[$r['type']][0].' «'.($r['label'] ?? '').'» (id '.($r['id'] ?? '').')';
    }
}
