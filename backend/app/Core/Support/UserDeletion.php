<?php

namespace App\Core\Support;

use App\Core\Database\Db;
use App\Core\Errors\Errors;
use App\Core\Services\AuditService;
use App\Models\Alert;
use App\Models\MarketingConversion;
use App\Models\Membership;
use App\Models\PasswordResetToken;
use App\Models\SupportContact;
use App\Models\TeamMember;
use App\Models\Tenant;
use App\Models\TenantAttribution;
use App\Models\User;
use App\Modules\Marketing\GoogleAdsConversions;
use App\Modules\Support\SupportRetentionService;
use Illuminate\Database\Connection;
use Illuminate\Support\Carbon;
use Illuminate\Support\Facades\Log;
use LogicException;
use Throwable;

/**
 * Exclusão de uma conta de usuário com os vínculos dela: usada pelo Super Admin (Contas e usuários) e pela própria
 * pessoa (Meu perfil, exigência da App Store para apps com cadastro). As responsabilidades de cada escritório passam
 * a um administrador pelo `MemberRemoval`, com as mesmas recusas (LAST_ADMIN, LAST_COORDINATOR, OWNER_PROTECTED).
 */
final class UserDeletion
{
    /**
     * Chamar dentro de `Db::adminTx`, com o usuário já travado (`FOR UPDATE`).
     *
     * @param  array<string, mixed>  $auditAfter
     * @return array{photoKey: ?string, memberships: int, appleRefreshTokenEnc: ?string}
     */
    public static function deleteWithinTransaction(User $user, AuditService $audit, string $auditAction, array $auditAfter = []): array
    {
        $connection = Db::admin();
        if (! $connection instanceof Connection || $connection->transactionLevel() === 0) {
            throw new LogicException('A exclusão do usuário exige uma transação administrativa.');
        }
        if (Tenant::admin()->where('ownerUserId', $user->id)->count()) {
            throw Errors::rule('OWNER_PROTECTED', 'Transfira a titularidade dos escritórios antes de excluir este usuário.');
        }
        $memberships = Membership::admin()->where('userId', $user->id)->orderBy('tenantId', 'asc')->get();
        foreach ($memberships as $member) {
            Db::admin()->select('SELECT pg_advisory_xact_lock(hashtextextended(?, 0))', ["{$member->tenantId}:memberships"]);
            MemberRemoval::removeOfficeMembership($member->tenantId, $member->id);
        }
        // Capture os vínculos confirmados antes de a FK zerar userId. Uma coincidência de telefone não basta.
        $supportContacts = SupportContact::admin()->where('userId', $user->id)->whereIn('userLink', ['APP', 'VERIFIED'])
            ->orderBy('id')->lockForUpdate()->pluck('id')->all();
        self::erasePersonalAttribution($user->id);
        PasswordResetToken::admin()->where('userId', $user->id)->delete();
        TeamMember::admin()->where('userId', $user->id)->delete();
        Alert::admin()->where('userId', $user->id)->delete();
        User::admin()->where('id', $user->id)->delete();
        $audit->log(['action' => $auditAction, 'entity' => 'User', 'entityId' => $user->id, 'tenantId' => null, 'after' => ['removed' => true, 'memberships' => $memberships->count()] + $auditAfter]);

        if ($supportContacts !== []) {
            // Arquivos só saem depois do commit: uma recusa ou rollback da conta não pode apagar anexos.
            $connection->afterCommit(static fn () => self::eraseConfirmedSupportContacts($supportContacts));
        }

        // O acesso ao ID Apple é revogado depois do commit (`AppleIdService::revokeEncrypted`), exigência da App Store.
        return ['photoKey' => $user->photoKey, 'memberships' => $memberships->count(), 'appleRefreshTokenEnc' => $user->appleRefreshTokenEnc];
    }

    /** Remove a origem pessoal, mantendo os marcos e valores agregados do escritório. */
    private static function erasePersonalAttribution(string $userId): void
    {
        $tenantIds = TenantAttribution::admin()->where('userId', $userId)->orderBy('tenantId')->lockForUpdate()->pluck('tenantId')->all();
        if ($tenantIds === []) {
            return;
        }
        $now = Carbon::now();
        $fields = [
            'userId', 'utmSource', 'utmMedium', 'utmCampaign', 'utmTerm', 'utmContent', 'utmId',
            'gclid', 'gbraid', 'wbraid', 'fbclid', 'msclkid', 'partnerCode', 'referralCode', 'couponCode',
            'landingPage', 'referrerDomain', 'arrivedAt',
        ];
        TenantAttribution::admin()->whereIn('tenantId', $tenantIds)->where('userId', $userId)
            ->update(array_fill_keys($fields, null) + ['measurementDisabledAt' => $now, 'updatedAt' => $now]);
        // Inclui SENT: o CSV repete envios por sete dias. Faturas e seus dados comerciais ficam intactos.
        MarketingConversion::admin()->whereIn('tenantId', $tenantIds)->update([
            'status' => 'EXCLUDED', 'clickKind' => null, 'clickId' => null, 'clickAt' => null,
            'nextAttemptAt' => null, 'requestId' => null, 'lastResponse' => GoogleAdsConversions::DELETED_ACCOUNT_NOTE,
            'updatedAt' => $now,
        ]);
    }

    /** @param list<string> $contactIds */
    private static function eraseConfirmedSupportContacts(array $contactIds): void
    {
        foreach ($contactIds as $contactId) {
            try {
                Db::adminTx(static function () use ($contactId): void {
                    // Não apague um contato que tenha sido vinculado a outra conta depois do commit.
                    $contact = SupportContact::admin()->where('id', $contactId)->whereNull('userId')
                        ->whereIn('userLink', ['APP', 'VERIFIED'])->lockForUpdate()->first(['id']);
                    if ($contact) {
                        app(SupportRetentionService::class)->deleteContact($contactId, 'Exclusão da conta vinculada.');
                    }
                });
            } catch (Throwable $e) {
                // A conta já foi excluída. A rotina existente de anexos também opera em melhor esforço.
                Log::warning('Exclusão de conta: limpeza do contato de suporte não concluída.', [
                    'contactId' => $contactId, 'exception' => $e::class,
                ]);
            }
        }
    }
}
