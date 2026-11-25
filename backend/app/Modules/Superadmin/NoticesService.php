<?php

namespace App\Modules\Superadmin;

use App\Core\Context\Ctx;
use App\Core\Database\Db;
use App\Core\Errors\Errors;
use App\Core\Services\AuditService;
use App\Core\Services\SettingsService;
use App\Core\Shared\Notices;
use App\Core\Support\Js;
use App\Models\PlatformNotice;
use App\Models\PlatformNoticeDismissal;
use Illuminate\Support\Carbon;

class NoticesService
{
    public function __construct(private AuditService $audit, private SettingsService $settings) {}

    public function list(): mixed
    {
        return PlatformNotice::admin()->orderBy('createdAt', 'desc')->orderBy('id', 'desc')->get();
    }

    /** Avisos do usuário. O modo manutenção vem primeiro e não pode ser fechado. */
    public function active(): mixed
    {
        $userId = Ctx::userId();
        $notices = PlatformNotice::admin()->where('enabled', true)->where('expiresAt', '>', Carbon::now())
            ->whereDoesntHave('dismissals', static fn ($d) => $d->where('userId', $userId))
            ->orderBy('createdAt', 'desc')->orderBy('id', 'desc')->get();
        $maintenance = $this->settings->get('maintenance', ['enabled' => false]);
        if (! ($maintenance['enabled'] ?? false)) {
            return $notices;
        }
        $now = Carbon::now();
        $text = isset($maintenance['message']) ? Js::trim((string) $maintenance['message']) : '';

        return [
            array_merge(Notices::NOTICE_DEFAULTS, [
                'id' => 'maintenance', 'icon' => 'wrench', 'dismissible' => false, 'createdAt' => $now, 'updatedAt' => $now,
                'text' => $text !== '' ? $text : 'A plataforma está em manutenção. Algumas funções podem ficar indisponíveis.',
                'expiresAt' => $now->copy()->addDay(),
            ]),
            ...$notices->all(),
        ];
    }

    public function save(array $input, ?string $id = null): PlatformNotice
    {
        $expiresAt = Carbon::parse($input['expiresAt'])->utc();
        if ($input['enabled'] && $expiresAt->lte(Carbon::now())) {
            throw Errors::field('expiresAt', 'O prazo de um aviso ativo deve estar no futuro.');
        }
        $before = $id ? PlatformNotice::admin()->find($id) : null;
        if ($id && ! $before) {
            throw Errors::notFound('Aviso não encontrado.');
        }
        $data = array_merge($input, ['expiresAt' => $expiresAt, 'buttonText' => $input['hasButton'] ? $input['buttonText'] : '', 'buttonUrl' => $input['hasButton'] ? $input['buttonUrl'] : '']);

        return Db::adminTx(function () use ($id, $before, $data) {
            $snapshot = $before?->toArray();
            if ($before) {
                $before->update($data);
                $after = $before;
            } else {
                $after = PlatformNotice::admin()->create($data);
            }
            $this->audit->log(['action' => $id ? 'notice.update' : 'notice.create', 'entity' => 'PlatformNotice', 'entityId' => $after->id, 'tenantId' => null, 'before' => $snapshot, 'after' => $after->toArray()]);

            return $after;
        });
    }

    public function remove(string $id): void
    {
        $before = PlatformNotice::admin()->find($id);
        if (! $before) {
            throw Errors::notFound('Aviso não encontrado.');
        }
        Db::adminTx(function () use ($id, $before) {
            $snapshot = $before->toArray();
            PlatformNotice::admin()->where('id', $id)->delete();
            $this->audit->log(['action' => 'notice.delete', 'entity' => 'PlatformNotice', 'entityId' => $id, 'tenantId' => null, 'before' => $snapshot]);
        });
    }

    public function dismiss(string $id): void
    {
        $notice = PlatformNotice::admin()->find($id);
        if (! $notice || ! $notice->enabled || $notice->expiresAt->lte(Carbon::now())) {
            throw Errors::notFound('Aviso não encontrado.');
        }
        if (! $notice->dismissible) {
            throw Errors::forbidden('Este aviso não pode ser fechado.');
        }
        $userId = Ctx::userId();
        PlatformNoticeDismissal::upsertOne(['noticeId' => $id, 'userId' => $userId], [], [], 'admin');
    }
}
