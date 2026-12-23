<?php

namespace App\Modules\Me;

use App\Core\Context\Ctx;
use App\Core\Database\Db;
use App\Core\Errors\AppError;
use App\Core\Errors\Errors;
use App\Core\Services\AppleIdService;
use App\Core\Services\AuditService;
use App\Core\Services\MailService;
use App\Core\Services\MailTemplates;
use App\Core\Services\RateLimitService;
use App\Core\Services\StorageService;
use App\Core\Support\MemberRemoval;
use App\Core\Support\UserDeletion;
use App\Models\Membership;
use App\Models\Tenant;
use App\Models\User;
use App\Modules\Auth\AuthService;
use Throwable;

/**
 * Exclusão da própria conta (Meu perfil e app do iPhone; App Review 5.1.1(v)).
 *
 * - IMMEDIATE: a conta e os vínculos saem na hora, pela mesma rotina do Super Admin (`UserDeletion`); as
 *   responsabilidades de cada escritório passam a um administrador.
 * - REQUEST: titular de escritório. O escritório (com os dados dos clientes e a assinatura) não pode sumir junto sem
 *   decisão sobre exportação, transferência ou encerramento: o pedido vai ao suporte do Orvya, que conclui pelo Super
 *   Admin, e a pessoa recebe a confirmação por e-mail.
 * - BLOCKED: único administrador ou coordenador ativo de um escritório com outros membros (defina outro antes),
 *   responsabilidades num escritório sem administrador ativo para recebê-las, ou conta da equipe da plataforma (excluída
 *   pela administração da plataforma).
 */
class AccountDeletionService
{
    public function __construct(
        private AuditService $audit,
        private MailService $mail,
        private RateLimitService $rate,
        private StorageService $storage,
    ) {}

    /** @return array{mode: string, reasons: list<array{code: string, message: string, tenantId?: string, tenantName?: string}>, ownedOffices: list<array{id: string, name: string}>, requiresPassword: bool} */
    public function preview(): array
    {
        $user = $this->currentUser();
        $reasons = [];
        if ($user->platformRole !== 'NONE') {
            $reasons[] = ['code' => 'PLATFORM_ACCOUNT', 'message' => 'Contas da equipe do Orvya são excluídas pela administração da plataforma.'];
        }
        $owned = Tenant::admin()->where('ownerUserId', $user->id)->whereNull('deletedAt')->orderBy('name')->get(['id', 'name']);
        $ownedIds = $owned->pluck('id')->all();
        $memberships = Membership::admin()->where('userId', $user->id)->where('status', 'ACTIVE')->where('isCustomerPortal', false)
            ->whereNotIn('tenantId', $ownedIds)->with('tenant:id,name,deletedAt')->get();
        foreach ($memberships as $m) {
            if (! $m->tenant || $m->tenant->deletedAt) {
                continue;
            }
            $others = Membership::admin()->where('tenantId', $m->tenantId)->where('userId', '!=', $user->id)->where('status', 'ACTIVE')->where('isCustomerPortal', false)
                ->whereHas('user', static fn ($q) => $q->where('isActive', true));
            $hasAdmin = (clone $others)->where('isAdmin', true)->exists();
            if ($m->isAdmin && ! $hasAdmin) {
                $reasons[] = ['code' => 'LAST_ADMIN', 'message' => "Você é o único administrador ativo de {$m->tenant->name}. Defina outro administrador em Configurações › Acesso antes de excluir a conta.", 'tenantId' => $m->tenantId, 'tenantName' => $m->tenant->name];
            } elseif ($m->profile === 'COORDINATOR' && ! (clone $others)->where('profile', 'COORDINATOR')->exists()) {
                $reasons[] = ['code' => 'LAST_COORDINATOR', 'message' => "Você é o único coordenador ativo de {$m->tenant->name}. Defina outro coordenador antes de excluir a conta.", 'tenantId' => $m->tenantId, 'tenantName' => $m->tenant->name];
            } elseif (! $hasAdmin && MemberRemoval::hasResponsibilities($m->tenantId, $user->id)) {
                $reasons[] = ['code' => 'REASSIGNMENT_REQUIRED', 'message' => "{$m->tenant->name} está sem administrador ativo para receber as suas atividades, processos e equipes. Fale com o titular do escritório antes de excluir a conta.", 'tenantId' => $m->tenantId, 'tenantName' => $m->tenant->name];
            }
        }
        $mode = $reasons !== [] ? 'BLOCKED' : ($owned->isNotEmpty() ? 'REQUEST' : 'IMMEDIATE');

        return [
            'mode' => $mode,
            'reasons' => $reasons,
            'ownedOffices' => $owned->map(static fn ($t) => ['id' => $t->id, 'name' => $t->name])->values()->all(),
            'requiresPassword' => AuthService::hasOwnPassword($user),
        ];
    }

    /** @param array{password?: string|null, confirmEmail?: string|null, reason?: string|null} $input @return array{status: string} */
    public function execute(array $input): array
    {
        $user = $this->currentUser();
        $this->rate->hit('account-delete:'.$user->id, 5, 600);
        if (AuthService::hasOwnPassword($user)) {
            if (! is_string($input['password'] ?? null) || ! AuthService::verifyPassword($user->passwordHash, $input['password'])) {
                throw Errors::field('password', 'Senha incorreta.');
            }
        } elseif (mb_strtolower(trim((string) ($input['confirmEmail'] ?? '')), 'UTF-8') !== mb_strtolower($user->email, 'UTF-8')) {
            throw Errors::field('confirmEmail', 'Digite o e-mail da sua conta para confirmar.');
        }
        $preview = $this->preview();
        if ($preview['mode'] === 'BLOCKED') {
            $first = $preview['reasons'][0];
            throw Errors::rule($first['code'], $first['message'], ['reasons' => $preview['reasons']]);
        }
        $reason = mb_substr(trim((string) ($input['reason'] ?? '')), 0, 500);
        if ($preview['mode'] === 'REQUEST') {
            return $this->request($user, $preview['ownedOffices'], $reason);
        }

        $email = $user->email;
        $name = $user->name;
        $result = Db::adminTx(function () use ($user, $reason) {
            Db::admin()->select('SELECT id FROM "User" WHERE id = ? FOR UPDATE', [$user->id]);
            $locked = User::admin()->find($user->id);
            if (! $locked) {
                throw Errors::notFound('Usuário não encontrado.');
            }

            return UserDeletion::deleteWithinTransaction($locked, $this->audit, 'user.self_delete', ['reason' => $reason !== '' ? $reason : null]);
        });
        app(AppleIdService::class)->revokeEncrypted($result['appleRefreshTokenEnc']);
        if ($result['photoKey']) {
            try {
                $this->storage->remove($result['photoKey']);
            } catch (Throwable) {
                // O arquivo órfão não impede a exclusão já confirmada.
            }
        }
        $this->mail->send(['to' => $email, 'template' => 'account.deleted', 'subject' => 'Sua conta foi excluída — Orvya', 'html' => MailTemplates::mailTemplate('account.deleted', 'Conta excluída',
            '<p>Olá, '.MailTemplates::escapeHtml($name).'.</p><p>A sua conta no Orvya foi excluída a seu pedido. Os vínculos com escritórios foram encerrados e as suas sessões, desconectadas.</p><p>Os registros que pertencem aos escritórios (processos, atividades e documentos) continuam com eles. A conservação de registros sujeitos a obrigações legais segue a Política de Privacidade.</p>')]);

        return ['status' => 'DELETED'];
    }

    /** @param list<array{id: string, name: string}> $offices @return array{status: string} */
    private function request(User $user, array $offices, string $reason): array
    {
        $names = implode(', ', array_map(static fn ($o) => $o['name'], $offices));
        $this->audit->log(['action' => 'user.self_delete.requested', 'entity' => 'User', 'entityId' => $user->id, 'tenantId' => null, 'after' => ['offices' => array_column($offices, 'id'), 'reason' => $reason !== '' ? $reason : null]]);
        $rows = MailTemplates::escapeHtml($user->name).' ('.MailTemplates::escapeHtml($user->email).'), conta '.MailTemplates::escapeHtml($user->id).'. Escritórios em que é titular: '.MailTemplates::escapeHtml($names).'.';
        $this->mail->send(['to' => MailTemplates::MAIL_SUPPORT, 'template' => 'account.deletion.requested', 'subject' => 'Pedido de exclusão de conta — Orvya', 'html' => MailTemplates::mailTemplate('account.deletion.requested', 'Pedido de exclusão de conta',
            '<p>'.$rows.'</p>'.($reason !== '' ? '<p>Motivo informado: '.MailTemplates::escapeHtml($reason).'</p>' : '').'<p>Conclua pelo Super Admin › Contas e usuários: exporte ou transfira os escritórios conforme o combinado com o titular e exclua a conta.</p>')]);
        $this->mail->send(['to' => $user->email, 'template' => 'account.deletion.requested', 'subject' => 'Recebemos seu pedido de exclusão de conta — Orvya', 'html' => MailTemplates::mailTemplate('account.deletion.requested', 'Pedido de exclusão recebido',
            '<p>Olá, '.MailTemplates::escapeHtml($user->name).'.</p><p>Recebemos o seu pedido de exclusão da conta no Orvya. Como você é titular de '.MailTemplates::escapeHtml($names).', a equipe de suporte vai confirmar com você o destino dos dados do escritório (exportação, transferência da titularidade ou encerramento) e concluir a exclusão em até 15 dias.</p><p>Se não fez este pedido, escreva para '.MailTemplates::MAIL_SUPPORT.'.</p>')]);

        return ['status' => 'REQUESTED'];
    }

    private function currentUser(): User
    {
        $c = Ctx::get();
        if ($c->impersonatedBy) {
            throw Errors::forbidden('Encerre a impersonação para excluir uma conta.');
        }
        $user = User::admin()->find($c->userId);
        if (! $user) {
            throw new AppError(401, 'UNAUTHENTICATED', 'Sua sessão expirou. Entre novamente.');
        }

        return $user;
    }
}
