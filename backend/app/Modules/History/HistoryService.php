<?php

namespace App\Modules\History;

use App\Core\Context\Ctx;
use App\Core\Errors\Errors;
use App\Core\Services\AuditService;
use App\Core\Services\FieldHistory;
use App\Core\Shared\Enums;
use App\Core\Shared\Permissions;
use App\Models\AuditLog;
use App\Models\Consultation;
use App\Models\Contact;
use App\Models\CostCenter;
use App\Models\Court;
use App\Models\FinancialAccount;
use App\Models\FinancialCategory;
use App\Models\FinancialEntry;
use App\Models\Matter;
use App\Models\Membership;
use App\Models\StakeholderRole;
use App\Models\Team;
use App\Models\User;
use App\Modules\Activities\ActivityUtils;
use App\Modules\Contacts\PartyDocuments;
use App\Modules\Contacts\Schemas as ContactSchemas;
use App\Modules\Financial\EntriesService;
use App\Modules\Matters\MatterAccess;
use App\Modules\Matters\MatterRows;
use Illuminate\Database\Eloquent\Model;
use Illuminate\Support\Carbon;

/**
 * Histórico de cada campo de uma ficha, lido da auditoria: quem mudou, quando, o valor anterior e o novo, e por onde
 * (pessoa, Assistente, monitoramento, importação ou sistema). "Restaurar" volta o valor anterior de um campo e também
 * fica registrado. Ver o histórico exige ver a ficha; restaurar, poder editá-la.
 */
class HistoryService
{
    /** Prefixo das ações auditadas de cada ficha. */
    private const PREFIX = ['Contact' => 'contact', 'Matter' => 'matter', 'Consultation' => 'consultation', 'FinancialEntry' => 'financial.entry'];

    /** Ações que entram no histórico (além de `<prefixo>.create`); encerrar, reabrir e apensar também mudam campos da ficha. */
    private const CHANGES = ['update', 'restore', 'waiting', 'close', 'reopen', 'attach', 'detach'];

    /** Cobrança emitida e ainda ativa no provedor (mesma regra de EntriesService). */
    private const INACTIVE_CHARGE = ['CANCELED', 'DELETED', 'REFUNDED'];

    /** Responsável do processo: pessoa e equipe andam juntas (uma ou outra), como na ficha. */
    private const MATTER_RESPONSIBLE = ['responsibleId', 'responsibleTeamId'];

    private const LIMIT = 300;

    public function __construct(private AuditService $audit, private MatterAccess $matters) {}

    /** Ficha que a pessoa vê (ou edita, com `$edit`). */
    private function record(string $model, string $id, bool $edit): Model
    {
        $member = Ctx::member();
        switch ($model) {
            case 'Contact':
                $row = Contact::query()->where('id', $id)->whereNull('deletedAt')->first();
                if (! $row) {
                    throw Errors::notFound('Contato não encontrado.');
                }
                if ($edit && ! Permissions::canEditRecord($member, ['createdById' => $row->createdById])) {
                    throw Errors::forbidden('Você não tem permissão para editar este contato.');
                }

                return $row;
            case 'Matter':
                return $edit ? $this->matters->getEditable($id) : $this->matters->getVisible($id);
            case 'Consultation':
                $row = Consultation::query()->where('id', $id)->whereNull('deletedAt')->where(ActivityUtils::visibleConsultationWhere($member))->first();
                if (! $row) {
                    throw Errors::notFound('Atendimento não encontrado.');
                }
                if ($edit && ! Permissions::canEditRecord($member, $row)) {
                    throw Errors::forbidden();
                }

                return $row;
            default:
                // Lançamento: o histórico segue a permissão do financeiro, como a própria ficha.
                if (! Permissions::can($member, 'financial.access')) {
                    throw Errors::forbidden();
                }
                $row = FinancialEntry::query()->where('id', $id)->whereNull('deletedAt')->first();
                if (! $row) {
                    throw Errors::notFound('Lançamento não encontrado.');
                }
                if ($edit && $row->transferId) {
                    throw Errors::forbidden();
                }

                return $row;
        }
    }

    /** @return list<array<string, mixed>> */
    public function list(string $entity, string $id, ?string $field = null): array
    {
        $model = FieldHistory::ENTITIES[$entity];
        $record = $this->record($model, $id, false);
        $canEdit = $this->canEdit($model, $id);
        $prefix = self::PREFIX[$model];
        $actions = [$prefix.'.create', ...array_map(static fn ($a) => "$prefix.$a", self::CHANGES)];
        if ($model === 'Matter') {
            $actions[] = PartyDocuments::PARTY_ADDED;
        }
        $rows = AuditLog::query()->where('entity', $model)->where('entityId', $record->getKey())->whereIn('action', $actions)
            ->orderByDesc('createdAt')->orderByDesc('id')->limit(self::LIMIT)->get();
        $items = [];
        foreach ($rows as $row) {
            $base = [
                'auditId' => $row->id,
                'at' => $row->createdAt?->copy()->utc()->format('Y-m-d\TH:i:s.v\Z'),
                'actorId' => $row->actorId,
                'source' => $row->source ?? ($row->actorId ? 'PERSON' : 'SYSTEM'),
                'restored' => str_ends_with($row->action, '.restore'),
            ];
            if (str_ends_with($row->action, '.create')) {
                if ($field === null) {
                    $items[] = $base + ['kind' => 'CREATE', 'field' => null, 'label' => 'Cadastro', 'before' => null, 'after' => null, 'restorable' => false];
                }

                continue;
            }
            $after = is_array($row->after) ? $row->after : [];
            if ($row->action === PartyDocuments::PARTY_ADDED) {
                // Parte que o monitoramento incluiu: o registro guarda a própria parte.
                $after = ['parties' => [$after]];
            }
            [$old, $new] = FieldHistory::changes($model, is_array($row->before) ? $row->before : [], $after);
            foreach ($new as $key => $value) {
                if ($field !== null && $key !== $field) {
                    continue;
                }
                $items[] = $base + [
                    'kind' => 'CHANGE',
                    'field' => $key,
                    'label' => FieldHistory::FIELDS[$model][$key],
                    'before' => $old[$key] ?? null,
                    'after' => $value,
                    'restorable' => $canEdit && $this->restorable($model, $record, $key),
                ];
            }
        }

        return $this->decorate($model, $items);
    }

    /** O campo volta pelo histórico? Fora da lista fixa, o contato do lançamento com cobrança ativa ou fatura não volta. */
    private function restorable(string $model, Model $record, string $field): bool
    {
        if (in_array($field, FieldHistory::NOT_RESTORABLE[$model] ?? [], true)) {
            return false;
        }
        if ($model === 'FinancialEntry' && $field === 'counterpartId') {
            $charged = $record->chargeExternalId && ! in_array($record->chargeStatus ?? '', self::INACTIVE_CHARGE, true);

            return ! $charged && ! $record->billId;
        }

        return true;
    }

    private function canEdit(string $model, string $id): bool
    {
        try {
            $this->record($model, $id, true);

            return true;
        } catch (\Throwable) {
            return false;
        }
    }

    /**
     * Nome de quem alterou e o texto de cada valor (pessoas, equipes, processos, contatos, categorias e contas pelo nome;
     * sim/não; datas no formato do Brasil; listas resumidas).
     *
     * @param  list<array<string, mixed>>  $items
     * @return list<array<string, mixed>>
     */
    private function decorate(string $model, array $items): array
    {
        $ids = ['user' => [], 'team' => [], 'matter' => [], 'contact' => [], 'category' => [], 'account' => [], 'cost' => [], 'court' => [], 'role' => []];
        $kindOf = static fn (?string $f): ?string => match ($f) {
            'responsibleId' => 'user',
            'responsibleTeamId', 'teamId' => 'team',
            'matterId', 'parentMatterId' => 'matter',
            'counterpartId', 'clientIds' => 'contact',
            'categoryId' => 'category',
            'accountId' => 'account',
            'costCenterId' => 'cost',
            'courtId' => 'court',
            default => null,
        };
        foreach ($items as $item) {
            if ($item['actorId']) {
                $ids['user'][] = $item['actorId'];
            }
            if ($item['field'] === 'parties') {
                foreach ([...(array) $item['before'], ...(array) $item['after']] as $party) {
                    $ids['contact'][] = $party['contactId'];
                    if ($party['roleId'] ?? null) {
                        $ids['role'][] = $party['roleId'];
                    }
                }
            }
            $kind = $kindOf($item['field']);
            if ($kind) {
                foreach ([$item['before'], $item['after']] as $v) {
                    foreach ((array) $v as $one) {
                        if (is_string($one) && $one !== '') {
                            $ids[$kind][] = $one;
                        }
                    }
                }
            }
        }
        $names = [
            'user' => $ids['user'] ? User::admin()->whereIn('id', array_unique($ids['user']))->pluck('name', 'id')->all() : [],
            'team' => $ids['team'] ? Team::query()->whereIn('id', array_unique($ids['team']))->pluck('name', 'id')->all() : [],
            // Processo que a pessoa não vê (privado, de outra equipe) aparece sem o nome.
            'matter' => $ids['matter'] ? Matter::query()->whereIn('id', array_unique($ids['matter']))->where(ActivityUtils::visibleMatterWhere(Ctx::member()))->pluck('title', 'id')->all() : [],
            'contact' => $ids['contact'] ? Contact::query()->whereIn('id', array_unique($ids['contact']))->pluck('name', 'id')->all() : [],
            'category' => $ids['category'] ? FinancialCategory::query()->whereIn('id', array_unique($ids['category']))->pluck('name', 'id')->all() : [],
            'account' => $ids['account'] ? FinancialAccount::query()->whereIn('id', array_unique($ids['account']))->pluck('name', 'id')->all() : [],
            'cost' => $ids['cost'] ? CostCenter::query()->whereIn('id', array_unique($ids['cost']))->pluck('name', 'id')->all() : [],
            'court' => $ids['court'] ? Court::admin()->whereIn('id', array_unique($ids['court']))->pluck('code', 'id')->all() : [],
            'role' => $ids['role'] ? StakeholderRole::query()->whereIn('id', array_unique($ids['role']))->pluck('name', 'id')->all() : [],
        ];
        $text = function (?string $field, mixed $v) use ($names, $kindOf): ?string {
            if ($v === null || $v === [] || $v === '') {
                return null;
            }
            if ($field === 'parties') {
                return implode('; ', array_map(static fn ($party) => self::partyText($party, $names['contact'], $names['role']), (array) $v));
            }
            $kind = $kindOf($field);
            if ($kind) {
                $missing = $kind === 'matter' ? 'Processo restrito' : 'Registro removido';

                return implode(', ', array_map(static fn ($one) => $names[$kind][$one] ?? $missing, (array) $v));
            }

            return self::display($field, $v);
        };

        return array_map(static fn (array $item) => $item + [
            'actorName' => $item['actorId'] ? ($names['user'][$item['actorId']] ?? null) : null,
            'beforeText' => $item['kind'] === 'CHANGE' ? $text($item['field'], $item['before']) : null,
            'afterText' => $item['kind'] === 'CHANGE' ? $text($item['field'], $item['after']) : null,
        ], $items);
    }

    /**
     * Uma parte por extenso: "Ana Souza (Autor, polo ativo, cliente principal)".
     *
     * @param  array<string, mixed>  $party
     * @param  array<string, string>  $contacts
     * @param  array<string, string>  $roles
     */
    private static function partyText(array $party, array $contacts, array $roles): string
    {
        $details = array_filter([
            $roles[$party['roleId'] ?? ''] ?? $party['role'] ?? null,
            ['ACTIVE' => 'polo ativo', 'PASSIVE' => 'polo passivo'][$party['pole'] ?? ''] ?? null,
            ($party['isMainClient'] ?? false) ? 'cliente principal' : (($party['isClient'] ?? false) ? 'cliente' : null),
        ]);

        return ($contacts[$party['contactId'] ?? ''] ?? 'Registro removido').($details !== [] ? ' ('.implode(', ', $details).')' : '');
    }

    private const ENUMS = [
        'kind' => ['PERSON' => 'Pessoa física', 'COMPANY' => 'Pessoa jurídica'],
        'status' => ['ACTIVE' => 'Ativo', 'CLOSED' => 'Encerrado', 'ARCHIVED' => 'Arquivado'],
        'gender' => ['F' => 'Feminino', 'M' => 'Masculino', 'O' => 'Outro'],
        'maritalStatus' => ['SINGLE' => 'Solteiro(a)', 'MARRIED' => 'Casado(a)', 'STABLE_UNION' => 'União estável', 'DIVORCED' => 'Divorciado(a)', 'SEPARATED' => 'Separado(a)', 'WIDOWED' => 'Viúvo(a)'],
        'treatment' => ContactSchemas::CONTACT_TREATMENT_LABEL,
        'type' => Enums::MATTER_TYPE_LABEL,
        'visibility' => ['PUBLIC' => 'Todos do escritório', 'PRIVATE' => 'Privado', 'TEAM' => 'Equipe'],
        'waitingOn' => ['CLIENT' => 'Aguardando o cliente', 'OFFICE' => 'Aguardando o escritório'],
        'instance' => Enums::INSTANCE_LABEL,
    ];

    private static function display(?string $field, mixed $v): string
    {
        if (is_bool($v)) {
            return $v ? 'Sim' : 'Não';
        }
        if (is_string($v) && isset(self::ENUMS[$field][$v])) {
            return self::ENUMS[$field][$v];
        }
        if (is_string($v) && preg_match('/^(\d{4})-(\d{2})-(\d{2})(T|$)/', $v, $m)) {
            return "$m[3]/$m[2]/$m[1]";
        }
        if (in_array($field, ['value', 'claimValue', 'convictionValue'], true) && is_numeric($v)) {
            return 'R$ '.number_format((float) $v, 2, ',', '.');
        }
        if (is_array($v)) {
            $parts = [];
            foreach ($v as $key => $one) {
                if (is_array($one)) {
                    $parts[] = (string) ($one['number'] ?? $one['address'] ?? $one['street'] ?? implode(' ', array_filter(array_map(static fn ($x) => is_scalar($x) ? (string) $x : '', $one))));
                } elseif (is_scalar($one) && $one !== '') {
                    $parts[] = is_string($key) ? strtoupper($key).' '.$one : (string) $one;
                }
            }

            return implode(' · ', array_filter($parts, static fn ($p) => trim($p) !== ''));
        }

        return (string) $v;
    }

    /** Responsável restaurado: uma pessoa ativa do escritório ou uma equipe que ainda existe (ao menos um dos dois). */
    private function checkResponsible(?string $userId, ?string $teamId): void
    {
        if (! $userId && ! $teamId) {
            throw Errors::rule('HISTORY_RESPONSIBLE_REQUIRED', 'O processo ficaria sem responsável. Edite a ficha para escolher um.');
        }
        if ($userId && ! Membership::query()->where('userId', $userId)->where('status', 'ACTIVE')->where('isCustomerPortal', false)->exists()) {
            throw Errors::rule('HISTORY_RESPONSIBLE_INACTIVE', 'A pessoa responsável anterior não está mais ativa no escritório. Edite a ficha para escolher outra.');
        }
        if ($teamId && ! Team::query()->where('id', $teamId)->exists()) {
            throw Errors::rule('HISTORY_RESPONSIBLE_INACTIVE', 'A equipe responsável anterior não existe mais. Edite a ficha para escolher outra.');
        }
    }

    /**
     * Volta um campo ao valor anterior a uma alteração do histórico. A restauração também entra no histórico.
     *
     * @return list<array<string, mixed>>
     */
    public function restore(string $entity, string $id, string $auditId, string $field): array
    {
        $model = FieldHistory::ENTITIES[$entity];
        $record = $this->record($model, $id, true);
        if (! isset(FieldHistory::FIELDS[$model][$field]) || ! $this->restorable($model, $record, $field)) {
            throw Errors::field('field', 'Este campo não pode ser restaurado pelo histórico. Edite a ficha.');
        }
        $row = AuditLog::query()->where('id', $auditId)->where('entity', $model)->where('entityId', $record->getKey())->first();
        $before = is_array($row?->before) ? $row->before : null;
        if (! $row || $before === null || ! array_key_exists($field, $before)) {
            throw Errors::notFound('Alteração não encontrada no histórico.');
        }
        $value = $before[$field];
        if (self::redacted($value)) {
            // Registro antigo com parte ocultada no log: restaurar gravaria o marcador no lugar do dado.
            throw Errors::rule('HISTORY_REDACTED', 'Esta alteração não guardou o valor completo. Edite a ficha.');
        }
        $current = FieldHistory::snapshot($model, $record)[$field];
        if (FieldHistory::same(FieldHistory::normalize($value), $current, $field)) {
            throw Errors::rule('HISTORY_SAME_VALUE', 'O campo já está com esse valor.');
        }
        if ($model === 'Matter' && in_array($field, self::MATTER_RESPONSIBLE, true)) {
            // Pessoa e equipe responsáveis voltam juntas, do mesmo momento, e continuam valendo (uma ou outra).
            $pair = [];
            foreach (self::MATTER_RESPONSIBLE as $key) {
                $pair[$key] = array_key_exists($key, $before) ? $before[$key] : $record->{$key};
            }
            $this->checkResponsible($pair['responsibleId'], $pair['responsibleTeamId']);
            Matter::query()->where('id', $record->getKey())->update($pair + ['version' => MatterRows::bumpVersion()]);
            $restoredBefore = array_intersect_key(FieldHistory::snapshot($model, $record), $pair);
            $this->audit->log([
                'action' => 'matter.restore', 'entity' => $model, 'entityId' => $record->getKey(),
                'before' => $restoredBefore, 'after' => $pair, 'reason' => 'Restaurado do histórico',
            ]);

            return $this->list($entity, $id, $field);
        }
        // Categoria, centro de custo, conta, contato e processo do lançamento: só voltam se ainda existem e estão ativos
        // (contato fora da lixeira, processo visível), como na edição.
        if ($model === 'FinancialEntry' && in_array($field, ['categoryId', 'costCenterId', 'accountId', 'counterpartId', 'matterId'], true) && is_string($value) && $value !== '') {
            app(EntriesService::class)->assertRefs([$field => $value]);
        }
        // Responsável do atendimento: só volta quem segue ativo no escritório (fora do Portal), como no processo.
        if ($model === 'Consultation' && $field === 'responsibleId') {
            if (! is_string($value) || $value === '') {
                throw Errors::rule('HISTORY_RESPONSIBLE_REQUIRED', 'O atendimento ficaria sem responsável. Edite a ficha para escolher um.');
            }
            $this->checkResponsible($value, null);
        }
        if ($model === 'Matter') {
            Matter::query()->where('id', $record->getKey())->update([$field => $value, 'version' => MatterRows::bumpVersion()]);
        } else {
            $record->{$field} = $field === 'birthDate' && is_string($value) ? Carbon::parse($value) : $value;
            $record->save();
        }
        $this->audit->log([
            'action' => self::PREFIX[$model].'.restore', 'entity' => $model, 'entityId' => $record->getKey(),
            'before' => [$field => $current], 'after' => [$field => $value], 'reason' => 'Restaurado do histórico',
        ]);

        return $this->list($entity, $id, $field);
    }

    private static function redacted(mixed $value): bool
    {
        if (is_array($value)) {
            foreach ($value as $item) {
                if (self::redacted($item)) {
                    return true;
                }
            }

            return false;
        }

        return $value === '[REDACTED]';
    }
}
