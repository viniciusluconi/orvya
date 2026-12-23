<?php

namespace App\Modules\Office;

use App\Core\Context\Ctx;
use App\Core\Database\Db;
use App\Core\Errors\Errors;
use App\Core\Http\UploadFile;
use App\Core\Services\AuditService;
use App\Core\Services\SessionService;
use App\Core\Services\StorageService;
use App\Core\Shared\Money;
use App\Core\Support\Js;
use App\Models\Activity;
use App\Models\ActivityAttachment;
use App\Models\ActivitySeries;
use App\Models\Alert;
use App\Models\Bill;
use App\Models\CaptainChat;
use App\Models\CaptainChatMessage;
use App\Models\CaptainContactInsight;
use App\Models\CaptainPublicationTriage;
use App\Models\CaptainRun;
use App\Models\Comment;
use App\Models\Consultation;
use App\Models\Contact;
use App\Models\DebtCalculation;
use App\Models\Document;
use App\Models\DocumentTemplate;
use App\Models\Expense;
use App\Models\FinancialAccount;
use App\Models\FinancialEntry;
use App\Models\Folder;
use App\Models\HearingSuggestionFeedback;
use App\Models\Honorary;
use App\Models\LawsuitMonitor;
use App\Models\Matter;
use App\Models\Membership;
use App\Models\OdsignConnection;
use App\Models\OdsignEnvelope;
use App\Models\OfficeBillingSettings;
use App\Models\ProcessMonitoring;
use App\Models\ProviderCharge;
use App\Models\ProviderCustomerLink;
use App\Models\ProviderStatementLine;
use App\Models\Publication;
use App\Models\PublicationSearch;
use App\Models\RgpsCalculation;
use App\Models\Session;
use App\Models\Tenant;
use App\Models\Transfer;
use App\Modules\Captain\LegalBase\OfficeProfile;
use App\Modules\Captain\Office\OfficeChatAttachments;
use App\Modules\Captain\Office\OfficeChatLive;
use App\Modules\Captain\Office\OfficeDocuments;
use App\Modules\Odsign\OdsignEnvelopesService;
use App\Modules\Rgps\RgpsCalculationsService;
use App\Modules\Tenants\PlanLimitsService;
use Illuminate\Support\Carbon;
use Illuminate\Support\Facades\Log;
use Psr\Http\Message\StreamInterface;
use Throwable;

/** Administração do escritório: dados, faturamento, uso do plano, manutenção e segurança. */
class OfficeService
{
    private const OFFICE_FIELDS = ['id', 'name', 'document', 'oabNumber', 'ccm', 'email', 'phone', 'website', 'address', 'practiceAreas', 'deadlineRecessSuspension', 'consultationWaitDays', 'legalName', 'piecesCity', 'legalProfile', 'timezone', 'status', 'createdAt'];

    /** Dias que a captura do DJEN relê a cada rodada (publication-capture.service.ts). */
    private const RECAPTURE_DAYS = 7;

    /** Situações em que o cliente ainda pode pagar a cobrança. */
    private const OPEN_CHARGE = ['PENDING', 'AWAITING_RISK_ANALYSIS', 'OVERDUE', 'DUNNING_REQUESTED'];

    public function __construct(
        private AuditService $audit,
        private PlanLimitsService $limits,
        private StorageService $storage,
    ) {}

    public function get(): Tenant
    {
        $t = Tenant::admin()->where('id', Ctx::tenantId())->first(self::OFFICE_FIELDS);
        if (! $t) {
            throw Errors::notFound();
        }

        return $t;
    }

    /** Dados do escritório para a tela, com a indicação do logotipo (a chave do arquivo não sai da API). @return array<string, mixed> */
    public function view(): array
    {
        $t = Tenant::admin()->where('id', Ctx::tenantId())->first([...self::OFFICE_FIELDS, 'logoKey']);
        if (! $t) {
            throw Errors::notFound();
        }
        $out = $t->toArray();
        unset($out['logoKey']);

        return $out + ['hasLogo' => Js::truthy($t->logoKey)];
    }

    /** Troca o logotipo; o arquivo anterior sai do armazenamento. Não conta no espaço usado pelo escritório, como a foto do perfil. @return array{hasLogo: true} */
    public function setLogo(?UploadFile $file): array
    {
        if (! $file) {
            throw Errors::field('file', 'Selecione uma imagem.');
        }
        if ($file->size > OfficeLogo::MAX_BYTES) {
            throw Errors::field('file', 'A imagem deve ter no máximo 1 MB.');
        }
        $format = OfficeLogo::format($file->buffer);
        if ($format === null) {
            throw Errors::field('file', 'Formato inválido. Envie uma imagem PNG, JPG ou GIF.');
        }
        $tenantId = Ctx::tenantId();
        $key = $this->storage->key($tenantId, 'office-logo', "logo.$format");
        $this->storage->put($key, $file->buffer, OfficeLogo::MIME[$format]);
        $previous = Tenant::admin()->where('id', $tenantId)->value('logoKey');
        Tenant::admin()->where('id', $tenantId)->update(['logoKey' => $key]);
        if (Js::truthy($previous)) {
            $this->removeObjects([$previous]);
        }
        $this->audit->log(['action' => 'office.logo.update', 'entity' => 'Tenant', 'entityId' => $tenantId]);

        return ['hasLogo' => true];
    }

    public function removeLogo(): void
    {
        $tenantId = Ctx::tenantId();
        $previous = Tenant::admin()->where('id', $tenantId)->value('logoKey');
        if (! Js::truthy($previous)) {
            return;
        }
        Tenant::admin()->where('id', $tenantId)->update(['logoKey' => null]);
        $this->removeObjects([$previous]);
        $this->audit->log(['action' => 'office.logo.remove', 'entity' => 'Tenant', 'entityId' => $tenantId]);
    }

    /** @return array{body: StreamInterface, contentType: ?string, size: ?int} */
    public function logo(): array
    {
        $key = Tenant::admin()->where('id', Ctx::tenantId())->value('logoKey');
        if (! Js::truthy($key)) {
            throw Errors::notFound('Logotipo não encontrado.');
        }

        return $this->storage->get($key);
    }

    public function update(array $input): Tenant
    {
        $before = $this->get();

        return Db::adminTx(function () use ($input, $before) {
            $tenantId = Ctx::tenantId();
            Tenant::admin()->findOrFail($tenantId)->update([
                'name' => $input['name'],
                'document' => $input['document'] ?? null,
                'oabNumber' => $input['oabNumber'] ?? null,
                'ccm' => $input['ccm'] ?? null,
                'email' => $input['email'] ?? null,
                'phone' => $input['phone'] ?? null,
                'website' => $input['website'] ?? null,
                'address' => Js::truthy($input['address'] ?? null) ? $input['address'] : null,
                'practiceAreas' => $input['practiceAreas'],
            ] + (array_key_exists('deadlineRecessSuspension', $input) ? ['deadlineRecessSuspension' => (bool) $input['deadlineRecessSuspension']] : [])
              + (array_key_exists('consultationWaitDays', $input) ? ['consultationWaitDays' => (int) $input['consultationWaitDays']] : []));
            $after = Tenant::admin()->where('id', $tenantId)->firstOrFail(self::OFFICE_FIELDS);
            $this->audit->log(['action' => 'office.update', 'entity' => 'Tenant', 'entityId' => $after->id, 'before' => $before, 'after' => $after]);

            return $after;
        });
    }

    /**
     * Peças e assinaturas: razão social, cidade das peças, signatários, regra de assinatura, preposto padrão e conta
     * para alvará, que a base jurídica do Assistente usa (bloco 0.1). Só deste escritório.
     *
     * @param  array{legalName?: string|null, piecesCity?: string|null, legalProfile: array<string, mixed>}  $input
     */
    public function updateLegal(array $input): Tenant
    {
        $before = $this->get();

        return Db::adminTx(function () use ($input, $before) {
            $tenantId = Ctx::tenantId();
            Tenant::admin()->findOrFail($tenantId)->update([
                'legalName' => $input['legalName'] ?? null,
                'piecesCity' => $input['piecesCity'] ?? null,
                'legalProfile' => OfficeProfile::legalProfile($input['legalProfile']),
            ]);
            $after = Tenant::admin()->where('id', $tenantId)->firstOrFail(self::OFFICE_FIELDS);
            $this->audit->log(['action' => 'office.update', 'entity' => 'Tenant', 'entityId' => $after->id, 'before' => $before, 'after' => $after]);

            return $after;
        });
    }

    public function billingSettings(): OfficeBillingSettings|array
    {
        $s = OfficeBillingSettings::query()->first();

        return $s ?? ['tenantId' => Ctx::tenantId(), 'nextInvoiceNumber' => 1, 'serviceType' => null, 'notes' => null, 'taxes' => Money::DEFAULT_TAX_RULES, 'simplesNacional' => false];
    }

    public function updateBillingSettings(array $input): OfficeBillingSettings
    {
        $before = $this->billingSettings();
        $last = Bill::query()->orderByDesc('number')->first(['number']);
        if ($last && $input['nextInvoiceNumber'] <= $last->number) {
            throw Errors::field('nextInvoiceNumber', "Já existe a fatura nº {$last->number}. Informe um número maior.");
        }
        $data = [
            'nextInvoiceNumber' => $input['nextInvoiceNumber'],
            ...array_intersect_key($input, array_flip(['serviceType', 'notes'])),
            'taxes' => $input['taxes'],
            'simplesNacional' => $input['simplesNacional'],
        ];
        $tenantId = Ctx::tenantId();

        return Db::tx(function () use ($tenantId, $data, $before) {
            $after = OfficeBillingSettings::upsertOne(['tenantId' => $tenantId], $data, $data, 'pgsql');
            $this->audit->log(['action' => 'office.billing.update', 'entity' => 'OfficeBillingSettings', 'entityId' => $tenantId, 'before' => $before, 'after' => $after], 'pgsql');

            return $after;
        });
    }

    public function usage(): array
    {
        ['limits' => $limits, 'usage' => $usage] = $this->limits->summary();

        return ['limits' => $limits, 'usage' => $usage, 'seats' => ['max' => $limits['maxUsers'], 'used' => $usage['users'], 'available' => max(0, $limits['maxUsers'] - $usage['users'])]];
    }

    private function assertConfirm(string $confirm): void
    {
        $t = $this->get();
        if (mb_strtolower(Js::trim($confirm), 'UTF-8') !== mb_strtolower(Js::trim($t->name), 'UTF-8')) {
            throw Errors::field('confirm', 'O texto digitado não confere com o nome do escritório.');
        }
    }

    /**
     * Cobrança que o cliente ainda pode pagar: apagar o lançamento ou a fatura a deixaria viva no provedor, sem ninguém para
     * dar a baixa. Como na exclusão de um lançamento, primeiro se cancela a cobrança. A de conta desconectada não impede:
     * não há como cancelá-la por aqui, e ela já não dá baixa sozinha.
     */
    private static function assertNoOpenCharges(string $tenantId, string $connection): void
    {
        $open = static fn ($q) => $q->where('tenantId', $tenantId)->whereNotNull('chargeExternalId')
            ->where(static fn ($w) => $w->whereNull('chargeStatus')->orWhereIn('chargeStatus', self::OPEN_CHARGE));
        $connected = static fn ($q) => $q->select('id')->from('FinancialAccount')->where('tenantId', $tenantId)->where('chargeEnabled', true);
        $entries = $open(FinancialEntry::on($connection))->whereNull('deletedAt')->whereIn('accountId', $connected)->pluck('chargeExternalId');
        $bills = $open(Bill::on($connection))->where('status', '!=', 'CANCELED')
            ->whereIn('entryId', static fn ($q) => $q->select('id')->from('FinancialEntry')->where('tenantId', $tenantId)->whereIn('accountId', $connected))->pluck('chargeExternalId');
        $count = $entries->merge($bills)->unique()->count();
        if ($count) {
            throw Errors::conflict('CLEANUP_OPEN_CHARGES', ($count === 1 ? 'Há 1 cobrança em aberto no provedor de cobrança. Cancele-a' : "Há $count cobranças em aberto no provedor de cobrança. Cancele-as")
                .' no Financeiro antes da limpeza, para o cliente não pagar uma cobrança que sumiu daqui.');
        }
    }

    /** "LIMPAR DADOS DO FINANCEIRO": lançamentos, transferências e faturas; itens faturados voltam a "a faturar". */
    public function cleanupFinancial(string $confirm): array
    {
        if (mb_strtoupper(Js::trim($confirm), 'UTF-8') !== 'LIMPAR') {
            throw Errors::field('confirm', 'Digite LIMPAR para confirmar.');
        }
        $tenantId = Ctx::tenantId();
        $storageKeys = [];
        $counts = Db::tx(function () use ($tenantId, &$storageKeys) {
            self::assertNoOpenCharges($tenantId, 'pgsql');
            $attached = FinancialEntry::query()->where('tenantId', $tenantId)->whereRaw('cardinality("attachmentKeys") > 0')->get(['attachmentKeys']);
            $storageKeys = $attached->flatMap(static fn ($e) => $e->attachmentKeys)->all();
            $entries = FinancialEntry::query()->where('tenantId', $tenantId)->delete();
            $transfers = Transfer::query()->where('tenantId', $tenantId)->delete();
            Honorary::query()->where('tenantId', $tenantId)->whereNotNull('billId')->update(['billId' => null, 'status' => 'TO_BILL', 'receivedValue' => null]);
            Expense::query()->where('tenantId', $tenantId)->whereNotNull('billId')->update(['billId' => null, 'status' => 'TO_REIMBURSE']);
            $bills = Bill::query()->where('tenantId', $tenantId)->delete();
            OfficeBillingSettings::query()->where('tenantId', $tenantId)->update(['nextInvoiceNumber' => 1]);
            $counts = ['entries' => $entries, 'transfers' => $transfers, 'bills' => $bills];
            $this->audit->log(['action' => 'office.maintenance.cleanupFinancial', 'entity' => 'Tenant', 'entityId' => $tenantId, 'after' => $counts], 'pgsql');

            return $counts;
        });
        // Anexos financeiros não guardam tamanho: o espaço usado é devolvido pelo que o bucket informa.
        $freed = 0;
        foreach ($storageKeys as $key) {
            try {
                $freed += $this->storage->size($key) ?? 0;
            } catch (Throwable) {
                // Tamanho indisponível: o espaço deste objeto não é devolvido.
            }
        }
        $this->removeObjects($storageKeys);
        if ($freed) {
            $this->limits->addStorage(-$freed);
        }

        return $counts;
    }

    /** "LIMPEZA DE CONTA": remove todos os registros operacionais; mantém usuários, equipes, modelos e configurações. */
    public function cleanupAccount(string $confirm): array
    {
        $this->assertConfirm($confirm);
        $tenantId = Ctx::tenantId();
        $storageKeys = [];
        // Administrativo: o contador do espaço usado fica em Tenant, que o papel do escritório não altera.
        $counts = Db::adminTx(function () use ($tenantId, &$storageKeys) {
            self::assertNoOpenCharges($tenantId, 'admin');
            // Os vínculos abaixo somem por cascata ou junto do dono: sem coletar agora, a chave se perde.
            // Vias assinadas compartilham o arquivo com o arquivo de evidências da assinatura descontinuada: só o expurgo o remove.
            $docs = Document::admin()->where('tenantId', $tenantId)->whereNotNull('storageKey')->where('storageKey', 'not like', "tenants/$tenantId/signatures/%")->pluck('storageKey')->all();
            $attachments = ActivityAttachment::admin()->where('tenantId', $tenantId)->pluck('storageKey')->all();
            $expenses = Expense::admin()->where('tenantId', $tenantId)->whereRaw('cardinality("attachmentKeys") > 0')->get(['attachmentKeys']);
            $entries = FinancialEntry::admin()->where('tenantId', $tenantId)->whereRaw('cardinality("attachmentKeys") > 0')->get(['attachmentKeys']);
            $contacts = Contact::admin()->where('tenantId', $tenantId)->whereNotNull('photoKey')->pluck('photoKey')->all();
            $calculations = RgpsCalculation::admin()->where('tenantId', $tenantId)->whereRaw('"pdfs" <> \'{}\'')->get(['pdfs']);
            // Arquivos da conversa: os anexados à pergunta (`parts`) e os gerados pelo Assistente (`proposals`).
            $messages = CaptainChatMessage::admin()->where('tenantId', $tenantId)->whereRaw('("parts"::text LIKE \'%"key"%\' OR "proposals"::text LIKE \'%"key"%\')')->get(['parts', 'proposals']);
            $storageKeys = [
                ...$docs, ...$attachments,
                ...$calculations->flatMap(static fn ($row) => RgpsCalculationsService::pdfKeys($row->pdfs))->all(),
                ...$messages->flatMap(static fn ($row) => [...array_column(OfficeChatAttachments::of($row->parts), 'key'), ...OfficeDocuments::keys($row->proposals)])->all(),
                ...$expenses->flatMap(static fn ($row) => $row->attachmentKeys)->all(),
                ...$entries->flatMap(static fn ($row) => $row->attachmentKeys)->all(),
                ...$contacts,
            ];
            $r = [];
            $where = static fn (string $model) => $model::admin()->where('tenantId', $tenantId);
            $r['financialEntries'] = $where(FinancialEntry::class)->delete();
            $r['transfers'] = $where(Transfer::class)->delete();
            $r['honoraries'] = $where(Honorary::class)->delete();
            $r['expenses'] = $where(Expense::class)->delete();
            $r['bills'] = $where(Bill::class)->delete();
            $where(Comment::class)->delete();
            $r['activities'] = $where(Activity::class)->delete();
            $where(ActivitySeries::class)->delete();
            $r['documents'] = $where(Document::class)->delete();
            $r['consultations'] = $where(Consultation::class)->delete();
            $this->cleanupPublications($tenantId);
            $where(LawsuitMonitor::class)->delete();
            $r['matters'] = $where(Matter::class)->delete();
            $where(Folder::class)->delete();
            // Sem vínculo que os leve junto: ficariam para trás com o nome de clientes e o conteúdo dos processos.
            foreach (CaptainChat::admin()->where('tenantId', $tenantId)->where('lastMessageAt', '>', Carbon::now()->subHour())->pluck('id') as $chatId) {
                OfficeChatLive::stop($chatId, OfficeChatLive::DISCARD);
            }
            $r['captainChats'] = $where(CaptainChat::class)->delete();
            $where(CaptainRun::class)->delete();
            $where(CaptainContactInsight::class)->delete();
            $where(HearingSuggestionFeedback::class)->delete();
            $where(ProcessMonitoring::class)->delete();
            $r['calculations'] = $where(DebtCalculation::class)->delete() + $where(RgpsCalculation::class)->delete();
            $r['odsignEnvelopes'] = $where(OdsignEnvelope::class)->delete();
            // A conta ODSign segue conectada: a conferência recua alguns minutos e traria de volta o último envelope. Contando
            // de um pouco adiante, ela passa a ler só o que mudar daqui em diante.
            OdsignConnection::admin()->where('tenantId', $tenantId)->update(['syncedUntil' => Carbon::now()->addMinutes(OdsignEnvelopesService::SYNC_OVERLAP_MINUTES)]);
            // Cópias do provedor de cobrança. Com as datas em branco, a próxima leitura refaz a cópia inteira do que ainda existir lá.
            $where(ProviderCharge::class)->delete();
            $where(ProviderStatementLine::class)->delete();
            $where(ProviderCustomerLink::class)->delete();
            FinancialAccount::admin()->where('tenantId', $tenantId)->update(['chargeSyncedAt' => null, 'chargeSyncFrom' => null, 'statementSyncedAt' => null]);
            Membership::admin()->where('tenantId', $tenantId)->where('isCustomerPortal', true)->update(['status' => 'INACTIVE', 'inviteTokenHash' => null, 'inviteExpiresAt' => null]);
            // Como na desativação de um acesso: as sessões abertas no portal saem junto, sem esperar o vencimento.
            SessionService::revokeSessions(Session::admin()->where('tenantId', $tenantId)->where('kind', 'PORTAL')->whereNull('revokedAt'));
            Membership::admin()->where('tenantId', $tenantId)->update(['contactId' => null]);
            FinancialAccount::admin()->where('tenantId', $tenantId)->update(['managerContactId' => null]);
            $r['contacts'] = $where(Contact::class)->delete();
            $where(Alert::class)->delete();
            OfficeBillingSettings::admin()->where('tenantId', $tenantId)->update(['nextInvoiceNumber' => 1]);
            // Dos arquivos que contam no espaço usado, só os modelos de documento sobrevivem à limpeza.
            $kept = (int) DocumentTemplate::admin()->where('tenantId', $tenantId)->sum('sizeBytes');
            Tenant::admin()->where('id', $tenantId)->update(['storageUsedBytes' => $kept]);
            $this->audit->log(['action' => 'office.maintenance.cleanupAccount', 'entity' => 'Tenant', 'entityId' => $tenantId, 'after' => $r]);

            return $r;
        });
        $this->removeObjects($storageKeys);

        return $counts;
    }

    /**
     * As pesquisas continuam e a captura relê os últimos 7 dias a cada rodada (`RECAPTURE_DAYS`, no engine): das publicações
     * que ela ainda pode reler fica só o registro mínimo, como em `PublicationsService::exclude()`, senão voltariam com aviso
     * novo. Adiantar o início da pesquisa perderia as comunicações que o tribunal publica com data de dias anteriores.
     */
    private function cleanupPublications(string $tenantId): void
    {
        $publications = static fn () => Publication::admin()->where('tenantId', $tenantId);
        $since = PublicationSearch::admin()->where('tenantId', $tenantId)->selectRaw('min(coalesce("lastSyncAt", "activeFrom")) AS since')->toBase()->value('since');
        $publications()->when($since !== null, static fn ($q) => $q->where(static fn ($w) => $w->where('source', '!=', 'DJEN')
            ->orWhere('publishedAt', '<', Carbon::parse($since, 'UTC')->subDays(self::RECAPTURE_DAYS + 1))))->delete();
        CaptainPublicationTriage::admin()->where('tenantId', $tenantId)->delete();
        $publications()->where('status', '!=', 'EXCLUDED')->update([
            'status' => 'EXCLUDED', 'content' => '', 'journal' => null, 'cnjNumber' => null, 'communicationType' => null, 'matterId' => null,
            'treatedById' => Ctx::userId(), 'treatedAt' => Carbon::now(),
        ]);
    }

    /** Depois do commit. Falha aqui deixa objeto órfão, sem desfazer a limpeza: fica registrada para a varredura. @param list<string> $keys */
    private function removeObjects(array $keys): void
    {
        $failed = 0;
        foreach (array_unique($keys) as $key) {
            try {
                $this->storage->remove($key);
            } catch (Throwable) {
                $failed++;
            }
        }
        if ($failed) {
            Log::error('Limpeza do escritório '.Ctx::tenantId().": $failed de ".count($keys).' objetos não foram removidos.');
        }
    }

    /** Sessões ativas dos membros no escritório (Admin › Segurança). */
    public function sessionsList(): array
    {
        $c = Ctx::get();
        $rows = Session::admin()->where('tenantId', $c->tenantId)->whereNull('revokedAt')->where('expiresAt', '>', Carbon::now())->whereNull('impersonatedBy')->where('kind', 'APP')
            ->with('user:id,name,email')->orderByDesc('lastSeenAt')->limit(500)->get();

        return $rows->map(static fn ($s) => [
            'id' => substr($s->id, 0, 16),
            'userId' => $s->userId,
            'userName' => $s->user->name,
            'email' => $s->user->email,
            'ip' => $s->ip,
            'userAgent' => $s->userAgent,
            'createdAt' => $s->createdAt,
            'lastSeenAt' => $s->lastSeenAt,
            'current' => $s->id === $c->sessionId,
        ])->all();
    }

    /**
     * Encerra as sessões do escritório, exceto a de quem pediu. A sessão é da pessoa, não do escritório: a de um membro
     * ativo parada em outro escritório (ou no painel) volta para cá pela troca de escritório sem novo login, então também
     * sai. Quem não tem vínculo ativo aqui não é afetado, e a sessão do portal não troca de escritório.
     */
    public function logoutAll(): array
    {
        $c = Ctx::get();

        return Db::adminTx(function () use ($c) {
            $tenantId = $c->tenantId;
            $members = Membership::admin()->select('userId')->where('tenantId', $tenantId)->where('status', 'ACTIVE')->where('isCustomerPortal', false);
            $query = Session::admin()->whereNull('revokedAt')->whereNull('impersonatedBy')
                ->where(static fn ($q) => $q->where('tenantId', $tenantId)
                    ->orWhere(static fn ($elsewhere) => $elsewhere->where('kind', 'APP')->where('expiresAt', '>', Carbon::now())->whereIn('userId', $members)));
            if ($c->sessionId) {
                $query->where('id', '!=', $c->sessionId);
            }
            $count = SessionService::revokeSessions($query);
            $this->audit->log(['action' => 'office.security.logoutAll', 'entity' => 'Tenant', 'entityId' => $c->tenantId, 'after' => ['revoked' => $count]]);

            return ['revoked' => $count];
        });
    }

    /** Encerra as sessões de um usuário no escritório (usado ao desativar). */
    public function revokeUserSessions(string $userId): void
    {
        $tenantId = Ctx::tenantId();
        Db::adminTx(static fn () => SessionService::revokeSessions(Session::admin()->where('userId', $userId)->where('tenantId', $tenantId)->whereNull('revokedAt')));
    }
}
