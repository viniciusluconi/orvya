<?php

namespace App\Modules\Support;

use App\Core\Errors\Errors;
use App\Core\Services\AuditService;
use App\Models\SupportAction;
use App\Models\SupportAiCall;
use App\Models\SupportConsent;
use App\Models\SupportContact;
use App\Models\SupportConversation;
use App\Models\SupportMessage;
use App\Models\SupportOutreach;
use App\Models\SupportVerification;
use Illuminate\Support\Carbon;
use Illuminate\Support\Facades\Log;
use Throwable;

/**
 * Retenção do atendimento: o cron diário `support.prune` apaga as conversas sem mensagem há mais de
 * `retention.supportDays` dias (padrão 365), com as mensagens e os arquivos no armazenamento, e depois os contatos sem
 * conversa. O uso do assistente (SupportAiCall, sem texto) segue o mesmo prazo; os códigos de identidade saem um dia
 * depois de vencidos e as ações pendentes vencidas ficam como EXPIRED. Os registros das mensagens automáticas
 * (SupportOutreach, sem texto) seguem o prazo das conversas; os consentimentos ficam (são a prova do aceite ou da
 * recusa). A exclusão a pedido do titular (LGPD) apaga um contato com tudo o que é dele, inclusive os consentimentos
 * e os envios do número, com auditoria.
 */
class SupportRetentionService
{
    private const BATCH = 200;

    private const MAX_BATCHES = 50;

    public function __construct(private SupportSettings $settings, private SupportMedia $media, private AuditService $audit) {}

    /** @return array{conversations: int, files: int, contacts: int, aiCalls: int, codes: int, expiredActions: int, outreach: int} */
    public function prune(?Carbon $now = null): array
    {
        $now = ($now ?? Carbon::now())->copy();
        $before = $now->copy()->subDays($this->settings->retentionDays());
        $out = ['conversations' => 0, 'files' => 0, 'contacts' => 0, 'aiCalls' => 0, 'codes' => 0, 'expiredActions' => 0, 'outreach' => 0];
        for ($batch = 0; $batch < self::MAX_BATCHES; $batch++) {
            $ids = SupportConversation::admin()->whereRaw('COALESCE("lastMessageAt", "createdAt") < ?', [$before])->orderBy('id')->limit(self::BATCH)->pluck('id')->all();
            if (! $ids) {
                break;
            }
            foreach ($ids as $id) {
                $out['files'] += $this->removeFiles($id);
            }
            $out['conversations'] += SupportConversation::admin()->whereIn('id', $ids)->delete();
            if (count($ids) < self::BATCH) {
                break;
            }
        }
        $out['contacts'] = SupportContact::admin()->whereDoesntHave('conversations')->where(static fn ($q) => $q->whereNull('lastSeenAt')->orWhere('lastSeenAt', '<', $before))
            ->where('updatedAt', '<', $before)->delete();
        $out['aiCalls'] = SupportAiCall::admin()->where('createdAt', '<', $before)->delete();
        $out['codes'] = SupportVerification::admin()->where('expiresAt', '<', $now->copy()->subDay())->delete();
        $out['expiredActions'] = SupportAction::admin()->where('status', 'PENDING')->where('expiresAt', '<', $now)->update(['status' => 'EXPIRED']);
        $out['outreach'] = SupportOutreach::admin()->where('createdAt', '<', $before)->delete();

        return $out;
    }

    /**
     * Exclusão a pedido do titular: o contato, as conversas, as mensagens e os arquivos. Os eventos de auditoria ficam
     * (registram quem atendeu, sem o conteúdo das mensagens).
     *
     * @return array{conversations: int, files: int}
     */
    public function deleteContact(string $contactId, ?string $reason = null): array
    {
        $contact = SupportContact::admin()->where('id', $contactId)->first() ?? throw Errors::notFound('Contato não encontrado.');
        $ids = SupportConversation::admin()->where('contactId', $contact->id)->pluck('id')->all();
        $files = 0;
        foreach ($ids as $id) {
            $files += $this->removeFiles($id);
        }
        $outreach = $contact->phone ? SupportOutreach::admin()->where('phone', $contact->phone)->delete() : 0;
        $consents = $contact->phone ? SupportConsent::admin()->where('phone', $contact->phone)->delete() : 0;
        $contact->delete(); // as conversas e as mensagens saem em cascata
        $this->audit->log(['action' => 'support.contactDeleted', 'entity' => 'SupportContact', 'entityId' => $contactId, 'tenantId' => null,
            'after' => ['conversas' => count($ids), 'arquivos' => $files, 'avisos' => $outreach, 'consentimentos' => $consents], 'reason' => $reason !== null ? mb_substr($reason, 0, 300) : 'Pedido do titular']);

        return ['conversations' => count($ids), 'files' => $files];
    }

    /** Apaga do armazenamento as cópias dos arquivos da conversa. */
    private function removeFiles(string $conversationId): int
    {
        $removed = 0;
        SupportMessage::admin()->where('conversationId', $conversationId)->whereNotNull('media')->orderBy('seq')
            ->chunk(200, function ($messages) use (&$removed) {
                foreach ($messages as $m) {
                    $key = is_array($m->media) ? ($m->media['storageKey'] ?? null) : null;
                    if (! is_string($key) || $key === '') {
                        continue;
                    }
                    try {
                        $this->media->remove($key);
                        $removed++;
                    } catch (Throwable $e) {
                        Log::warning('Atendimento: arquivo não removido na retenção', ['message' => $m->id, 'error' => $e->getMessage()]);
                    }
                }
            });

        return $removed;
    }
}
