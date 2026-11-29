<?php

namespace Tests\Feature;

use App\Core\Database\Db;
use App\Core\Services\AuditService;
use App\Core\Services\SettingsService;
use App\Core\Support\UserDeletion;
use App\Models\AuditLog;
use App\Models\MarketingConversion;
use App\Models\PlatformInvoice;
use App\Models\Subscription;
use App\Models\SupportContact;
use App\Models\SupportConversation;
use App\Models\SupportMessage;
use App\Models\Tenant;
use App\Models\TenantAttribution;
use App\Models\User;
use App\Modules\Marketing\ConversionSettings;
use App\Modules\Marketing\ConversionsService;
use App\Modules\Marketing\GoogleAdsClient;
use App\Modules\Marketing\GoogleAdsConversions;
use App\Modules\Support\SupportRetentionService;
use Illuminate\Support\Carbon;
use Illuminate\Support\Facades\Http;
use Illuminate\Support\Facades\Log;
use Mockery;
use RuntimeException;
use Tests\TestCase;

class AccountDeletionPrivacyTest extends TestCase
{
    /** Conta que pode sair: a titularidade já foi transferida para outro administrador. */
    private function transferredAccount(): array
    {
        $t = $this->createTenantWithOwner();
        $successor = $this->addMember($t['tenant']->id, 'COORDINATOR', ['isAdmin' => true]);
        Tenant::admin()->where('id', $t['tenant']->id)->update(['ownerUserId' => $successor['user']->id]);
        $t['tenant']->refresh();
        $t['successor'] = $successor['user'];
        $t['attribution'] = TenantAttribution::admin()->create([
            'tenantId' => $t['tenant']->id, 'userId' => $t['user']->id, 'channel' => 'EMAIL',
            'gclid' => 'G-'.self::uid(), 'gbraid' => 'GB-'.self::uid(), 'wbraid' => 'WB-'.self::uid(),
            'fbclid' => 'FB-'.self::uid(), 'msclkid' => 'MS-'.self::uid(),
            'utmSource' => 'campanha', 'utmTerm' => 'termo livre', 'landingPage' => '/pagina',
            'arrivedAt' => Carbon::now()->subDay(), 'signupAt' => Carbon::now()->subDay(),
            'importedMatters' => 4, 'firstPaidCents' => '21900',
        ]);

        return $t;
    }

    private function conversion(string $tenantId, string $destination, string $status = 'PENDING'): MarketingConversion
    {
        $kind = ['GOOGLE_ADS' => 'gclid', 'META' => 'fbclid', 'MICROSOFT_ADS' => 'msclkid'][$destination];

        return MarketingConversion::admin()->create([
            'tenantId' => $tenantId, 'event' => 'cadastro', 'reference' => self::uid(),
            'destination' => $destination, 'occurredAt' => Carbon::now(), 'valueCents' => '21900',
            'clickKind' => $kind, 'clickId' => 'CLICK-'.self::uid(), 'clickAt' => Carbon::now()->subDay(),
            'status' => $status, 'nextAttemptAt' => Carbon::now(), 'requestId' => 'request-'.self::uid(),
            'sentAt' => $status === 'SENT' ? Carbon::now() : null,
        ]);
    }

    /** @return array{contact: SupportContact, conversation: SupportConversation, message: SupportMessage} */
    private function support(User $user, string $link): array
    {
        $contact = SupportContact::admin()->create([
            'name' => $user->name, 'nameSource' => 'USER', 'email' => $user->email,
            'userId' => $user->id, 'userLink' => $link,
        ]);
        $conversation = SupportConversation::admin()->create([
            'channel' => 'SITE', 'channelKey' => 'privacy-test:'.self::uid(), 'contactId' => $contact->id,
        ]);
        $message = SupportMessage::admin()->create([
            'conversationId' => $conversation->id, 'direction' => 'IN', 'author' => 'CONTACT',
            'type' => 'text', 'body' => 'Mensagem de teste',
        ]);

        return compact('contact', 'conversation', 'message');
    }

    public function test_exclusao_remove_origem_pessoal_e_repeticoes_sem_alterar_escritorio_fatura_ou_auditoria(): void
    {
        $t = $this->transferredAccount();
        $other = $this->transferredAccount();
        $untouched = $this->conversion($other['tenant']->id, 'GOOGLE_ADS');
        $rows = [
            $this->conversion($t['tenant']->id, 'GOOGLE_ADS'),
            $this->conversion($t['tenant']->id, 'META'),
            $this->conversion($t['tenant']->id, 'MICROSOFT_ADS', 'SENT'),
        ];
        $this->setPlanFunctions($t['tenant']->id, []);
        $invoice = PlatformInvoice::admin()->create([
            'tenantId' => $t['tenant']->id,
            'subscriptionId' => Subscription::admin()->where('tenantId', $t['tenant']->id)->value('id'),
            'value' => '219.00', 'dueDate' => Carbon::now(), 'status' => 'PENDING',
            'origin' => ['gclid' => 'INVOICE-'.self::uid()],
        ]);
        $invoiceBefore = $invoice->toArray();
        $tenantBefore = $t['tenant']->toArray();
        $audit = AuditLog::admin()->create([
            'actorId' => $t['user']->id, 'action' => 'privacy.fixture', 'entity' => 'User',
            'entityId' => $t['user']->id, 'ip' => '192.0.2.1', 'after' => ['name' => $t['user']->name],
        ]);
        $auditBefore = $audit->toArray();

        $t['client']->post('/me/account-deletion', ['password' => self::PASSWORD])->assertOk()->assertJson(['status' => 'DELETED']);

        $a = $t['attribution']->fresh();
        foreach (['userId', 'gclid', 'gbraid', 'wbraid', 'fbclid', 'msclkid', 'utmSource', 'utmTerm', 'landingPage', 'arrivedAt'] as $field) {
            $this->assertNull($a->{$field}, $field);
        }
        $this->assertNotNull($a->measurementDisabledAt);
        $this->assertSame(4, $a->importedMatters);
        $this->assertSame('21900', $a->firstPaidCents);
        foreach ($rows as $row) {
            $row->refresh();
            $this->assertSame('EXCLUDED', $row->status);
            foreach (['clickKind', 'clickId', 'clickAt', 'nextAttemptAt', 'requestId'] as $field) {
                $this->assertNull($row->{$field}, $field);
            }
        }
        $this->assertSame($invoiceBefore, $invoice->fresh()->toArray());
        $this->assertSame($tenantBefore, $t['tenant']->fresh()->toArray());
        $this->assertSame($auditBefore, $audit->fresh()->toArray());
        $this->assertNotNull(User::admin()->find($t['successor']->id));
        $this->assertSame($other['user']->id, $other['attribution']->fresh()->userId);
        $this->assertNull($other['attribution']->fresh()->measurementDisabledAt);
        $this->assertSame('PENDING', $untouched->fresh()->status);
        $this->assertSame($untouched->clickId, $untouched->fresh()->clickId);
    }

    public function test_marcador_impede_eventos_novos_meta_sem_clique_e_remessas_reenfileiradas(): void
    {
        $t = $this->transferredAccount();
        $settings = app(SettingsService::class);
        $before = $settings->get(ConversionSettings::KEY);
        $settings->set(ConversionSettings::KEY, [
            'policyPublishedAt' => '2026-11-29',
            'meta' => ['enabled' => true, 'onlyAdClicks' => false],
        ]);
        Http::fake();
        try {
            $this->setPlanFunctions($t['tenant']->id, []);
            $invoice = PlatformInvoice::admin()->create([
                'tenantId' => $t['tenant']->id,
                'subscriptionId' => Subscription::admin()->where('tenantId', $t['tenant']->id)->value('id'),
                'value' => '219.00', 'dueDate' => Carbon::now(), 'status' => 'PENDING',
                'origin' => ['gclid' => 'INVOICE-'.self::uid(), 'fbclid' => 'INVOICE-FB-'.self::uid()],
            ]);
            $t['client']->post('/me/account-deletion', ['password' => self::PASSWORD])->assertOk();
            $svc = app(ConversionsService::class);
            $this->assertSame([], $svc->record($t['tenant']->id, 'renovacao', $invoice->id, 21900, Carbon::now(), $invoice->id));
            $this->assertSame(GoogleAdsConversions::DELETED_ACCOUNT_NOTE, GoogleAdsConversions::exclusion($t['tenant']->id));

            // Simula jobs antigos/repetição do CSV: ambos reavaliam a exclusão antes de qualquer saída.
            $meta = $this->conversion($t['tenant']->id, 'META');
            $sent = $this->conversion($t['tenant']->id, 'GOOGLE_ADS', 'SENT');
            $svc->deliverMeta($meta->id);
            $csv = $svc->file('GOOGLE_ADS');
            $this->assertSame('EXCLUDED', $meta->fresh()->status);
            $this->assertSame('EXCLUDED', $sent->fresh()->status);
            $this->assertStringNotContainsString($sent->clickId, $csv);

            $googlePending = $this->conversion($t['tenant']->id, 'GOOGLE_ADS');
            $googleSent = $this->conversion($t['tenant']->id, 'GOOGLE_ADS', 'SENT');
            $google = app(GoogleAdsConversions::class);
            $this->assertSame('EXCLUDED', $google->deliver($googlePending, []));
            $this->assertSame('EXCLUDED', $google->check($googleSent, []));
            $validationSettings = Mockery::mock(ConversionSettings::class);
            $validationSettings->shouldReceive('googleApi')->once()->andReturn([]);
            $validator = new GoogleAdsConversions($validationSettings, app(GoogleAdsClient::class));
            $validation = $validator->validateRows(collect([$googlePending]));
            $this->assertFalse($validation[0]['ok']);
            $this->assertSame(GoogleAdsConversions::DELETED_ACCOUNT_NOTE, $validation[0]['message']);
            Http::assertNothingSent();
        } finally {
            if ($before === null) {
                $settings->remove(ConversionSettings::KEY);
            } else {
                $settings->set(ConversionSettings::KEY, $before);
            }
        }
    }

    public function test_suporte_confirmado_sai_so_apos_commit_e_nao_apaga_coincidencias_de_telefone(): void
    {
        $t = $this->transferredAccount();
        $app = $this->support($t['user'], 'APP');
        $verified = $this->support($t['user'], 'VERIFIED');
        $phoneMatch = $this->support($t['user'], 'PHONE_MATCH');
        $other = $this->support($t['successor'], 'APP');

        Db::adminTx(function () use ($t, $app, $verified): void {
            $user = User::admin()->where('id', $t['user']->id)->lockForUpdate()->firstOrFail();
            UserDeletion::deleteWithinTransaction($user, app(AuditService::class), 'user.self_delete');
            $this->assertNotNull(SupportContact::admin()->find($app['contact']->id));
            $this->assertNotNull(SupportMessage::admin()->find($verified['message']->id));
        });

        foreach ([$app, $verified] as $removed) {
            $this->assertNull(SupportContact::admin()->find($removed['contact']->id));
            $this->assertNull(SupportConversation::admin()->find($removed['conversation']->id));
            $this->assertNull(SupportMessage::admin()->find($removed['message']->id));
        }
        $this->assertNotNull($phoneMatch['contact']->fresh());
        $this->assertNull($phoneMatch['contact']->fresh()->userId);
        $this->assertNotNull($other['contact']->fresh());
        $this->assertSame($t['successor']->id, $other['contact']->fresh()->userId);
    }

    public function test_rollback_preserva_origem_conversoes_e_nao_executa_limpeza_de_suporte(): void
    {
        $t = $this->transferredAccount();
        $support = $this->support($t['user'], 'APP');
        $conversion = $this->conversion($t['tenant']->id, 'GOOGLE_ADS');
        $retention = Mockery::mock(SupportRetentionService::class);
        $retention->shouldNotReceive('deleteContact');
        $this->app->instance(SupportRetentionService::class, $retention);

        try {
            Db::adminTx(function () use ($t): void {
                $user = User::admin()->where('id', $t['user']->id)->lockForUpdate()->firstOrFail();
                UserDeletion::deleteWithinTransaction($user, app(AuditService::class), 'user.self_delete');
                throw new RuntimeException('rollback de teste');
            });
            $this->fail('A transação deveria reverter.');
        } catch (RuntimeException $e) {
            $this->assertSame('rollback de teste', $e->getMessage());
        }

        $this->assertNotNull(User::admin()->find($t['user']->id));
        $this->assertSame($t['user']->id, $t['attribution']->fresh()->userId);
        $this->assertNull($t['attribution']->fresh()->measurementDisabledAt);
        $this->assertSame($t['attribution']->gclid, $t['attribution']->fresh()->gclid);
        $this->assertSame('PENDING', $conversion->fresh()->status);
        $this->assertSame($conversion->clickId, $conversion->fresh()->clickId);
        $this->assertNotNull($support['message']->fresh());
        $this->assertSame($t['user']->id, $support['contact']->fresh()->userId);
    }

    public function test_falha_no_suporte_apos_commit_nao_finge_reverter_a_conta(): void
    {
        $t = $this->transferredAccount();
        $support = $this->support($t['user'], 'APP');
        $retention = Mockery::mock(SupportRetentionService::class);
        $retention->shouldReceive('deleteContact')->once()->with($support['contact']->id, 'Exclusão da conta vinculada.')
            ->andThrow(new RuntimeException('falha de teste'));
        $this->app->instance(SupportRetentionService::class, $retention);
        Log::shouldReceive('warning')->once()->with('Exclusão de conta: limpeza do contato de suporte não concluída.', Mockery::type('array'));

        $t['client']->post('/me/account-deletion', ['password' => self::PASSWORD])->assertOk()->assertJson(['status' => 'DELETED']);

        $this->assertNull(User::admin()->find($t['user']->id));
        $this->assertNotNull($support['contact']->fresh());
        $this->assertNull($support['contact']->fresh()->userId);
    }
}
