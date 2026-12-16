<?php

namespace App\Modules\History;

use App\Core\Context\Ctx;
use App\Core\Errors\Errors;
use App\Core\Services\AuditService;
use App\Core\Services\FieldHistory;
use App\Core\Shared\Permissions;
use App\Models\AuditLog;
use App\Models\Consultation;
use App\Models\Contact;
use App\Models\CostCenter;
use App\Models\FinancialAccount;
use App\Models\FinancialCategory;
use App\Models\FinancialEntry;
use App\Models\Matter;
use App\Models\Team;
use App\Models\User;
use App\Modules\Activities\ActivityUtils;
use App\Modules\Matters\MatterAccess;
use App\Modules\Matters\MatterRows;
use Illuminate\Database\Eloquent\Model;
use Illuminate\Support\Carbon;

/**
 * Histórico de cada campo de uma ficha, lido da auditoria: quem mudou, quando, o valor anterior e o novo, e por onde
 * (pessoa, Captain, monitoramento, importação ou sistema). "Restaurar" volta o valor anterior de um campo e também
 * fica registrado. Ver o histórico exige ver a ficha; restaurar, poder editá-la.
 */
class HistoryService
{
    /** Prefixo das ações auditadas de cada ficha. */
    private const PREFIX = ['Contact' => 'contact', 'Matter' => 'matter', 'Consultation' => 'consultation', 'FinancialEntry' => 'financial.entry'];

    /** Ações que entram no histórico (além de `<prefixo>.create`). */
    private const CHANGES = ['update', 'restore', 'waiting'];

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
            [$old, $new] = FieldHistory::changes($model, is_array($row->before) ? $row->before : [], is_array($row->after) ? $row->after : []);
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
                    'restorable' => $canEdit && ! in_array($key, FieldHistory::NOT_RESTORABLE[$model] ?? [], true),
                ];
            }
        }

        return $this->decorate($model, $items);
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
        $ids = ['user' => [], 'team' => [], 'matter' => [], 'contact' => [], 'category' => [], 'account' => [], 'cost' => []];
        $kindOf = static fn (?string $f): ?string => match ($f) {
            'responsibleId' => 'user',
            'responsibleTeamId', 'teamId' => 'team',
            'matterId' => 'matter',
            'counterpartId', 'clientIds' => 'contact',
            'categoryId' => 'category',
            'accountId' => 'account',
            'costCenterId' => 'cost',
            default => null,
        };
        foreach ($items as $item) {
            if ($item['actorId']) {
                $ids['user'][] = $item['actorId'];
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
            'matter' => $ids['matter'] ? Matter::query()->whereIn('id', array_unique($ids['matter']))->pluck('title', 'id')->all() : [],
            'contact' => $ids['contact'] ? Contact::query()->whereIn('id', array_unique($ids['contact']))->pluck('name', 'id')->all() : [],
            'category' => $ids['category'] ? FinancialCategory::query()->whereIn('id', array_unique($ids['category']))->pluck('name', 'id')->all() : [],
            'account' => $ids['account'] ? FinancialAccount::query()->whereIn('id', array_unique($ids['account']))->pluck('name', 'id')->all() : [],
            'cost' => $ids['cost'] ? CostCenter::query()->whereIn('id', array_unique($ids['cost']))->pluck('name', 'id')->all() : [],
        ];
        $text = function (?string $field, mixed $v) use ($names, $kindOf): ?string {
            if ($v === null || $v === [] || $v === '') {
                return null;
            }
            $kind = $kindOf($field);
            if ($kind) {
                return implode(', ', array_map(static fn ($one) => $names[$kind][$one] ?? 'Registro removido', (array) $v));
            }

            return self::display($field, $v);
        };

        return array_map(static fn (array $item) => $item + [
            'actorName' => $item['actorId'] ? ($names['user'][$item['actorId']] ?? null) : null,
            'beforeText' => $item['kind'] === 'CHANGE' ? $text($item['field'], $item['before']) : null,
            'afterText' => $item['kind'] === 'CHANGE' ? $text($item['field'], $item['after']) : null,
        ], $items);
    }

    private const ENUMS = [
        'kind' => ['PERSON' => 'Pessoa física', 'COMPANY' => 'Pessoa jurídica'],
        'status' => ['ACTIVE' => 'Ativo', 'CLOSED' => 'Encerrado', 'ARCHIVED' => 'Arquivado'],
        'type' => ['LAWSUIT' => 'Judicial', 'CASE' => 'Caso'],
        'visibility' => ['PUBLIC' => 'Todos do escritório', 'PRIVATE' => 'Privado', 'TEAM' => 'Equipe'],
        'waitingOn' => ['CLIENT' => 'Aguardando o cliente', 'OFFICE' => 'Aguardando o escritório'],
        'instance' => ['FIRST' => '1ª instância', 'SECOND' => '2ª instância', 'SUPERIOR' => 'Tribunais superiores'],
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
        if ($field === 'value' && is_numeric($v)) {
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

    /**
     * Volta um campo ao valor anterior a uma alteração do histórico. A restauração também entra no histórico.
     *
     * @return list<array<string, mixed>>
     */
    public function restore(string $entity, string $id, string $auditId, string $field): array
    {
        $model = FieldHistory::ENTITIES[$entity];
        $record = $this->record($model, $id, true);
        if (! isset(FieldHistory::FIELDS[$model][$field]) || in_array($field, FieldHistory::NOT_RESTORABLE[$model] ?? [], true)) {
            throw Errors::field('field', 'Este campo não pode ser restaurado pelo histórico. Edite a ficha.');
        }
        $row = AuditLog::query()->where('id', $auditId)->where('entity', $model)->where('entityId', $record->getKey())->first();
        $before = is_array($row?->before) ? $row->before : null;
        if (! $row || $before === null || ! array_key_exists($field, $before)) {
            throw Errors::notFound('Alteração não encontrada no histórico.');
        }
        $value = $before[$field];
        $current = FieldHistory::snapshot($model, $record)[$field];
        if (FieldHistory::same(FieldHistory::normalize($value), $current)) {
            throw Errors::rule('HISTORY_SAME_VALUE', 'O campo já está com esse valor.');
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
}
