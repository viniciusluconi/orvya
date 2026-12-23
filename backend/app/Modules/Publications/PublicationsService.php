<?php

namespace App\Modules\Publications;

use App\Core\Context\Ctx;
use App\Core\Context\MemberCtx;
use App\Core\Database\Cuid;
use App\Core\Database\Db;
use App\Core\Errors\AppError;
use App\Core\Errors\Errors;
use App\Core\Services\AuditService;
use App\Core\Services\FeatureAccess;
use App\Core\Shared\Dates;
use App\Core\Shared\Enums;
use App\Core\Shared\Matters;
use App\Core\Shared\Permissions;
use App\Core\Shared\Validators;
use App\Core\Support\Js;
use App\Core\Support\Pagination;
use App\Models\Activity;
use App\Models\CaptainPublicationTriage;
use App\Models\Matter;
use App\Models\Membership;
use App\Models\Publication;
use App\Models\PublicationSearch;
use App\Models\TaskList;
use App\Models\TeamMember;
use App\Models\Tenant;
use App\Models\User;
use App\Models\Workflow;
use App\Modules\Activities\ActivitiesService;
use App\Modules\Activities\ActivityUtils;
use App\Modules\Activities\HolidaysService;
use App\Modules\Activities\TaskTitle;
use App\Modules\Alerts\AlertsService;
use App\Modules\Comments\Followers;
use App\Modules\Marketing\MarketingEvents;
use App\Modules\Tenants\PlanLimitsService;
use Illuminate\Database\Eloquent\Builder;
use Illuminate\Database\Eloquent\ModelNotFoundException;
use Illuminate\Support\Carbon;
use Illuminate\Support\Facades\DB as Database;

/** Pesquisas em diários e tratamento das publicações: Recebidas → Atribuídas | Descartadas (publications.service.ts). */
class PublicationsService
{
    /** Colunas da importação como a pessoa as conhece, nos erros por linha. */
    private const IMPORT_LABELS = ['publishedAt' => 'Data', 'journal' => 'Diário', 'content' => 'Conteúdo', 'cnjNumber' => 'Número do processo'];

    private const PERIOD_DAYS = ['7d' => 7, '30d' => 30, '90d' => 90, '365d' => 365];

    /** Carência dos nomes criados ou com termos alterados à mão: a captura começa 48 horas depois. */
    public const GRACE_HOURS = 48;

    /**
     * OAB das boas-vindas: sem carência, e a primeira captura traz as publicações disponibilizadas no DJEN nos últimos
     * 15 dias (a captura começa em `activeFrom`). A rotina já relê 7 dias a cada rodada; 15 dias custam uma consulta a
     * mais por OAB, uma vez só, e trazem publicações com prazo ainda em curso para o teste começar com a caixa cheia.
     */
    public const WELCOME_BACKFILL_DAYS = 15;

    public function __construct(
        private AuditService $audit,
        private PlanLimitsService $limits,
        private AlertsService $alerts,
        private PublicationProvider $provider,
        private HolidaysService $holidays,
    ) {}

    private static function spDate(Carbon $date): string
    {
        return Dates::toISODate($date->copy()->utc()->subHours(3));
    }

    private static function at9(string $iso): Carbon
    {
        return Carbon::parse("{$iso}T09:00:00-03:00")->utc();
    }

    // ------------------------------------------------------------------ pesquisas

    public function listSearches(): array
    {
        $rows = PublicationSearch::query()->orderByDesc('createdAt')->get();
        $summary = $this->limits->summary();

        return ['items' => $rows, 'limit' => $summary['limits']['publicationNames'], 'used' => $summary['usage']['publicationNames'], 'provider' => ['name' => $this->provider->name, 'automatic' => $this->provider->automatic]];
    }

    /** @param list<string> $ids */
    private function validRecipients(array $ids): void
    {
        $found = Membership::admin()->where('tenantId', Ctx::tenantId())->whereIn('userId', $ids)->where('status', 'ACTIVE')->where('isCustomerPortal', false)->count();
        if ($found !== count(array_unique($ids))) {
            throw Errors::field('recipientIds', 'Usuário não encontrado no escritório.');
        }
    }

    private static function searchData(array $b): array
    {
        return [
            'kind' => $b['kind'],
            'personKind' => $b['personKind'],
            'name' => $b['name'],
            'homonymRisk' => $b['homonymRisk'],
            'oabNumber' => $b['oabNumber'],
            'oabUf' => $b['oabUf'],
            'cpf' => $b['cpf'],
            'scope' => $b['scope'],
            'states' => $b['scope'] === 'ALL' ? [] : $b['states'],
            'recipientIds' => array_values(array_unique($b['recipientIds'])),
            'isActive' => $b['isActive'],
        ];
    }

    /**
     * O limite de nomes é uma regra sobre o conjunto de pesquisas ativas: a conferência e a gravação ficam na mesma
     * transação, sob um bloqueio do escritório, para que cadastros e ativações simultâneos vejam o resultado um do outro.
     *
     * @template T
     *
     * @param  callable(): T  $fn
     * @return T
     */
    private function withNamesLock(callable $fn): mixed
    {
        $tenantId = Ctx::tenantId();

        return Db::tx(static function () use ($fn, $tenantId) {
            Db::app()->statement('SELECT pg_advisory_xact_lock(hashtextextended(?, 0))', ["$tenantId:publication-names"]);

            return $fn();
        });
    }

    /** `$activeFrom`: início da captura; omitido, a carência de 48 horas. */
    public function createSearch(array $b, ?Carbon $activeFrom = null): PublicationSearch
    {
        return $this->withNamesLock(function () use ($b, $activeFrom) {
            if ($b['isActive']) {
                $this->limits->assert('publicationNames', 1);
            }
            $this->validRecipients($b['recipientIds']);
            $row = PublicationSearch::query()->create(['tenantId' => Ctx::tenantId(), 'activeFrom' => $activeFrom ?? Carbon::now()->addHours(self::GRACE_HOURS)] + self::searchData($b));
            $this->audit->log(['action' => 'publicationSearch.create', 'entity' => 'PublicationSearch', 'entityId' => $row->id, 'after' => $row]);

            return $row;
        });
    }

    /**
     * Boas-vindas: a OAB informada vira também um nome acompanhado no DJEN, para as publicações chegarem durante o teste
     * (a importação de processos sozinha não traz publicação nenhuma). Sem a carência de 48 horas: a primeira captura
     * traz os últimos WELCOME_BACKFILL_DAYS dias, e as que citam processos importados depois se vinculam na importação.
     * Alterar os termos depois, à mão, volta a aplicar a carência (updateSearch). Só quando o plano tem Publicações, há vaga no limite
     * de nomes e a OAB ainda não é acompanhada no escritório; uma falha aqui nunca interrompe a importação.
     */
    public function followWelcomeOab(string $oabNumber, string $oabUf): ?PublicationSearch
    {
        $tenantId = Ctx::tenantId();
        $userId = Ctx::userId();
        try {
            $digits = Validators::onlyDigits($oabNumber);
            if ($digits === '' || ! FeatureAccess::enabled('publications', $tenantId)) {
                return null;
            }
            if (PublicationSearch::query()->where('tenantId', $tenantId)->where('oabNumber', $digits)->where('oabUf', $oabUf)->exists()) {
                return null;
            }
            $name = trim((string) User::admin()->where('id', $userId)->value('name'));
            if (mb_strlen($name) < 3) {
                return null;
            }

            return $this->createSearch([
                'kind' => 'DIARIO', 'personKind' => 'PF', 'name' => mb_substr($name, 0, 200), 'homonymRisk' => false,
                'oabNumber' => $digits, 'oabUf' => $oabUf, 'cpf' => null, 'scope' => 'ALL', 'states' => [],
                'recipientIds' => [$userId], 'isActive' => true,
            ], Carbon::now()->subDays(self::WELCOME_BACKFILL_DAYS));
        } catch (\Throwable $e) {
            report($e);

            return null;
        }
    }

    public function updateSearch(string $id, array $b): PublicationSearch
    {
        return $this->withNamesLock(function () use ($id, $b) {
            $row = PublicationSearch::query()->where('id', $id)->first();
            if (! $row) {
                throw Errors::notFound('Pesquisa não encontrada.');
            }
            if ($b['isActive'] && ! $row->isActive) {
                $this->limits->assert('publicationNames', 1);
            }
            $this->validRecipients($b['recipientIds']);
            $changedTerms = $row->name !== $b['name'] || $row->oabNumber !== $b['oabNumber'] || $row->oabUf !== $b['oabUf'];
            $before = $row->toArray();
            $row->update(self::searchData($b) + ($changedTerms ? ['activeFrom' => Carbon::now()->addHours(self::GRACE_HOURS)] : []));
            $this->audit->log(['action' => 'publicationSearch.update', 'entity' => 'PublicationSearch', 'entityId' => $id, 'before' => $before, 'after' => $row]);

            return $row;
        });
    }

    public function deleteSearch(string $id): void
    {
        $before = PublicationSearch::query()->where('id', $id)->first();
        if (! $before) {
            throw Errors::notFound('Pesquisa não encontrada.');
        }
        if (! PublicationSearch::query()->where('id', $id)->delete()) {
            throw (new ModelNotFoundException)->setModel(PublicationSearch::class, [$id]);
        }
        $this->audit->log(['action' => 'publicationSearch.delete', 'entity' => 'PublicationSearch', 'entityId' => $id, 'before' => $before]);
    }

    // ------------------------------------------------------------------ publicações

    public function autoLink(?string $tenantId = null): int
    {
        return PublicationLink::linkPublicationsToMatters($tenantId ?? Ctx::tenantId());
    }

    /**
     * @param  array{kind?: string}  $q
     */
    public function counts(array $q = []): array
    {
        $c = self::ofKind(Publication::query(), $q['kind'] ?? 'ALL')->select('status', Database::raw('count(*) as n'))->groupBy('status')->pluck('n', 'status')->all();
        $searches = PublicationSearch::query()->count();

        return ['RECEIVED' => (int) ($c['RECEIVED'] ?? 0), 'ASSIGNED' => (int) ($c['ASSIGNED'] ?? 0), 'REJECTED' => (int) ($c['REJECTED'] ?? 0), 'searches' => $searches];
    }

    /**
     * Situação, período e busca da lista; a navegação da página da publicação usa os mesmos filtros.
     *
     * @param  array{status: string, period: string, kind?: string, q?: string|null}  $q
     * @return Builder<Publication>
     */
    private function filtered(array $q): Builder
    {
        $query = self::ofKind(Publication::query()->where('status', $q['status']), $q['kind'] ?? 'ALL');
        if (isset(self::PERIOD_DAYS[$q['period']])) {
            // Do começo do dia: as publicações são gravadas ao meio-dia, e o corte com hora perdia o dia mais antigo à tarde.
            $query->where('publishedAt', '>=', ActivityUtils::spDayStart(ActivityUtils::addDaysIso(ActivityUtils::spToday(), -self::PERIOD_DAYS[$q['period']])));
        }
        if (Js::truthy($q['q'] ?? null)) {
            $like = '%'.Db::likeEscape($q['q']).'%';
            // O texto capturado é HTML: "Silva & Cia" está gravado como "Silva &amp; Cia".
            $html = htmlspecialchars($q['q'], ENT_NOQUOTES);
            $digits = self::searchedNumber($q['q']);
            $query->where(static function ($w) use ($q, $like, $html, $digits) {
                $w->whereRaw(...Db::longTextLike('content', $q['q']))->orWhereRaw(Db::textLike('journal'), [$like]);
                if ($html !== $q['q']) {
                    $w->orWhereRaw(...Db::longTextLike('content', $html));
                }
                if (strlen($digits) >= 4) {
                    $w->orWhere('cnjNumber', 'like', "%$digits%");
                }
            });
        }

        return $query;
    }

    /**
     * Dígitos do número de processo procurado: a busca só de números (inteiro ou parte dele) ou o número completo no meio
     * do texto. Os de "Maria 2024" ou "art. 1023" são texto, não processo.
     */
    private static function searchedNumber(string $q): string
    {
        if (preg_match('/\d{7}-?\d{2}\.?\d{4}\.?\d\.?\d{2}\.?\d{4}/', $q, $m)) {
            return Validators::onlyDigits($m[0]);
        }

        return preg_match('/\p{L}/u', $q) ? '' : Validators::onlyDigits($q);
    }

    /**
     * Abas da lista: intimações (o tipo da comunicação do DJEN começa com "Intimação") e as demais publicações, inclusive
     * as sem tipo (importadas ou capturadas antes de o tipo ser gravado e que o texto não indicou como intimação).
     *
     * @param  Builder<Publication>  $query
     * @return Builder<Publication>
     */
    private static function ofKind(Builder $query, string $kind): Builder
    {
        return match ($kind) {
            'INTIMATION' => $query->where('communicationType', 'ilike', 'intima%'),
            'PUBLICATION' => $query->where(static fn ($w) => $w->whereNull('communicationType')->orWhere('communicationType', 'not ilike', 'intima%')),
            default => $query,
        };
    }

    public function list(array $q): array
    {
        $offset = Pagination::decodeCursor($q['cursor'] ?? null);
        $query = $this->filtered($q);
        $total = (clone $query)->count();
        $rows = $query->orderByDesc('publishedAt')->orderByDesc('id')->offset($offset)->limit($q['limit'] + 1)->get()->all();
        $page = Pagination::toPage($rows, $offset, $q['limit'], $total);

        return ['items' => $this->decorate($page['items'])] + $page;
    }

    private function findActive(string $id): Publication
    {
        $publication = Publication::query()->where('id', $id)->where('status', '!=', 'EXCLUDED')->first();
        if (! $publication) {
            throw Errors::notFound('Publicação não encontrada.');
        }

        return $publication;
    }

    /**
     * Publicação que já está num processo que a pessoa não vê (para ela, aparece sem processo): trocar o vínculo ou
     * excluí-la tiraria o andamento do processo sem ninguém saber. Dentro da transação que altera a publicação: a linha
     * fica travada, e um vínculo automático simultâneo também é visto.
     */
    private static function assertLinkVisible(string $id): void
    {
        $matterId = Publication::query()->where('id', $id)->lockForUpdate()->value('matterId');
        $matter = Js::truthy($matterId) ? Matter::query()->where('id', $matterId)->first() : null;
        if ($matter && ! Permissions::canViewMatter(Ctx::member(), $matter)) {
            throw self::matterRestricted();
        }
    }

    private static function matterRestricted(): AppError
    {
        return Errors::conflict('PUBLICATION_MATTER_RESTRICTED', 'Esta publicação já está em um processo com acesso restrito. Quem tem acesso a ele precisa tratá-la.');
    }

    public function get(string $id): array
    {
        return $this->decorate([$this->findActive($id)])[0];
    }

    /**
     * Página da publicação: o mesmo item da lista, a pesquisa que a capturou e as atividades criadas a partir dela que
     * o usuário vê (a contagem `activitiesCount` continua com todas).
     */
    public function detail(string $id): array
    {
        $row = $this->get($id);
        $search = Js::truthy($row['searchId'] ?? null) ? PublicationSearch::query()->where('id', $row['searchId'])->first(['id', 'name', 'oabNumber', 'oabUf']) : null;
        $activities = Activity::query()->where('sourcePublicationId', $id)->whereNull('deletedAt')->where(ActivityUtils::visibleActivityWhere(Ctx::member()))
            ->orderByRaw('"dueDate" ASC NULLS LAST')->orderBy('startAt')->orderBy('createdAt')->limit(50)->with('responsibleTeam:id,name')->get();
        $responsibleIds = array_values(array_unique(array_filter($activities->pluck('responsibleId')->all(), Js::truthy(...))));
        $names = $responsibleIds !== [] ? User::admin()->whereIn('id', $responsibleIds)->pluck('name', 'id')->all() : [];

        return $row + [
            'search' => $search ? ['id' => $search->id, 'name' => $search->name, 'oabNumber' => $search->oabNumber, 'oabUf' => $search->oabUf] : null,
            'activities' => $activities->map(static fn (Activity $a) => [
                'id' => $a->id, 'type' => $a->type, 'title' => $a->title, 'status' => $a->status, 'dueDate' => $a->dueDate, 'startAt' => $a->startAt, 'allDay' => $a->allDay,
                'responsibleName' => $a->responsibleTeam ? "Equipe {$a->responsibleTeam->name}" : (Js::truthy($a->responsibleId) ? ($names[$a->responsibleId] ?? null) : null),
            ])->all(),
        ];
    }

    /**
     * Anterior e próxima na lista de onde a página foi aberta, na ordem dela (mais recente primeiro). A publicação tratada
     * ali deixa a lista, mas continua sendo a referência: a próxima é a seguinte a ela, e a posição fica nula.
     *
     * @param  array{status: string, period: string, kind?: string, q?: string|null}  $q
     * @return array{previousId: string|null, nextId: string|null, position: int|null, total: int}
     */
    public function neighbors(string $id, array $q): array
    {
        $pub = $this->findActive($id);
        // O valor gravado, com os milissegundos: o Carbon formatado pela conexão os perderia no empate de datas.
        $at = $pub->getRawOriginal('publishedAt');
        $before = fn () => $this->filtered($q)->where(static fn ($w) => $w->where('publishedAt', '>', $at)->orWhere(static fn ($x) => $x->where('publishedAt', $at)->where('id', '>', $pub->id)));
        $after = fn () => $this->filtered($q)->where(static fn ($w) => $w->where('publishedAt', '<', $at)->orWhere(static fn ($x) => $x->where('publishedAt', $at)->where('id', '<', $pub->id)));
        $inList = $this->filtered($q)->where('id', $pub->id)->exists();

        return [
            'previousId' => $before()->orderBy('publishedAt')->orderBy('id')->value('id'),
            'nextId' => $after()->orderByDesc('publishedAt')->orderByDesc('id')->value('id'),
            'position' => $inList ? $before()->count() + 1 : null,
            'total' => $this->filtered($q)->count(),
        ];
    }

    /**
     * Vincula a publicação ainda não concluída a um processo, sem tratá-la: ela continua na mesma aba e já entra nos
     * andamentos dele. Trocar o processo é vincular de novo (o andamento vai junto); a concluída não muda.
     */
    public function link(string $id, array $b): array
    {
        $pub = $this->findActive($id);
        if ($pub->status === 'ASSIGNED') {
            throw Errors::conflict('PUBLICATION_ALREADY_ASSIGNED', 'Esta publicação já foi concluída no processo.');
        }
        $matter = Matter::query()->where('id', $b['matterId'])->where(ActivityUtils::visibleMatterWhere(Ctx::member()))->first(['id']);
        if (! $matter) {
            throw Errors::field('matterId', 'Processo não encontrado.');
        }
        Db::tx(static function () use ($id, $matter) {
            self::assertLinkVisible($id);
            $linked = Publication::query()->where('id', $id)->whereNotIn('status', ['ASSIGNED', 'EXCLUDED'])->update(['matterId' => $matter->id]);
            if (! $linked) {
                throw Errors::conflict('PUBLICATION_ALREADY_ASSIGNED', 'Esta publicação já foi concluída no processo.');
            }
            PublicationLink::syncMovement(Ctx::tenantId(), $id);
        });
        $this->audit->log(['action' => 'publication.link', 'entity' => 'Publication', 'entityId' => $id, 'before' => ['matterId' => $pub->matterId], 'after' => ['matterId' => $matter->id]]);

        return $this->detail($id);
    }

    /** Atividades sugeridas por regras ("prazo de N dias", datas futuras) para revisão antes da atribuição. */
    public function suggestions(string $id): array
    {
        $p = $this->findActive($id);
        $year = (int) gmdate('Y');
        $holidays = PublicationRules::holidaySet(Ctx::tenantId(), [$year - 1, $year, $year + 1]);
        // Só a captura do DJEN traz a data de disponibilização; a importada é tratada como a data da publicação.
        $suspension = Tenant::admin()->where('id', Ctx::tenantId())->value('deadlineRecessSuspension') ?? true;

        return ['suggestions' => PublicationRules::suggestFromText($p->content, $p->publishedAt, $holidays, null, $p->source !== 'DJEN', (bool) $suspension)];
    }

    /**
     * Acrescenta processo atribuído / sugerido (por número CNJ), nome de quem tratou e atividades criadas.
     *
     * @param  list<Publication>  $rows
     * @return list<array<string, mixed>>
     */
    private function decorate(array $rows): array
    {
        $unique = static fn (string $column) => array_values(array_unique(array_filter(array_map(static fn (Publication $r) => $r->{$column}, $rows), Js::truthy(...))));
        $cnjs = $unique('cnjNumber');
        $ids = $unique('matterId');
        $matters = $cnjs !== [] || $ids !== []
            ? Matter::query()->where(ActivityUtils::visibleMatterWhere(Ctx::member()))->where(static function ($w) use ($cnjs, $ids) {
                if ($cnjs !== []) {
                    $w->whereIn('cnjNumber', $cnjs);
                }
                if ($ids !== []) {
                    $w->orWhereIn('id', $ids);
                }
            })->get(['id', 'recordNumber', 'title', 'cnjNumber', 'responsibleId'])
            : collect();
        $byId = $matters->keyBy('id');
        $byCnj = $matters->filter(static fn (Matter $m) => Js::truthy($m->cnjNumber))->keyBy('cnjNumber');
        $treatedIds = $unique('treatedById');
        $userBy = $treatedIds !== [] ? User::admin()->whereIn('id', $treatedIds)->pluck('name', 'id')->all() : [];
        $actBy = $rows !== []
            ? Activity::query()->select('sourcePublicationId', Database::raw('count(*) as n'))->whereIn('sourcePublicationId', array_map(static fn (Publication $r) => $r->id, $rows))->whereNull('deletedAt')->groupBy('sourcePublicationId')->pluck('n', 'sourcePublicationId')->all()
            : [];
        $label = static fn (?Matter $m) => $m ? ['id' => $m->id, 'recordNumber' => Matters::formatMatterRecordNumber($m->recordNumber), 'label' => $m->title, 'sublabel' => Js::truthy($m->cnjNumber) ? Validators::formatCnj($m->cnjNumber) : null] : null;

        return array_map(static fn (Publication $r) => array_merge($r->toArray(), [
            // Processo oculto ao usuário não aparece nem como id.
            'matterId' => Js::truthy($r->matterId) && $byId->has($r->matterId) ? $r->matterId : null,
            'cnjFormatted' => Js::truthy($r->cnjNumber) ? Validators::formatCnj($r->cnjNumber) : null,
            'matter' => $label(Js::truthy($r->matterId) ? $byId->get($r->matterId) : null),
            'matterSuggestion' => ! Js::truthy($r->matterId) && Js::truthy($r->cnjNumber) ? $label($byCnj->get($r->cnjNumber)) : null,
            'treatedByName' => Js::truthy($r->treatedById) ? ($userBy[$r->treatedById] ?? null) : null,
            'activitiesCount' => (int) ($actBy[$r->id] ?? 0),
        ]), $rows);
    }

    public function import(array $b): array
    {
        $tenantId = Ctx::tenantId();
        $raw = ! empty($b['items']) ? $b['items'] : PublicationCsv::csvToItems($b['csv'] ?? '');
        if ($raw === []) {
            throw Errors::field('csv', 'Nenhuma publicação encontrada no arquivo.');
        }
        if (count($raw) > 500) {
            throw Errors::field('csv', 'Máximo de 500 publicações por importação.');
        }
        $search = null;
        if (Js::truthy($b['searchId'] ?? null)) {
            $search = PublicationSearch::query()->where('id', $b['searchId'])->first(['id', 'recipientIds']);
            if (! $search) {
                throw Errors::field('searchId', 'Pesquisa não encontrada.');
            }
        }
        $errors = [];
        $data = [];
        $schema = Schemas::publicationImportItem();
        foreach ($raw as $i => $item) {
            $r = $schema->safeParse($item);
            if (! $r['success']) {
                $errors[$i] = implode('; ', array_map(static function (array $x) {
                    $label = self::IMPORT_LABELS[$x['path'][0] ?? ''] ?? null;

                    // "Data inválida" e "Conteúdo muito curto" já dizem a coluna.
                    return $label === null || str_starts_with($x['message'], $label) ? $x['message'] : "$label: {$x['message']}";
                }, $r['error']->issues));

                continue;
            }
            $publishedAt = PublicationCsv::parsePubDate($r['data']['publishedAt']);
            if (! $publishedAt) {
                $errors[$i] = 'Data inválida';

                continue;
            }
            // O id sai daqui para o e-mail do aviso reproduzir as publicações importadas (AlertMail).
            $data[] = ['id' => Cuid::generate(), 'tenantId' => $tenantId, 'searchId' => $search?->id, 'source' => 'IMPORT', 'publishedAt' => $publishedAt, 'journal' => $r['data']['journal'], 'content' => $r['data']['content'], 'cnjNumber' => $r['data']['cnjNumber'], 'status' => 'RECEIVED'];
        }
        $rejected = array_values(array_intersect_key($raw, $errors));
        if ($errors !== []) {
            $lines = empty($b['items']) ? self::csvLines($b['csv'], count($raw)) : range(1, count($raw));
            $errors = array_map(static fn (int $i, string $message) => ['line' => $lines[$i] ?? $i + 1, 'message' => $message], array_keys($errors), $errors);
        }
        if ($data === []) {
            throw Errors::rule('IMPORT_INVALID', 'Nenhuma publicação válida para importar.', ['errors' => $errors]);
        }
        $valid = count($data);
        $data = Db::tx(static function () use ($data, $tenantId) {
            // Importações simultâneas do mesmo arquivo (duplo clique): a segunda espera e já vê as linhas da primeira.
            Db::app()->statement('SELECT pg_advisory_xact_lock(hashtextextended(?, 0))', ["$tenantId:publication-import"]);
            $fresh = self::notImported($data);
            Publication::insertRows($fresh);

            return $fresh;
        });
        $duplicated = $valid - count($data);
        if ($data === [] && $errors === []) {
            throw Errors::rule('IMPORT_DUPLICATED', $valid === 1 ? 'Esta publicação já foi importada.' : 'Estas publicações já foram importadas.', ['duplicated' => $duplicated]);
        }
        $result = ['imported' => count($data), 'duplicated' => $duplicated, 'rejected' => count($errors), 'errors' => $errors, 'rejectedItems' => $rejected];
        if ($data === []) {
            return $result;
        }
        $this->autoLink($tenantId);
        // Alertas (categoria Publicações): destinatários da pesquisa (ou de todas as pesquisas ativas); sem pesquisas → quem importou.
        $recipients = $search?->recipientIds ?? PublicationSearch::query()->where('isActive', true)->get(['recipientIds'])->flatMap(static fn ($s) => $s->recipientIds)->all();
        if ($recipients === []) {
            $recipients = [Ctx::userId()];
        }
        $this->alerts->notify(array_values(array_unique($recipients)), [
            'category' => 'PUBLICATION',
            'prefKey' => 'publications',
            'title' => count($data) === 1 ? '1 nova publicação recebida' : count($data).' novas publicações recebidas',
            'body' => 'Acesse Publicações para tratar as publicações recebidas.',
            'link' => '/app/publications',
            'email' => true,
            'publicationIds' => array_column($data, 'id'),
        ]);
        $this->audit->log(['action' => 'publication.import', 'entity' => 'Publication', 'after' => ['imported' => count($data), 'duplicated' => $duplicated, 'rejected' => count($errors)]]);

        return $result;
    }

    /**
     * Linha do arquivo em que começa cada uma das `$count` publicações do CSV: o cabeçalho, as linhas em branco e as
     * quebras dentro das aspas também contam, como no editor em que a pessoa vai corrigir.
     *
     * @return list<int>
     */
    private static function csvLines(string $csv, int $count): array
    {
        $physical = (array) preg_split('/\r\n|\r|\n/', $csv);
        // Uma linha só com o separador do arquivo: a leitura o detecta nela e a ignora por estar em branco.
        $blank = substr_count($physical[0], ';') >= substr_count($physical[0], ',') ? ';' : ',';
        $starts = [];
        $record = '';
        $start = 1;
        foreach ($physical as $i => $line) {
            $record .= ($record === '' ? '' : "\n").$line;
            // Aspas ímpares: o campo continua na linha seguinte.
            if (substr_count($record, '"') % 2 === 1 && $i < count($physical) - 1) {
                continue;
            }
            if (PublicationCsv::parseCsv("$blank\n$record") !== []) {
                $starts[] = $start;
            }
            $record = '';
            $start = $i + 2;
        }

        // Com cabeçalho reconhecido, a leitura descarta a primeira.
        return array_slice($starts, -$count);
    }

    /**
     * As publicações que ainda não estão no escritório: mesma data, diário, número e texto é a mesma publicação, tenha
     * ela vindo de outra importação ou repetida no próprio arquivo. Sem o número do processo, o texto padrão pode ser de
     * outro processo: cada linha só repete uma das já gravadas.
     *
     * @param  non-empty-list<array<string, mixed>>  $rows
     * @return list<array<string, mixed>>
     */
    private static function notImported(array $rows): array
    {
        $key = static fn (Carbon $at, ?string $journal, ?string $cnj, string $hash) => implode('|', [$at->getTimestampMs(), $journal, $cnj, $hash]);
        $dates = array_column($rows, 'publishedAt');
        $seen = [];
        foreach (Publication::query()->whereBetween('publishedAt', [min($dates), max($dates)->copy()->addSecond()])->get(['publishedAt', 'journal', 'cnjNumber', Database::raw('md5("content") as "contentHash"')]) as $p) {
            $k = $key($p->publishedAt, $p->journal, $p->cnjNumber, (string) $p->getAttribute('contentHash'));
            $seen[$k] = ($seen[$k] ?? 0) + 1;
        }
        $fresh = [];
        foreach ($rows as $row) {
            $k = $key($row['publishedAt'], $row['journal'], $row['cnjNumber'], md5($row['content']));
            $numbered = Js::truthy($row['cnjNumber']);
            if (($seen[$k] ?? 0) === 0) {
                $fresh[] = $row;
                $seen[$k] = $numbered ? 1 : 0;
            } elseif (! $numbered) {
                $seen[$k]--;
            }
        }

        return $fresh;
    }

    /**
     * Dos usuários informados, os que podem responder por uma atividade do processo: integrantes ativos que o veem. Aos
     * outros, nenhum aviso, lembrete ou resumo chegaria.
     *
     * @param  list<string>  $userIds
     * @return array<string, true>
     */
    private static function ableToRespond(array $userIds, Matter $matter): array
    {
        $members = Membership::admin()->where('tenantId', Ctx::tenantId())->whereIn('userId', $userIds)->where('status', 'ACTIVE')->where('isCustomerPortal', false)->get();
        $teams = TeamMember::query()->whereIn('userId', $userIds)->get(['userId', 'teamId']);
        $able = [];
        foreach ($members as $member) {
            $ctx = MemberCtx::from($member, $teams->where('userId', $member->userId)->pluck('teamId')->values()->all());
            if (Permissions::canViewMatter($ctx, $matter)) {
                $able[$member->userId] = true;
            }
        }

        return $able;
    }

    /** Aviso a quem passou a responder pela atividade criada, como em POST /activities (ActivitiesService::notifyResponsible). */
    private function notifyResponsible(Activity $a): void
    {
        $ids = array_values(array_filter(ActivityUtils::responsibleUserIds($a->responsibleId, $a->responsibleTeamId), static fn (string $userId) => $userId !== Ctx::userId()));
        if ($ids === []) {
            return;
        }
        $label = Enums::ACTIVITY_TYPE_LABEL[$a->type];
        $this->alerts->notify($ids, [
            'category' => ActivityUtils::ALERT_CATEGORY_OF[$a->type],
            'prefKey' => ActivityUtils::PREF_KEY_OF[$a->type],
            'title' => $label.(in_array($a->type, ['TASK', 'HEARING'], true) ? ' atribuída ' : ' atribuído ').($a->responsibleTeamId ? 'à sua equipe' : 'a você'),
            'body' => "$label: {$a->title}",
            'link' => ActivityUtils::activityLink($a->id, $a->type),
            'email' => true,
            'activityId' => $a->id,
        ]);
    }

    public function assign(string $id, array $b): array
    {
        $tenantId = Ctx::tenantId();
        $me = Ctx::member();
        $pub = $this->findActive($id);
        if ($pub->status === 'ASSIGNED') {
            throw Errors::conflict('PUBLICATION_ALREADY_ASSIGNED', 'Esta publicação já foi atribuída a um processo.');
        }
        $matter = Matter::query()->where('id', $b['matterId'])->whereNull('deletedAt')->first();
        if (! $matter || ! Permissions::canViewMatter($me, ['createdById' => $matter->createdById, 'responsibleId' => $matter->responsibleId, 'responsibleTeamId' => $matter->responsibleTeamId, 'visibility' => $matter->visibility, 'teamId' => $matter->teamId])) {
            throw Errors::field('matterId', 'Processo não encontrado.');
        }
        foreach ($b['createActivities'] as $a) {
            if (! Permissions::canCreateActivity($me, $a['type'])) {
                throw Errors::forbidden('Seu perfil não permite criar este tipo de atividade.');
            }
        }
        $responsibleIds = array_values(array_unique(array_column($b['createActivities'], 'responsibleId')));
        if ($responsibleIds !== []) {
            $ok = Membership::admin()->where('tenantId', $tenantId)->whereIn('userId', $responsibleIds)->where('status', 'ACTIVE')->where('isCustomerPortal', false)->count();
            if ($ok !== count($responsibleIds)) {
                throw Errors::field('createActivities', 'Responsável não encontrado no escritório.');
            }
            if (count(self::ableToRespond($responsibleIds, $matter)) !== count($responsibleIds)) {
                throw Errors::field('createActivities', 'O responsável escolhido não tem acesso a este processo.');
            }
        }
        if (Js::truthy($b['workflowId'])) {
            FeatureAccess::require('workflows', $tenantId);
        }
        $workflow = Js::truthy($b['workflowId']) ? Workflow::query()->where('id', $b['workflowId'])->with(['steps' => static fn ($q) => $q->orderBy('position')])->first() : null;
        if (Js::truthy($b['workflowId']) && ! $workflow) {
            throw Errors::field('workflowId', 'Workflow não encontrado.');
        }

        $toCreate = array_map(static fn (array $a) => ['type' => $a['type'], 'title' => $a['title'], 'dueDate' => $a['dueDate'], 'startAt' => $a['startAt'], 'responsibleId' => $a['responsibleId'], 'responsibleTeamId' => null, 'priority' => 0, 'alertAmount' => $a['alertAmount'] ?? null, 'alertUnit' => $a['alertUnit'] ?? 'DAYS'], $b['createActivities']);
        // Atividades do workflow que não puderam ficar com quem o modelo previa (saiu do escritório ou não vê o processo).
        $reassigned = 0;
        if ($workflow) {
            $first = $toCreate[0] ?? null;
            $activityDate = $first ? ($first['dueDate'] ?? (Js::truthy($first['startAt']) ? self::spDate(Carbon::parse($first['startAt'])) : null)) : null;
            // As mesmas datas da simulação (WorkflowsService::preview), qualquer que seja o tamanho da etapa.
            $dates = $this->holidays->computeDates($workflow->steps, $activityDate ?? self::spDate($pub->publishedAt));
            // Sem pessoa definida na etapa: responsável da primeira atividade, do processo, a equipe dele ou quem trata.
            $default = $first['responsibleId'] ?? $matter->responsibleId;
            $team = ActivityUtils::responsibleUserIds(null, $matter->responsibleTeamId);
            $able = self::ableToRespond(array_values(array_filter([$default, $matter->responsibleId, ...$workflow->steps->pluck('responsibleUserId')->all(), ...$team], Js::truthy(...))), $matter);
            $teamAble = array_intersect($team, array_keys($able)) !== [];
            foreach ($workflow->steps as $i => $step) {
                if ($step->type === 'RECORD' || ! Permissions::canCreateActivity($me, $step->type)) {
                    continue;
                }
                $date = $dates[$i];
                $wanted = $step->responsibleMode === 'SPECIFIC_USER' && Js::truthy($step->responsibleUserId) ? $step->responsibleUserId : $default;
                $responsibleId = $step->responsibleMode === 'CREATOR'
                    ? $me->userId
                    : array_find([$wanted, $default, $matter->responsibleId], static fn (?string $userId) => $userId !== null && isset($able[$userId]));
                // Processo sob responsabilidade de uma equipe: a atividade também fica com a equipe.
                $responsibleTeamId = $responsibleId === null && $teamAble ? $matter->responsibleTeamId : null;
                if ($responsibleId === null && $responsibleTeamId === null) {
                    $responsibleId = $me->userId;
                }
                if ($step->responsibleMode !== 'CREATOR' && ($wanted ?? $matter->responsibleTeamId) !== null && $responsibleId !== $wanted) {
                    $reassigned++;
                }
                $timed = $step->type === 'HEARING' || $step->type === 'EVENT';
                $toCreate[] = ['type' => $step->type, 'title' => $step->title, 'dueDate' => $timed ? null : $date, 'startAt' => $timed ? self::at9($date)->format('Y-m-d\TH:i:s.v\Z') : null, 'responsibleId' => $responsibleId, 'responsibleTeamId' => $responsibleTeamId, 'priority' => $step->priority, 'alertAmount' => null, 'alertUnit' => null];
            }
        }

        $listBy = TaskList::query()->whereIn('ownerId', array_values(array_unique([$me->userId, ...array_filter(array_column($toCreate, 'responsibleId'))])))->where('isDefault', true)->pluck('id', 'ownerId')->all();
        $now = Carbon::now();
        $activities = Db::tx(static function () use ($pub, $tenantId, $matter, $me, $now, $toCreate, $listBy) {
            self::assertLinkVisible($pub->id);
            // Reserva a transição antes de qualquer efeito: requisições simultâneas precisam
            // ver o status gravado, não a leitura feita acima.
            $assigned = Publication::query()->where('id', $pub->id)->where('tenantId', $tenantId)->whereNotIn('status', ['ASSIGNED', 'EXCLUDED'])
                ->update(['status' => 'ASSIGNED', 'matterId' => $matter->id, 'treatedById' => $me->userId, 'treatedAt' => $now]);
            if (! $assigned) {
                throw Errors::conflict('PUBLICATION_ALREADY_ASSIGNED', 'Esta publicação já foi atribuída a um processo.');
            }
            // Primeira publicação tratada do escritório: marco de ativação do funil (depois do commit).
            MarketingEvents::publicationTreated($tenantId, $now);
            $acts = [];
            $publishedOn = $pub->publishedAt->copy()->setTimezone('America/Sao_Paulo')->format('d/m/Y');
            foreach ($toCreate as $a) {
                $startAt = Js::truthy($a['startAt']) ? Carbon::parse($a['startAt'])->utc() : null;
                // Com horário (audiência, evento), o dia é o de Brasília do início, como em POST /activities (§10.7).
                $dueDate = Js::truthy($a['dueDate']) ? Dates::parseISODate($a['dueDate']) : ($startAt ? ActivityUtils::pureDate(ActivityUtils::spDateOf($startAt)) : null);
                $acts[] = Activity::query()->create([
                    'tenantId' => $tenantId,
                    'type' => $a['type'],
                    'title' => $a['title'],
                    ...($a['type'] === 'TASK' ? TaskTitle::registerTaskTitle($tenantId, $a['title']) : []),
                    'status' => 'OPEN',
                    'priority' => $a['priority'],
                    'dueDate' => $dueDate,
                    'startAt' => $startAt,
                    'endAt' => $startAt?->copy()->addHour(),
                    'alertAmount' => $a['alertAmount'],
                    'alertUnit' => $a['alertAmount'] === null ? null : $a['alertUnit'],
                    'alertAt' => ActivityUtils::computeAlertAt(['startAt' => $startAt, 'dueDate' => $dueDate, 'alertAmount' => $a['alertAmount'], 'alertUnit' => $a['alertUnit']]),
                    'responsibleId' => $a['responsibleId'],
                    'responsibleTeamId' => $a['responsibleTeamId'],
                    'createdById' => $me->userId,
                    'matterId' => $matter->id,
                    // Tarefa sem lista (de equipe, por exemplo) recusa as alterações rápidas: fica na de quem trata.
                    'taskListId' => $a['type'] === 'TASK' ? ($listBy[$a['responsibleId']] ?? $listBy[$me->userId] ?? null) : null,
                    'sourcePublicationId' => $pub->id,
                    'description' => "Criada a partir da publicação de $publishedOn".(Js::truthy($pub->journal) ? " ({$pub->journal})" : '').'.',
                ]);
            }
            // O andamento já existe desde o vínculo (automático ou manual): aqui ele é criado, ou levado ao processo escolhido.
            PublicationLink::syncMovement($tenantId, $pub->id);

            return $acts;
        });

        $created = array_map(static fn (Activity $a) => array_intersect_key($a->toArray(), array_flip(['id', 'type', 'title', 'dueDate', 'startAt', 'responsibleId'])), $activities);
        array_walk($activities, $this->notifyResponsible(...));
        $search = Js::truthy($pub->searchId) ? PublicationSearch::query()->where('id', $pub->searchId)->first(['recipientIds']) : null;
        $recipients = array_values(array_filter(
            array_unique(array_merge($search?->recipientIds ?? [], ActivityUtils::responsibleUserIds($matter->responsibleId, $matter->responsibleTeamId), Followers::ofMatter($tenantId, $matter->id))),
            static fn (string $userId) => $userId !== $me->userId,
        ));
        if ($recipients !== []) {
            $this->alerts->notify($recipients, [
                'category' => 'PUBLICATION',
                'prefKey' => 'publications',
                'title' => "Publicação atribuída ao processo {$matter->title}",
                'body' => match (count($created)) {
                    0 => 'A publicação foi vinculada ao processo.',
                    1 => '1 atividade criada a partir da publicação.',
                    default => count($created).' atividades criadas a partir da publicação.',
                },
                'link' => "/app/matters/{$matter->id}",
                // Quem segue o processo (ou recebe pela pesquisa) e não o vê fica de fora.
                'matterId' => $matter->id,
            ]);
        }
        $this->audit->log(['action' => 'publication.assign', 'entity' => 'Publication', 'entityId' => $pub->id, 'after' => ['matterId' => $matter->id, 'activities' => array_column($created, 'id'), 'workflowId' => $b['workflowId']]]);

        return $this->get($pub->id) + ['createdActivities' => $created, 'reassignedActivities' => $reassigned];
    }

    /**
     * Concluir: com processo vinculado, registra a publicação nele (andamento e avisos, como a atribuição sem atividades);
     * sem processo, só marca como tratada.
     */
    public function complete(string $id): array
    {
        $pub = $this->findActive($id);
        if ($pub->status === 'ASSIGNED') {
            throw Errors::conflict('PUBLICATION_ALREADY_ASSIGNED', 'Esta publicação já foi concluída.');
        }
        // Processo vinculado (inclusive pelo vínculo automático) que foi excluído ou que o usuário não vê:
        // conclui sem registrar nele, em vez de travar a publicação em "Processo não encontrado".
        $matter = Js::truthy($pub->matterId) ? Matter::query()->where('id', $pub->matterId)->whereNull('deletedAt')->where(ActivityUtils::visibleMatterWhere(Ctx::member()))->first(['id']) : null;
        if ($matter) {
            return $this->assign($id, ['matterId' => $matter->id, 'createActivities' => [], 'workflowId' => null]);
        }
        $done = Publication::query()->where('id', $id)->whereNotIn('status', ['ASSIGNED', 'EXCLUDED'])->update(['status' => 'ASSIGNED', 'treatedById' => Ctx::userId(), 'treatedAt' => Carbon::now()]);
        if (! $done) {
            throw Errors::conflict('PUBLICATION_ALREADY_ASSIGNED', 'Esta publicação já foi concluída.');
        }
        MarketingEvents::publicationTreated(Ctx::tenantId());
        $this->audit->log(['action' => 'publication.complete', 'entity' => 'Publication', 'entityId' => $id]);

        return $this->get($id);
    }

    /**
     * "Não é do escritório": a publicação chegou por engano. O conteúdo e os dados são apagados, com o andamento que o
     * vínculo criou; fica só o registro mínimo (status `EXCLUDED`) com o mesmo id, que impede a captura de trazê-la de
     * novo. Não aparece em nenhuma lista nem contagem.
     *
     * Atividades em aberto criadas dela continuariam na agenda, com lembrete e sem origem: sem `cancelActivities`, a
     * exclusão é recusada com a quantidade; `true` as cancela junto (se a pessoa puder cancelar todas) e `false` as mantém.
     *
     * @param  array{cancelActivities?: ?bool}  $b
     */
    public function exclude(string $id, array $b = []): array
    {
        $pub = $this->findActive($id);
        if ($pub->status === 'ASSIGNED') {
            throw Errors::conflict('PUBLICATION_ALREADY_ASSIGNED', 'Publicações concluídas não podem ser excluídas.');
        }
        $cancel = $b['cancelActivities'] ?? null;
        Db::tx(static function () use ($id, $cancel) {
            self::assertLinkVisible($id);
            $created = static fn () => Activity::query()->where('sourcePublicationId', $id)->where('status', 'OPEN')->where('type', '!=', 'RECORD')->whereNull('deletedAt');
            $open = $created()->where(ActivityUtils::visibleActivityWhere(Ctx::member()))->with('participants')->get()->all();
            // A publicação sem vínculo pode ter atividade em um processo que a pessoa não vê: excluir apagaria o texto dela.
            if ($created()->whereNotIn('id', array_column($open, 'id'))->exists()) {
                throw self::matterRestricted();
            }
            $activities = app(ActivitiesService::class);
            $blocked = array_filter($open, static fn (Activity $a) => ! $activities->perms(Ctx::member(), $a)['canComplete']);
            if ($open !== [] && ($cancel === null || ($cancel && $blocked !== []))) {
                throw self::openActivities(count($open), count($blocked));
            }
            foreach ($cancel ? $open : [] as $activity) {
                $activities->setStatus($activity->id, 'CANCELED', ['result' => 'A publicação de origem não era do escritório.']);
            }
            $removed = Publication::query()->where('id', $id)->whereNotIn('status', ['ASSIGNED', 'EXCLUDED'])
                ->update(['status' => 'EXCLUDED', 'content' => '', 'journal' => null, 'cnjNumber' => null, 'matterId' => null, 'treatedById' => Ctx::userId(), 'treatedAt' => Carbon::now()]);
            if (! $removed) {
                throw Errors::conflict('PUBLICATION_ALREADY_ASSIGNED', 'Publicações concluídas não podem ser excluídas.');
            }
            PublicationLink::removeMovement(Ctx::tenantId(), $id);
            // O resumo do Assistente repete partes, ato e prazo do texto apagado.
            CaptainPublicationTriage::query()->where('publicationId', $id)->delete();
        });
        MarketingEvents::publicationTreated(Ctx::tenantId());
        $this->audit->log(['action' => 'publication.exclude', 'entity' => 'Publication', 'entityId' => $id, 'after' => ['reason' => 'NOT_OURS']]);

        return ['id' => $id, 'excluded' => true];
    }

    /** @param  int  $blocked  quantas das $open a pessoa não pode cancelar */
    private static function openActivities(int $open, int $blocked): AppError
    {
        $message = 'Esta publicação tem '.($open === 1 ? '1 atividade' : "$open atividades").' em aberto na agenda';
        $all = $open === 1 ? 'la' : 'las';
        $message .= $blocked === 0
            ? '. Cancele-'.substr($all, 1).' antes de excluir a publicação.'
            : ', e você não tem permissão para '.($blocked === $open ? "cancelá-$all" : "cancelar $blocked delas").'. Peça ao responsável ou a um coordenador do escritório para cancelar antes de excluir a publicação.';

        return Errors::conflict('PUBLICATION_HAS_OPEN_ACTIVITIES', $message, ['openActivities' => $open, 'blockedActivities' => $blocked]);
    }

    /** Dispensar só trata a publicação: o vínculo com o processo e o andamento dela continuam. */
    public function discard(string $id): array
    {
        $pub = $this->findActive($id);
        if ($pub->status === 'ASSIGNED') {
            throw Errors::conflict('PUBLICATION_ALREADY_ASSIGNED', 'Publicações atribuídas não podem ser descartadas.');
        }
        $rejected = Publication::query()->where('id', $id)->whereNotIn('status', ['ASSIGNED', 'EXCLUDED'])->update(['status' => 'REJECTED', 'treatedById' => Ctx::userId(), 'treatedAt' => Carbon::now()]);
        if (! $rejected) {
            throw Errors::conflict('PUBLICATION_ALREADY_ASSIGNED', 'Publicações atribuídas não podem ser descartadas.');
        }
        MarketingEvents::publicationTreated(Ctx::tenantId());
        $this->audit->log(['action' => 'publication.discard', 'entity' => 'Publication', 'entityId' => $id]);

        return $this->get($id);
    }

    public function restore(string $id): array
    {
        $pub = Publication::query()->where('id', $id)->first();
        if (! $pub) {
            throw Errors::notFound('Publicação não encontrada.');
        }
        if ($pub->status !== 'REJECTED') {
            throw Errors::rule('PUBLICATION_NOT_REJECTED', 'Somente publicações descartadas podem ser restauradas.');
        }
        $restored = Publication::query()->where('id', $id)->where('status', 'REJECTED')->update(['status' => 'RECEIVED', 'treatedById' => null, 'treatedAt' => null]);
        if (! $restored) {
            throw Errors::rule('PUBLICATION_NOT_REJECTED', 'Somente publicações descartadas podem ser restauradas.');
        }
        $this->audit->log(['action' => 'publication.restore', 'entity' => 'Publication', 'entityId' => $id]);

        return $this->get($id);
    }
}
