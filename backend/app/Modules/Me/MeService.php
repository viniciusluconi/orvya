<?php

namespace App\Modules\Me;

use App\Core\Context\Ctx;
use App\Core\Database\Db;
use App\Core\Errors\Errors;
use App\Core\Http\UploadFile;
use App\Core\Services\AuditService;
use App\Core\Services\StorageService;
use App\Core\Support\Js;
use App\Core\Support\PreferenceView;
use App\Models\Membership;
use App\Models\User;
use App\Models\UserPreference;
use App\Modules\Auth\AuthService;
use Closure;
use Illuminate\Support\Carbon;
use Psr\Http\Message\StreamInterface;
use stdClass;
use Throwable;

/** Meu perfil e preferências do usuário logado. Dados globais do usuário: conexão administrativa e auditoria. */
class MeService
{
    private const PHOTO_MIME = ['image/jpeg', 'image/png', 'image/webp'];

    public function __construct(private AuditService $audit, private StorageService $storage) {}

    private static function isObj(mixed $v): bool
    {
        // Objetos JSON chegam como array associativo; `{}` e `[]` são indistinguíveis após o decode e valem como objeto vazio.
        return $v instanceof stdClass || (is_array($v) && ($v === [] || ! array_is_list($v)));
    }

    /** Deep merge simples (objetos), usado nas preferências de notificação. */
    private static function merge(mixed $base, mixed $patch): mixed
    {
        if (! self::isObj($base) || ! self::isObj($patch)) {
            return $patch;
        }
        $base = (array) $base;
        $out = $base;
        foreach ((array) $patch as $k => $v) {
            $out[$k] = self::isObj($v) && self::isObj($base[$k] ?? null) ? self::merge($base[$k], $v) : $v;
        }

        return $out === [] ? new stdClass : $out;
    }

    /** @return array{id: string, name: string, nickname: ?string, email: string, hasPhoto: bool} */
    public function profile(): array
    {
        $u = User::admin()->findOrFail(Ctx::userId());

        return ['id' => $u->id, 'name' => $u->name, 'nickname' => $u->nickname, 'email' => $u->email, 'hasPhoto' => Js::truthy($u->photoKey)];
    }

    public function updateProfile(array $input): array
    {
        $before = $this->profile();
        User::admin()->findOrFail(Ctx::userId())->update(['name' => $input['name'], 'nickname' => $input['nickname'] ?? null]);
        $after = $this->profile();
        $this->audit->log(['action' => 'user.profile.update', 'entity' => 'User', 'entityId' => $after['id'], 'before' => $before, 'after' => $after]);

        return $after;
    }

    /** @return array{adMeasurementOptOut: bool, since: ?string} */
    public function privacy(): array
    {
        $at = User::admin()->where('id', Ctx::userId())->value('adMeasurementOptOutAt');

        return ['adMeasurementOptOut' => $at !== null, 'since' => $at ? Carbon::parse($at)->utc()->format('Y-m-d\TH:i:s.v\Z') : null];
    }

    /**
     * Oposição à medição de anúncios: com a marca, nenhuma conversão com os dados desta pessoa (ou do escritório que ela
     * cadastrou) é enviada às plataformas de anúncio. Vale para os envios futuros.
     *
     * @return array{adMeasurementOptOut: bool, since: ?string}
     */
    public function updatePrivacy(bool $optOut): array
    {
        $userId = Ctx::userId();
        $before = $this->privacy();
        if ($before['adMeasurementOptOut'] !== $optOut) {
            User::admin()->where('id', $userId)->update(['adMeasurementOptOutAt' => $optOut ? Carbon::now() : null]);
            $this->audit->log(['action' => 'user.privacy.update', 'entity' => 'User', 'entityId' => $userId, 'tenantId' => null, 'before' => $before, 'after' => ['adMeasurementOptOut' => $optOut]]);
        }

        return $this->privacy();
    }

    /** @return array{hasPhoto: true} */
    public function setPhoto(?UploadFile $file): array
    {
        if (! $file) {
            throw Errors::field('file', 'Selecione uma imagem.');
        }
        if (! in_array($file->mimetype, self::PHOTO_MIME, true)) {
            throw Errors::field('file', 'Formato inválido. Envie uma imagem JPG, PNG ou WEBP.');
        }
        if ($file->size > 5 * 1024 * 1024) {
            throw Errors::field('file', 'A imagem deve ter no máximo 5 MB.');
        }
        $userId = Ctx::userId();
        $user = User::admin()->findOrFail($userId);
        $key = $this->storage->key(null, "avatars/$userId", $file->originalname);
        $this->storage->put($key, $file->buffer, $file->mimetype);
        $previous = $user->photoKey;
        $user->update(['photoKey' => $key]);
        if ($previous) {
            $this->removeQuietly($previous);
        }
        $this->audit->log(['action' => 'user.photo.update', 'entity' => 'User', 'entityId' => $userId]);

        return ['hasPhoto' => true];
    }

    private function removeQuietly(string $key): void
    {
        try {
            $this->storage->remove($key);
        } catch (Throwable) {
            // Objeto órfão não impede a operação.
        }
    }

    public function removePhoto(): void
    {
        $userId = Ctx::userId();
        $user = User::admin()->findOrFail($userId);
        if ($user->photoKey) {
            $previous = $user->photoKey;
            $user->update(['photoKey' => null]);
            $this->removeQuietly($previous);
            $this->audit->log(['action' => 'user.photo.remove', 'entity' => 'User', 'entityId' => $userId]);
        }
    }

    /** @return array{body: StreamInterface, contentType: ?string, size: ?int} */
    public function photo(?string $userId = null): array
    {
        $userId ??= Ctx::userId();
        $photoKey = User::admin()->where('id', $userId)->value('photoKey');
        if (! $photoKey) {
            throw Errors::notFound('Foto não encontrada.');
        }

        return $this->storage->get($photoKey);
    }

    /** Foto de outro usuário do mesmo escritório (avatares). Convite não aceito não autoriza ver a identidade global. */
    public function memberPhoto(string $userId): array
    {
        $member = Membership::query()->where('userId', $userId)->where(static fn ($q) => $q->where('status', 'ACTIVE')->orWhereNotNull('acceptedAt'))->first();
        if (! $member) {
            throw Errors::notFound('Foto não encontrada.');
        }

        return $this->photo($userId);
    }

    public function preferences(): UserPreference
    {
        $userId = Ctx::userId();
        $existing = UserPreference::admin()->find($userId);
        if ($existing) {
            return $existing;
        }

        // A atribuição idempotente permite ON CONFLICT nativo sem substituir preferências.
        return UserPreference::upsertOne(['userId' => $userId], AuthService::defaultPreferences($userId), ['userId' => $userId], 'admin');
    }

    /** Resposta ao cliente: em impersonação, o token do feed (credencial permanente) fica de fora. */
    private function preferencesView(UserPreference $p): array
    {
        $ctx = Ctx::get();

        return PreferenceView::forContext($p, $ctx->tenantId, ! $ctx->impersonatedBy);
    }

    public function preferencesForClient(): array
    {
        return $this->preferencesView($this->preferences());
    }

    private function mutatePreferences(Closure $fn): mixed
    {
        $userId = Ctx::userId();

        return Db::adminTx(function () use ($fn, $userId) {
            Db::admin()->statement('SELECT pg_advisory_xact_lock(hashtextextended(?, 0))', ["$userId:preferences"]);

            return $fn($this->preferences());
        });
    }

    public function updatePreferences(array $input): array
    {
        return $this->mutatePreferences(function (UserPreference $before) use ($input) {
            $data = [];
            if (Js::truthy($input['timezone'] ?? null)) {
                $data['timezone'] = $input['timezone'];
            }
            if (Js::truthy($input['notificationPrefs'] ?? null)) {
                $data['notificationPrefs'] = self::merge($before->notificationPrefs, $input['notificationPrefs']);
            }
            if (Js::truthy($input['widgetsConfig'] ?? null)) {
                $data['widgetsConfig'] = array_merge((array) $before->widgetsConfig, (array) $input['widgetsConfig']);
            }
            $beforeState = ['timezone' => $before->timezone, 'notificationPrefs' => $before->notificationPrefs];
            if ($data !== []) {
                $before->update($data);
            }
            $this->audit->log(['action' => 'user.preferences.update', 'entity' => 'UserPreference', 'entityId' => $before->userId, 'before' => $beforeState, 'after' => ['timezone' => $before->timezone, 'notificationPrefs' => $before->notificationPrefs]]);

            return $this->preferencesView($before);
        });
    }

    /**
     * Dicas e onboarding são guardados por escritório, mas as rotas de `/me` dispensam escritório (`#[NoTenant]`).
     * Sem escritório ativo, responde o mesmo 403 `NO_TENANT` do `AuthGuard`; no original, a falta virava 500.
     */
    private static function activeTenantId(): string
    {
        return Ctx::get()->tenantId ?? throw Errors::noTenant();
    }

    /** @return array{helpTipsSeen: list<string>} */
    public function dismissHelpTip(string $key): array
    {
        $prefix = 'v2:'.self::activeTenantId().':';

        return $this->mutatePreferences(function (UserPreference $p) use ($key, $prefix) {
            $k = $prefix.mb_substr($key, 0, 80 - strlen($prefix));
            $seen = $p->helpTipsSeen;
            if (! in_array($k, $seen, true)) {
                Db::admin()->update('UPDATE "UserPreference" SET "helpTipsSeen" = array_append("helpTipsSeen", ?::text) WHERE "userId" = ?', [$k, $p->userId]);
            }
            $unique = array_values(array_unique([...$seen, $k]));
            $own = array_values(array_filter($unique, static fn ($t) => str_starts_with($t, $prefix)));

            return ['helpTipsSeen' => array_map(static fn ($t) => substr($t, strlen($prefix)), $own)];
        });
    }

    /** Dicas dispensadas no escritório do contexto, sem o prefixo: as dos outros escritórios do usuário não saem. @return list<string> */
    private static function tenantTips(UserPreference $p, string $tenantId): array
    {
        $prefix = "v2:$tenantId:";
        $own = array_values(array_filter($p->helpTipsSeen, static fn ($t) => str_starts_with($t, $prefix)));

        return array_map(static fn ($t) => substr($t, strlen($prefix)), $own);
    }

    /** @return array{state: mixed, helpTipsSeen: list<string>} */
    public function onboarding(): array
    {
        $tenantId = self::activeTenantId();
        $p = $this->preferences();
        $state = is_array($p->onboardingState) ? $p->onboardingState : [];

        return ['state' => $state['v2'][$tenantId] ?? new stdClass, 'helpTipsSeen' => self::tenantTips($p, $tenantId)];
    }

    /** @return array{state: mixed, helpTipsSeen: list<string>} */
    public function completeOnboardingStep(string $module, string $step): array
    {
        $tenantId = self::activeTenantId();

        return $this->mutatePreferences(function (UserPreference $p) use ($module, $step, $tenantId) {
            $root = is_array($p->onboardingState) ? $p->onboardingState : [];
            $state = $root['v2'][$tenantId] ?? [];
            $state = is_array($state) ? $state : [];
            $moduleKey = mb_substr($module, 0, 40);
            $mod = (array) ($state[$moduleKey] ?? []);
            if (! Js::truthy($mod[$step] ?? null)) {
                $mod[mb_substr($step, 0, 60)] = Js::isoFromMs(Js::now());
            }
            $next = array_merge($state, [$moduleKey => $mod]);
            $v2 = is_array($root['v2'] ?? null) ? $root['v2'] : [];
            $p->update(['onboardingState' => array_merge($root, ['v2' => array_merge($v2, [$tenantId => $next])])]);

            // Mesmo formato de GET /me/onboarding: só as dicas deste escritório.
            return ['state' => $next, 'helpTipsSeen' => self::tenantTips($p, $tenantId)];
        });
    }

    private function icalUrl(string $token): string
    {
        return config('orvya.app_url')."/api/v1/ical/$token.ics";
    }

    /** O feed cobre todos os escritórios do usuário e sobrevive à sessão: não é entregue em impersonação. */
    private function assertNotImpersonating(): void
    {
        if (Ctx::get()->impersonatedBy) {
            throw Errors::notFound();
        }
    }

    /** @return array{url: string, webcalUrl: string} */
    private function icalPayload(string $token): array
    {
        $url = $this->icalUrl($token);

        return ['url' => $url, 'webcalUrl' => preg_replace('/^https?:/', 'webcal:', $url)];
    }

    public function icalUrlGet(): array
    {
        $this->assertNotImpersonating();

        return $this->icalPayload($this->preferences()->icalToken);
    }

    public function rotateIcal(): array
    {
        $this->assertNotImpersonating();
        $p = $this->preferences();
        $token = AuthService::newIcalToken();
        $p->update(['icalToken' => $token]);
        $this->audit->log(['action' => 'user.ical.rotate', 'entity' => 'UserPreference', 'entityId' => $p->userId]);

        return $this->icalPayload($token);
    }
}
