<?php

namespace Tests\Feature;

use App\Core\Context\Ctx;
use App\Models\Alert;
use App\Models\AuditLog;
use App\Models\Contact;
use App\Models\Document;
use App\Models\FinancialCategory;
use App\Models\FinancialEntry;
use App\Models\Matter;
use App\Models\MatterParty;
use App\Models\Membership;
use App\Models\OdsignEnvelope;
use App\Models\User;
use App\Models\UserPreference;
use App\Models\WebhookEvent;
use App\Modules\Asaas\WebhooksService;
use App\Modules\Auth\AuthService;
use App\Modules\Odsign\OdsignEnvelopesService;
use Illuminate\Support\Carbon;
use Tests\TestCase;

/**
 * Aviso "cliente visualizou": boleto ou fatura do Asaas, envelope do ODSign (por signatário) e download no Portal do
 * Cliente. Vai para o responsável, um por evento, sem repetir, e respeita a preferência `clientViewed`.
 */
class ClientViewedAlertsTest extends TestCase
{
    use AsaasFixtures;

    private function viewEvent(array $t, FinancialEntry $entry, string $paymentId, string $type = 'PAYMENT_BANK_SLIP_VIEWED'): string
    {
        $evt = WebhookEvent::admin()->create([
            'provider' => 'SYNTHETIC', 'externalId' => self::uid(), 'scope' => 'TENANT', 'tenantId' => $t['tenant']->id, 'accountId' => $t['account']->id,
            'eventType' => $type, 'eventCreatedAt' => Carbon::now(),
            'payload' => ['payment' => ['id' => $paymentId, 'externalReference' => "entry:{$entry->id}", 'status' => 'PENDING', 'value' => 1500]],
        ]);

        return app(WebhooksService::class)->process($evt->id)['status'];
    }

    private function entry(array $t, string $paymentId, string $createdById, array $extra = []): FinancialEntry
    {
        $category = FinancialCategory::admin()->where('tenantId', $t['tenant']->id)->where('allowsEntries', true)->where('name', 'Honorários')->firstOrFail();
        $contact = Contact::admin()->create(['tenantId' => $t['tenant']->id, 'kind' => 'PERSON', 'isClient' => true, 'name' => 'Cliente '.self::uid(), 'createdById' => $t['user']->id]);

        return FinancialEntry::admin()->create($extra + [
            'tenantId' => $t['tenant']->id, 'direction' => 'IN', 'kind' => 'STANDALONE', 'dueDate' => Carbon::parse('2026-12-30'), 'description' => 'Honorários',
            'value' => '1500.00', 'categoryId' => $category->id, 'accountId' => $t['account']->id, 'counterpartId' => $contact->id, 'createdById' => $createdById,
            'chargeExternalId' => $paymentId, 'chargeStatus' => 'PENDING',
        ]);
    }

    public function test_boleto_visualizado_avisa_quem_emitiu_uma_vez(): void
    {
        $t = $this->office();
        $issuer = $this->addMember($t['tenant']->id, 'AUTONOMOUS_LAWYER', ['canAccessFinancial' => true]);
        $pid = 'pay_'.self::uid();
        $entry = $this->entry($t, $pid, $issuer['user']->id);
        $this->assertSame('PROCESSED', $this->viewEvent($t, $entry, $pid));
        $this->assertSame('PROCESSED', $this->viewEvent($t, $entry, $pid));
        $this->assertSame('PROCESSED', $this->viewEvent($t, $entry, $pid, 'PAYMENT_CHECKOUT_VIEWED'));
        $alerts = Alert::admin()->where('tenantId', $t['tenant']->id)->where('dedupeKey', "charge-viewed:$pid")->get();
        $this->assertCount(1, $alerts);
        $this->assertSame($issuer['user']->id, $alerts[0]->userId);
        $this->assertSame('FINANCIAL', $alerts[0]->category);
        $this->assertStringStartsWith('Cliente visualizou a cobrança: Cliente ', $alerts[0]->title);
        $this->assertStringContainsString('1.500,00', $alerts[0]->title);
        $this->assertSame('Vencimento em 30/12/2026.', $alerts[0]->body);
        $this->assertSame(0, Alert::admin()->where('tenantId', $t['tenant']->id)->where('userId', $t['user']->id)->where('dedupeKey', "charge-viewed:$pid")->count());

        // Já paga: a visualização não avisa.
        $paid = 'pay_'.self::uid();
        $paidEntry = $this->entry($t, $paid, $issuer['user']->id, ['chargeStatus' => 'RECEIVED', 'settled' => true]);
        $this->assertSame('IGNORED_STALE', $this->viewEvent($t, $paidEntry, $paid));
        $this->assertSame(0, Alert::admin()->where('tenantId', $t['tenant']->id)->where('dedupeKey', "charge-viewed:$paid")->count());
    }

    public function test_sem_acesso_ao_financeiro_vai_para_o_financeiro_e_preferencia_desligada_nao_avisa(): void
    {
        $t = $this->office();
        $noFinance = $this->addMember($t['tenant']->id, 'AUTONOMOUS_LAWYER');
        $pid = 'pay_'.self::uid();
        $entry = $this->entry($t, $pid, $noFinance['user']->id);
        $this->assertSame('PROCESSED', $this->viewEvent($t, $entry, $pid));
        $this->assertSame([$t['user']->id], Alert::admin()->where('tenantId', $t['tenant']->id)->where('dedupeKey', "charge-viewed:$pid")->pluck('userId')->all());

        $off = $this->addMember($t['tenant']->id, 'AUTONOMOUS_LAWYER', ['canAccessFinancial' => true]);
        UserPreference::admin()->create(['notificationPrefs' => ['inApp' => ['clientViewed' => false]]] + AuthService::defaultPreferences($off['user']->id));
        $pid2 = 'pay_'.self::uid();
        $this->assertSame('PROCESSED', $this->viewEvent($t, $this->entry($t, $pid2, $off['user']->id), $pid2));
        $this->assertSame(0, Alert::admin()->where('tenantId', $t['tenant']->id)->where('dedupeKey', "charge-viewed:$pid2")->count());
    }

    public function test_signatario_que_visualizou_o_envelope_avisa_quem_enviou_uma_vez(): void
    {
        $t = $this->createTenantWithOwner();
        $tenantId = $t['tenant']->id;
        $sender = $this->addMember($tenantId, 'AUTONOMOUS_LAWYER');
        $odsignId = 'env-'.self::uid();
        $recipient = static fn (string $id, string $name, string $status, string $type = 'signer') => ['id' => $id, 'name' => $name, 'email' => "$id@exemplo.com.br", 'type' => $type, 'status' => $status];
        $e = OdsignEnvelope::admin()->create([
            'tenantId' => $tenantId, 'odsignId' => $odsignId, 'subject' => 'Contrato de honorários', 'status' => 'sent', 'origin' => 'ORVYA', 'createdById' => $sender['user']->id,
            'recipientsText' => 'Maria, João, Cópia', 'recipients' => [$recipient('r1', 'Maria Souza', 'sent'), $recipient('r2', 'João Lima', 'sent'), $recipient('r3', 'Cópia', 'sent', 'cc')],
        ]);
        $detail = static fn (array $recipients) => ['id' => $odsignId, 'subject' => 'Contrato de honorários', 'status' => 'delivered', 'recipients' => $recipients];
        $svc = app(OdsignEnvelopesService::class);
        Ctx::runAsTenant($tenantId, static fn () => $svc->upsertDetail($detail([$recipient('r1', 'Maria Souza', 'delivered'), $recipient('r2', 'João Lima', 'sent'), $recipient('r3', 'Cópia', 'delivered', 'cc')])));
        // A mesma leitura de novo (webhook repetido, conferência) não repete; o segundo signatário avisa à parte.
        Ctx::runAsTenant($tenantId, static fn () => $svc->upsertDetail($detail([$recipient('r1', 'Maria Souza', 'delivered'), $recipient('r2', 'João Lima', 'sent'), $recipient('r3', 'Cópia', 'delivered', 'cc')])));
        Ctx::runAsTenant($tenantId, static fn () => $svc->upsertDetail($detail([$recipient('r1', 'Maria Souza', 'signed'), $recipient('r2', 'João Lima', 'delivered'), $recipient('r3', 'Cópia', 'delivered', 'cc')])));
        $alerts = Alert::admin()->where('tenantId', $tenantId)->where('link', "/app/odsign/envelopes/{$e->id}")->orderBy('createdAt')->get();
        $this->assertSame(['Maria Souza visualizou o envelope: Contrato de honorários', 'João Lima visualizou o envelope: Contrato de honorários'], $alerts->pluck('title')->all());
        $this->assertSame([$sender['user']->id], $alerts->pluck('userId')->unique()->values()->all());

        // Envelope importado do ODSign (sem quem enviou pelo Orvya) não avisa ninguém.
        $imported = OdsignEnvelope::admin()->create(['tenantId' => $tenantId, 'odsignId' => 'imp-'.self::uid(), 'subject' => 'Importado', 'status' => 'sent', 'origin' => 'ODSIGN', 'recipientsText' => 'Ana', 'recipients' => [$recipient('a1', 'Ana', 'sent')]]);
        Ctx::runAsTenant($tenantId, static fn () => $svc->upsertDetail(['id' => $imported->odsignId, 'subject' => 'Importado', 'status' => 'delivered', 'recipients' => [$recipient('a1', 'Ana', 'delivered')]]));
        $this->assertSame(0, Alert::admin()->where('tenantId', $tenantId)->where('link', "/app/odsign/envelopes/{$imported->id}")->count());
    }

    public function test_download_no_portal_registra_e_avisa_o_responsavel_pelo_documento(): void
    {
        $owner = $this->createTenantWithOwner();
        $tenantId = $owner['tenant']->id;
        $responsible = $this->addMember($tenantId, 'AUTONOMOUS_LAWYER');
        $contact = Contact::admin()->create(['tenantId' => $tenantId, 'kind' => 'PERSON', 'name' => 'Cliente Portal '.self::uid(), 'isClient' => true, 'createdById' => $owner['user']->id]);
        $matter = Matter::admin()->create(['tenantId' => $tenantId, 'type' => 'LAWSUIT', 'title' => 'Processo '.self::uid(), 'responsibleId' => $owner['user']->id, 'createdById' => $owner['user']->id]);
        MatterParty::admin()->create(['tenantId' => $tenantId, 'matterId' => $matter->id, 'contactId' => $contact->id, 'isClient' => true]);
        $doc = Document::admin()->create(['tenantId' => $tenantId, 'kind' => 'LINK', 'description' => 'Procuração', 'url' => 'https://exemplo.com.br/doc', 'matterId' => $matter->id, 'shareWithClient' => true, 'responsibleId' => $responsible['user']->id, 'createdById' => $owner['user']->id]);
        $pu = User::admin()->create(['email' => 'portal-'.self::uid().'@teste.local', 'name' => 'Cliente Portal', 'passwordHash' => password_hash(self::PASSWORD, PASSWORD_BCRYPT, ['cost' => 4]), 'passwordChangedAt' => Carbon::now()]);
        Membership::admin()->create(['tenantId' => $tenantId, 'userId' => $pu->id, 'profile' => 'COLLABORATOR', 'status' => 'ACTIVE', 'isCustomerPortal' => true, 'contactId' => $contact->id]);
        $portal = $this->clientFor($pu->id, $tenantId, 'PORTAL');

        $this->assertSame(302, $portal->get("/portal/documents/{$doc->id}/download")->status());
        $this->assertSame(302, $portal->get("/portal/documents/{$doc->id}/download")->status());
        $this->assertNotNull(Document::admin()->find($doc->id)->clientDownloadedAt);
        $this->assertSame(2, AuditLog::admin()->where('tenantId', $tenantId)->where('action', 'portal.document.download')->where('entityId', $doc->id)->count());
        $alerts = Alert::admin()->where('tenantId', $tenantId)->where('dedupeKey', "portal-download:{$doc->id}:{$contact->id}")->get();
        $this->assertCount(1, $alerts);
        $this->assertSame($responsible['user']->id, $alerts[0]->userId);
        $this->assertSame('CUSTOMER_PORTAL', $alerts[0]->category);
        $this->assertSame("{$contact->name} baixou o documento: Procuração", $alerts[0]->title);
        $this->assertSame("/app/matters/{$matter->id}?tab=documents", $alerts[0]->link);
        // O documento não compartilhado continua 404 e não avisa.
        $hidden = Document::admin()->create(['tenantId' => $tenantId, 'kind' => 'LINK', 'description' => 'Interno', 'url' => 'https://exemplo.com.br/x', 'matterId' => $matter->id, 'shareWithClient' => false, 'responsibleId' => $responsible['user']->id, 'createdById' => $owner['user']->id]);
        $this->assertSame(404, $portal->get("/portal/documents/{$hidden->id}/download")->status());
        $this->assertNull(Document::admin()->find($hidden->id)->clientDownloadedAt);
        // Arquivo que não sai do armazenamento: a tentativa falha e não conta como download nem avisa.
        $missing = Document::admin()->create(['tenantId' => $tenantId, 'kind' => 'FILE', 'description' => 'Contrato', 'storageKey' => "tenants/$tenantId/nao-existe-".self::uid().'.pdf', 'fileName' => 'contrato.pdf', 'mimeType' => 'application/pdf', 'matterId' => $matter->id, 'shareWithClient' => true, 'responsibleId' => $responsible['user']->id, 'createdById' => $owner['user']->id]);
        $this->assertSame(404, $portal->get("/portal/documents/{$missing->id}/download")->status());
        $this->assertNull(Document::admin()->find($missing->id)->clientDownloadedAt);
        $this->assertSame(0, AuditLog::admin()->where('tenantId', $tenantId)->where('action', 'portal.document.download')->where('entityId', $missing->id)->count());
        $this->assertSame(0, Alert::admin()->where('tenantId', $tenantId)->where('dedupeKey', "portal-download:{$missing->id}:{$contact->id}")->count());
    }

    public function test_download_no_portal_nao_avisa_responsavel_que_nao_ve_o_processo(): void
    {
        $owner = $this->createTenantWithOwner();
        $tenantId = $owner['tenant']->id;
        $outsider = $this->addMember($tenantId, 'AUTONOMOUS_LAWYER');
        $contact = Contact::admin()->create(['tenantId' => $tenantId, 'kind' => 'PERSON', 'name' => 'Cliente '.self::uid(), 'isClient' => true, 'createdById' => $owner['user']->id]);
        // Processo privado do titular: o advogado responsável pelo documento não vê o processo.
        $matter = Matter::admin()->create(['tenantId' => $tenantId, 'type' => 'LAWSUIT', 'title' => 'Sigiloso '.self::uid(), 'visibility' => 'PRIVATE', 'responsibleId' => $owner['user']->id, 'createdById' => $owner['user']->id]);
        MatterParty::admin()->create(['tenantId' => $tenantId, 'matterId' => $matter->id, 'contactId' => $contact->id, 'isClient' => true]);
        $doc = Document::admin()->create(['tenantId' => $tenantId, 'kind' => 'LINK', 'description' => 'Acordo sigiloso', 'url' => 'https://exemplo.com.br/doc', 'matterId' => $matter->id, 'shareWithClient' => true, 'responsibleId' => $outsider['user']->id, 'createdById' => $owner['user']->id]);
        $pu = User::admin()->create(['email' => 'portal-'.self::uid().'@teste.local', 'name' => 'Cliente Portal', 'passwordHash' => password_hash(self::PASSWORD, PASSWORD_BCRYPT, ['cost' => 4]), 'passwordChangedAt' => Carbon::now()]);
        Membership::admin()->create(['tenantId' => $tenantId, 'userId' => $pu->id, 'profile' => 'COLLABORATOR', 'status' => 'ACTIVE', 'isCustomerPortal' => true, 'contactId' => $contact->id]);

        $this->assertSame(302, $this->clientFor($pu->id, $tenantId, 'PORTAL')->get("/portal/documents/{$doc->id}/download")->status());
        $this->assertNotNull(Document::admin()->find($doc->id)->clientDownloadedAt);
        $this->assertSame(0, Alert::admin()->where('tenantId', $tenantId)->where('dedupeKey', "portal-download:{$doc->id}:{$contact->id}")->count());
    }
}
