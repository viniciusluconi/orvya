<?php

namespace Tests\Feature;

use App\Core\Context\Ctx;
use App\Core\Context\RequestCtx;
use App\Core\Jobs\JobsService;
use App\Core\Services\SettingsService;
use App\Models\AuditLog;
use App\Models\OutboundMessage;
use App\Models\Plan;
use App\Models\PlatformInvoice;
use App\Models\Subscription;
use App\Models\SupportConsent;
use App\Models\SupportConversation;
use App\Models\SupportMessage;
use App\Models\SupportOutreach;
use App\Models\Tenant;
use App\Models\User;
use App\Models\WhatsAppTemplate;
use App\Modules\Subscription\DunningService;
use App\Modules\Support\Assistant\SupportTools;
use App\Modules\Support\Outreach\OutreachConsent;
use App\Modules\Support\Outreach\OutreachJourneys;
use App\Modules\Support\Outreach\OutreachService;
use App\Modules\Support\Outreach\OutreachSettings;
use App\Modules\Support\SupportIntents;
use App\Modules\WhatsApp\TemplateBuilder;
use App\Modules\WhatsApp\TemplateSchema;
use App\Modules\WhatsApp\WhatsAppChannel;
use App\Modules\WhatsApp\WhatsAppSettings;
use App\Modules\WhatsApp\WhatsAppTemplatesService;
use Illuminate\Support\Carbon;
use Illuminate\Support\Facades\DB as Database;
use Illuminate\Testing\TestResponse;
use Tests\TestCase;

/**
 * Mensagens automáticas do WhatsApp do Orvya (jornadas de conta, cobrança e marketing): aceite no app e boas-vindas,
 * lembretes de vencimento com os botões (fatura por e-mail, já paguei), atraso nos dias da régua e aviso de suspensão,
 * acesso suspenso, pagamento confirmado, fim do teste, marketing só com o aceite de novidades e os limites de
 * frequência, parar (PARAR, parar promoções, o botão e a IA), horário de envio, idempotência, a tela do Super Admin,
 * os modelos recomendados e Marketing no editor. Meta simulada; tudo numa transação desfeita no fim de cada teste.
 */
class SupportOutreachTest extends TestCase
{
    /** Celular da Maria como fica no cadastro (DDD + número) e como a Meta manda (antigo, sem o 9). */
    private const PHONE = '45991827364';

    private const E164 = '5545991827364';

    private const WA = '554591827364';

    private WhatsAppMetaFake $meta;

    protected function setUp(): void
    {
        parent::setUp();
        Database::connection('admin')->beginTransaction();
        // Aceites gravados por outros testes (o cadastro grava o de origem SIGNUP sem transação) virariam candidatos às
        // boas-vindas da rodada; dentro da transação, desfeita no fim do teste.
        SupportConsent::admin()->delete();
        foreach (WhatsAppSettings::FIELDS as [$key]) {
            config(["orvya.whatsapp.$key" => null]);
        }
        $this->meta = (new WhatsAppMetaFake)->install();
        WhatsAppMetaFake::configure();
        User::admin()->where('platformRole', '!=', 'NONE')->update(['isActive' => false]);
        // Quarta-feira, 10h em Brasília: dentro do horário de envio.
        Carbon::setTestNow(Carbon::parse('2026-11-18 13:00:00', 'UTC'));
    }

    protected function tearDown(): void
    {
        Carbon::setTestNow();
        Database::connection('admin')->rollBack();
        parent::tearDown();
    }

    // ---------------------------------------------------------------- apoio

    /** Modelo recomendado já aprovado pela Meta (mesmo corpo e variáveis da criação). */
    private function approve(string $name): WhatsAppTemplate
    {
        $r = WhatsAppTemplatesService::RECOMMENDED[$name];
        $built = TemplateBuilder::build(['name' => $name, 'language' => 'pt_BR', 'category' => $r['category'], 'body' => $r['body'], 'footer' => $r['footer'], 'buttons' => WhatsAppTemplatesService::recommendedButtons($r['buttons'])]);

        return WhatsAppTemplate::admin()->create(['metaId' => (string) random_int(100000, 999999999), 'name' => $name, 'language' => 'pt_BR', 'category' => $r['category'], 'status' => 'APPROVED', 'components' => $built['payload']['components'], 'variables' => $built['variables']]);
    }

    /** @param array<string, mixed> $patch */
    private function enable(array $patch = []): void
    {
        app(OutreachSettings::class)->save(['enabled' => true] + $patch, null);
    }

    /** Escritório com o titular de celular confirmado. @return array{client: ApiClient, user: User, tenant: Tenant} */
    private function office(string $status = 'ACTIVE', string $phone = self::PHONE, array $tenant = []): array
    {
        $o = $this->createTenantWithOwner(['name' => 'Silva Advogados '.self::uid()]);
        $o['user']->update(['name' => 'Maria Silva', 'phone' => $phone, 'phoneVerifiedAt' => Carbon::now()->subDay()]);
        $o['tenant']->update(['status' => $status] + $tenant);

        return ['client' => $o['client'], 'user' => $o['user']->refresh(), 'tenant' => $o['tenant']->refresh()];
    }

    private function consent(string $purpose, string $phone = self::E164, bool $granted = true): void
    {
        app(OutreachConsent::class)->set($phone, $purpose, $granted, 'APP');
    }

    private function invoice(Tenant $t, string $status, string $due, array $extra = []): PlatformInvoice
    {
        $sub = Subscription::admin()->where('tenantId', $t->id)->first()
            ?? Subscription::admin()->create(['tenantId' => $t->id, 'planId' => Plan::admin()->firstOrFail()->id, 'cycle' => 'MONTHLY', 'status' => 'ACTIVE', 'isComplimentary' => false]);

        return PlatformInvoice::admin()->create(['tenantId' => $t->id, 'subscriptionId' => $sub->id, 'kind' => 'SUBSCRIPTION', 'value' => '189.90', 'dueDate' => Carbon::parse($due.'T00:00:00Z'), 'status' => $status, 'billingType' => 'PIX', 'asaasPaymentId' => 'pay_'.self::uid(), 'invoiceUrl' => 'https://sandbox.asaas.com/i/'.self::uid()] + $extra);
    }

    private function sendRound(): array
    {
        return Ctx::run(new RequestCtx('job'), static fn () => app(OutreachService::class)->run());
    }

    /** @return list<array<string, mixed>> modelos enviados à Meta */
    private function templatesSent(?string $name = null): array
    {
        return array_values(array_filter($this->meta->messages(), static fn ($m) => ($m['type'] ?? null) === 'template' && ($name === null || $m['template']['name'] === $name)));
    }

    /** @return list<string> */
    private static function bodyParams(array $message): array
    {
        foreach ($message['template']['components'] ?? [] as $c) {
            if ($c['type'] === 'body') {
                return array_column($c['parameters'], 'text');
            }
        }

        return [];
    }

    /** @return array<int, string> índice do botão => payload */
    private static function payloads(array $message): array
    {
        $out = [];
        foreach ($message['template']['components'] ?? [] as $c) {
            if (($c['sub_type'] ?? null) === 'quick_reply') {
                $out[(int) $c['index']] = $c['parameters'][0]['payload'];
            }
        }

        return $out;
    }

    private function webhook(array $value): TestResponse
    {
        $raw = json_encode(['object' => 'whatsapp_business_account', 'entry' => [['id' => WhatsAppMetaFake::WABA, 'changes' => [['field' => 'messages', 'value' => $value]]]]], JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES);

        return $this->call('POST', '/api/v1/webhooks/whatsapp', [], [], [], ['CONTENT_TYPE' => 'application/json', 'HTTP_ACCEPT' => 'application/json', 'HTTP_X_HUB_SIGNATURE_256' => 'sha256='.hash_hmac('sha256', $raw, WhatsAppMetaFake::APP_SECRET)], $raw);
    }

    /** Mensagem recebida e respondida pela fila, como o worker roda. */
    private function inbound(array $message, string $from = self::WA): SupportMessage
    {
        $id = 'wamid.IN-'.self::uid();
        $this->webhook([
            'metadata' => ['phone_number_id' => WhatsAppMetaFake::PHONE_ID],
            'contacts' => [['wa_id' => $from, 'profile' => ['name' => 'Maria S.']]],
            'messages' => [$message + ['id' => $id, 'from' => $from, 'timestamp' => (string) Carbon::now()->getTimestamp()]],
        ])->assertOk();
        $m = SupportMessage::admin()->where('wamid', $id)->firstOrFail();
        Ctx::run(new RequestCtx('job'), static fn () => app(JobsService::class)->runNow('support.answer', ['messageId' => $m->id]));

        return $m->refresh();
    }

    private function tap(string $payload, string $text): SupportMessage
    {
        return $this->inbound(['type' => 'button', 'button' => ['payload' => $payload, 'text' => $text]]);
    }

    private function text(string $body): SupportMessage
    {
        return $this->inbound(['type' => 'text', 'text' => ['body' => $body]]);
    }

    // ---------------------------------------------------------------- testes

    public function test_aceite_do_cadastro_manda_as_boas_vindas_e_nao_desfaz_quem_pediu_para_parar(): void
    {
        $this->approve('orvya_boas_vindas');
        $this->enable();
        $o = $this->office();
        $outreach = app(OutreachService::class);

        // Cadastro concluído: o texto legal grava o aceite dos avisos da conta (só eles), e as boas-vindas saem pela fila.
        $outreach->signupConsent($o['user']->id);
        $row = SupportConsent::admin()->where('phone', self::E164)->where('purpose', 'ACCOUNT')->firstOrFail();
        $this->assertSame([true, 'SIGNUP', $o['user']->id, OutreachConsent::SIGNUP_TEXT['version']], [$row->granted, $row->source, $row->userId, $row->textVersion]);
        $this->assertNull(SupportConsent::admin()->where('phone', self::E164)->where('purpose', 'MARKETING')->first(), 'o cadastro não aceita as novidades');
        $this->assertSame('SENT', Ctx::run(new RequestCtx('job'), fn () => app(JobsService::class)->runNow(OutreachService::JOB_WELCOME, ['userId' => $o['user']->id])));
        $sent = $this->templatesSent('orvya_boas_vindas');
        $this->assertCount(1, $sent);
        $this->assertSame(['Maria'], self::bodyParams($sent[0]));

        // O número pediu para parar: outro cadastro com ele não desfaz a recusa.
        app(OutreachConsent::class)->set(self::E164, 'ACCOUNT', false, 'WHATSAPP');
        $outreach->signupConsent($o['user']->id);
        $row->refresh();
        $this->assertSame([false, 'WHATSAPP'], [$row->granted, $row->source]);
        $this->assertSame(['team', 'more'], [OutreachJourneys::buttonAction('Quero ajuda para começar'), OutreachJourneys::buttonAction('Quero saber mais')]);
    }

    public function test_aceite_no_app_manda_as_boas_vindas_uma_vez_e_a_conversa_so_entra_na_lista_quando_a_pessoa_responde(): void
    {
        $this->approve('orvya_boas_vindas');
        $o = $this->office();
        $sa = $this->createSuperAdmin();

        // Desligadas: o app não mostra o aceite e não deixa gravar.
        $this->assertArrayNotHasKey('whatsappNotices', (array) $o['client']->get('/auth/me')->assertOk()->json('features'));
        $o['client']->put('/me/whatsapp', ['account' => true])->assertStatus(409);

        $this->enable();
        $this->assertTrue($o['client']->get('/auth/me')->json('features.whatsappNotices'));
        $this->assertArrayNotHasKey('whatsappNotices', (array) $sa['client']->get('/auth/me')->json('features'), 'a equipe da plataforma não recebe o aceite');
        $view = $o['client']->get('/me/whatsapp')->assertOk()->json();
        $this->assertSame([true, true, null, null], [$view['available'], $view['hasPhone'], $view['account'], $view['marketing']]);
        $this->assertStringContainsString('9182-7364', (string) $view['phone']);

        $o['client']->put('/me/whatsapp', ['account' => true])->assertOk()->assertJsonPath('account', true)->assertJsonPath('marketing', null);
        $row = SupportConsent::admin()->where('phone', self::E164)->where('purpose', 'ACCOUNT')->firstOrFail();
        $this->assertSame([true, 'APP', $o['user']->id, OutreachConsent::TEXTS['ACCOUNT']['version']], [$row->granted, $row->source, $row->userId, $row->textVersion]);
        $audit = AuditLog::admin()->where('action', 'support.consent.grant')->where('entityId', $row->id)->firstOrFail();
        $this->assertStringNotContainsString(self::E164, (string) json_encode($audit->after), 'a auditoria guarda o celular mascarado');

        // As boas-vindas saem pela fila logo depois do aceite.
        $this->assertSame('SENT', Ctx::run(new RequestCtx('job'), fn () => app(JobsService::class)->runNow(OutreachService::JOB_WELCOME, ['userId' => $o['user']->id])));
        $sent = $this->templatesSent('orvya_boas_vindas');
        $this->assertCount(1, $sent);
        $this->assertSame(['Maria'], self::bodyParams($sent[0]));
        $outreach = SupportOutreach::admin()->where('journey', 'welcome')->firstOrFail();
        $this->assertSame(['SENT', 'UTILITY', 'welcome:'.self::E164], [$outreach->status, $outreach->category, $outreach->dedupeKey]);
        $this->assertSame([0 => SupportIntents::OUTREACH_PREFIX.$outreach->id.':team'], self::payloads($sent[0]), '"Quero ajuda para começar" pede a equipe');
        $c = SupportConversation::admin()->findOrFail($outreach->conversationId);
        $this->assertNull($c->lastMessageAt, 'conversa só com aviso automático fica fora da lista');
        $this->assertSame('outreach', SupportMessage::admin()->findOrFail($outreach->messageId)->action);

        // Outra rodada, outro aceite: as boas-vindas não se repetem para o número.
        $this->sendRound();
        $o['client']->put('/me/whatsapp', ['account' => false])->assertOk()->assertJsonPath('account', false);
        $o['client']->put('/me/whatsapp', ['account' => true])->assertOk();
        $this->sendRound();
        $this->assertCount(1, $this->templatesSent('orvya_boas_vindas'));

        // A pessoa responde: a conversa entra na lista e a resposta conta para o aviso.
        $this->text('Oi! Obrigada');
        $this->assertNotNull($c->refresh()->lastMessageAt);
        $this->assertNotNull($outreach->refresh()->repliedAt);
        $this->assertSame('text', $outreach->reply);
        $this->assertTrue($sa['client']->get('/superadmin/support/conversations')->assertOk()->json('outreach.enabled'));

        // Celular sem confirmação (o SMS saiu em 11/2026) também recebe; sem celular, o app pede o número.
        $o['user']->update(['phoneVerifiedAt' => null]);
        $o['client']->put('/me/whatsapp', ['marketing' => true])->assertOk()->assertJsonPath('hasPhone', true)->assertJsonPath('marketing', true);
        $o['user']->update(['phone' => null]);
        $o['client']->put('/me/whatsapp', ['marketing' => false])->assertStatus(422)->assertJsonPath('error.details.fieldErrors.0.path', 'phone');
    }

    public function test_lembrete_de_vencimento_com_os_botoes_de_fatura_por_email_e_ja_paguei(): void
    {
        $this->approve('orvya_fatura_vencendo');
        $this->enable();
        $o = $this->office();
        $other = $this->addMember($o['tenant']->id, 'COORDINATOR', ['isAdmin' => true]);
        $other['user']->update(['phone' => '45999990000', 'phoneVerifiedAt' => Carbon::now()]); // sem aceite: não recebe
        $this->consent('ACCOUNT');
        $inv = $this->invoice($o['tenant'], 'PENDING', '2026-11-21');
        $this->invoice($o['tenant'], 'PENDING', '2026-11-22', ['billingType' => 'CREDIT_CARD']); // cartão: cobrança automática

        $result = $this->sendRound();
        $this->assertSame(1, $result['sent']);
        $sent = $this->templatesSent('orvya_fatura_vencendo');
        $this->assertCount(1, $sent);
        $this->assertSame(['Maria', $o['tenant']->name, 'R$ 189,90', '21/11/2026'], self::bodyParams($sent[0]));
        $outreach = SupportOutreach::admin()->where('journey', 'invoice_due')->firstOrFail();
        $this->assertSame([$inv->id, $o['tenant']->id, 'invoice_due:'.$inv->id.':3:'.$o['user']->id], [$outreach->invoiceId, $outreach->tenantId, $outreach->dedupeKey]);
        $payloads = self::payloads($sent[0]);
        $this->assertSame([SupportIntents::OUTREACH_PREFIX.$outreach->id.':email', SupportIntents::OUTREACH_PREFIX.$outreach->id.':paid'], array_values($payloads));

        // Idempotente: outra rodada não manda de novo.
        $this->sendRound();
        $this->assertCount(1, $this->templatesSent('orvya_fatura_vencendo'));

        // "Receber por e-mail": a fatura vai aos e-mails de cobrança; nada dela aparece na conversa.
        $m = $this->tap($payloads[array_key_first($payloads)], 'Receber por e-mail');
        $this->assertSame('outreach', $m->intent);
        $this->assertTrue(OutboundMessage::admin()->where('template', 'invoice-resend')->where('tenantId', $o['tenant']->id)->exists());
        $this->assertStringStartsWith('Pronto: enviamos a fatura', (string) collect($this->meta->texts())->last());
        $this->assertStringNotContainsString('asaas.com', implode("\n", $this->meta->texts()));
        $this->assertSame('email', $outreach->refresh()->reply);
        $this->assertTrue(AuditLog::admin()->where('action', 'support.invoiceEmailed')->where('entityId', $outreach->conversationId)->exists());
        $mails = OutboundMessage::admin()->where('template', 'invoice-resend')->where('tenantId', $o['tenant']->id)->count();
        $this->assertSame(2, $mails, 'um e-mail para cada administrador');
        $this->tap($payloads[array_key_first($payloads)], 'Receber por e-mail');
        $this->assertStringContainsString('já foi reenviada há pouco', (string) collect($this->meta->texts())->last());
        $this->assertSame($mails, OutboundMessage::admin()->where('template', 'invoice-resend')->where('tenantId', $o['tenant']->id)->count(), 'o segundo toque não reenvia');

        // "Já paguei" sem o assistente: os prazos de confirmação.
        $this->tap(SupportIntents::OUTREACH_PREFIX.$outreach->id.':paid', 'Já paguei');
        $this->assertSame(OutreachService::PAID_TEXT, collect($this->meta->texts())->last());

        // Botão de outro envio (de outra conversa) não vale. (Uma hora depois: no máximo 3 respostas automáticas por hora.)
        Carbon::setTestNow(Carbon::now()->addMinutes(61));
        $foreign = SupportOutreach::admin()->create(['journey' => 'invoice_due', 'category' => 'UTILITY', 'dedupeKey' => 'x:'.self::uid(), 'phone' => '5511988887777', 'invoiceId' => $inv->id, 'status' => 'SENT']);
        $this->tap(SupportIntents::OUTREACH_PREFIX.$foreign->id.':email', 'Receber por e-mail');
        $this->assertStringStartsWith('Não encontrei a fatura deste aviso', (string) collect($this->meta->texts())->last());
    }

    public function test_atraso_segue_os_dias_da_regua_com_o_aviso_de_suspensao_e_a_regua_pausada_nao_envia(): void
    {
        $this->approve('orvya_fatura_vencida');
        $this->approve('orvya_aviso_suspensao');
        $this->approve('orvya_fatura_vence_hoje');
        $this->enable();
        app(SettingsService::class)->set('billing.dunning', ['enabled' => true, 'overdueNoticeDays' => [1, 5, 10], 'suspendAfterDays' => 15, 'cancelAfterDays' => 60, 'skipComplimentary' => true]);
        $a = $this->office();
        $b = $this->office('PAST_DUE', '45988887777');
        $paused = $this->office('PAST_DUE', '45977776666', ['dunningPausedUntil' => Carbon::now()->addDays(5)]);
        $this->consent('ACCOUNT');
        $this->consent('ACCOUNT', '5545988887777');
        $this->consent('ACCOUNT', '5545977776666');
        $this->invoice($a['tenant'], 'OVERDUE', '2026-11-13'); // 5 dias: segundo aviso
        $this->invoice($b['tenant'], 'OVERDUE', '2026-11-08'); // 10 dias: aviso de suspensão
        $this->invoice($paused['tenant'], 'OVERDUE', '2026-11-13');
        $today = $this->invoice($a['tenant'], 'PENDING', '2026-11-18');

        $this->sendRound();
        $overdue = $this->templatesSent('orvya_fatura_vencida');
        $this->assertCount(1, $overdue);
        $this->assertSame(['Maria', $a['tenant']->name, 'R$ 189,90', '13/11/2026'], self::bodyParams($overdue[0]));
        $this->assertStringEndsWith(':5:'.$a['user']->id, SupportOutreach::admin()->where('journey', 'invoice_overdue')->firstOrFail()->dedupeKey);
        $warning = $this->templatesSent('orvya_aviso_suspensao');
        $this->assertCount(1, $warning);
        $this->assertSame(['Maria', $b['tenant']->name, 'R$ 189,90', '08/11/2026', '23/11/2026'], self::bodyParams($warning[0]), 'a data da suspensão é o vencimento mais os dias da régua');
        $this->assertCount(1, $this->templatesSent('orvya_fatura_vence_hoje'));
        $this->assertSame($today->id, SupportOutreach::admin()->where('journey', 'invoice_due_today')->firstOrFail()->invoiceId);
        $this->assertFalse(SupportOutreach::admin()->where('tenantId', $paused['tenant']->id)->exists(), 'régua pausada: nada sai');
    }

    public function test_limite_diario_pula_o_aviso_e_fica_registrado(): void
    {
        $this->approve('orvya_fatura_vencendo');
        $this->enable(['dailyLimit' => 1]);
        $o = $this->office();
        $this->consent('ACCOUNT');
        $this->invoice($o['tenant'], 'PENDING', '2026-11-21');
        $this->invoice($o['tenant'], 'PENDING', '2026-11-21');

        $result = $this->sendRound();
        $this->assertSame([1, 1], [$result['sent'], $result['skipped']]);
        $skipped = SupportOutreach::admin()->where('status', 'SKIPPED')->firstOrFail();
        $this->assertStringContainsString('Limite de 1 mensagens automáticas por dia', (string) $skipped->reason);
        $this->assertCount(1, $this->templatesSent());
    }

    public function test_pagamento_confirmado_depois_do_atraso_acesso_suspenso_e_fim_do_teste(): void
    {
        foreach (['orvya_pagamento_confirmado', 'orvya_acesso_suspenso', 'orvya_teste_terminando'] as $name) {
            $this->approve($name);
        }
        $this->enable();
        $paid = $this->office();
        $suspended = $this->office('SUSPENDED', '45988887777', ['suspendedReason' => 'DELINQUENCY', 'suspendedAt' => Carbon::now()->subHours(3)]);
        $trial = $this->office('TRIAL', '45977776666', ['trialEndsAt' => Carbon::parse('2026-11-21 15:00:00', 'UTC')]);
        foreach ([self::E164, '5545988887777', '5545977776666'] as $p) {
            $this->consent('ACCOUNT', $p);
        }
        $this->invoice($paid['tenant'], 'RECEIVED', '2026-11-10', ['paidAt' => Carbon::now()->subHour()]);
        $this->invoice($paid['tenant'], 'RECEIVED', '2026-11-20', ['paidAt' => Carbon::now()->subHour()]); // em dia: sem mensagem
        $this->invoice($suspended['tenant'], 'OVERDUE', '2026-11-01');

        $this->sendRound();
        $confirmed = $this->templatesSent('orvya_pagamento_confirmado');
        $this->assertCount(1, $confirmed);
        $this->assertSame(['Maria', 'R$ 189,90', $paid['tenant']->name], self::bodyParams($confirmed[0]));
        $this->assertSame(['Maria', $suspended['tenant']->name, 'R$ 189,90'], self::bodyParams($this->templatesSent('orvya_acesso_suspenso')[0]));
        $this->assertSame(['Maria', $trial['tenant']->name, '21/11/2026'], self::bodyParams($this->templatesSent('orvya_teste_terminando')[0]));
    }

    public function test_marketing_so_com_o_aceite_de_novidades_no_maximo_uma_por_semana_e_o_botao_de_parar(): void
    {
        $this->approve('orvya_dicas_primeiros_passos');
        $this->approve('orvya_sentimos_sua_falta');
        $this->enable(['journeys' => ['onboarding_tips' => ['enabled' => true], 'reactivation' => ['enabled' => true, 'days' => [21]]]]);
        $o = $this->office('TRIAL');
        Tenant::admin()->where('id', $o['tenant']->id)->update(['createdAt' => Carbon::now()->subDays(2)]);
        $member = $this->addMember($o['tenant']->id, 'COLLABORATOR');
        $member['user']->update(['phone' => '45988887777', 'phoneVerifiedAt' => Carbon::now()]);
        $this->consent('ACCOUNT');
        $this->consent('MARKETING');
        $this->consent('ACCOUNT', '5545988887777'); // só os avisos da conta: não recebe marketing

        $this->sendRound();
        $tips = $this->templatesSent('orvya_dicas_primeiros_passos');
        $this->assertCount(1, $tips);
        $outreach = SupportOutreach::admin()->where('journey', 'onboarding_tips')->firstOrFail();
        $this->assertSame(['MARKETING', $o['user']->id], [$outreach->category, $outreach->userId]);
        // "Quero ajuda" chama a equipe; "Parar promoções" tira as novidades (revisão dos textos de 24/11/2026).
        $this->assertSame([SupportIntents::OUTREACH_PREFIX.$outreach->id.':team', SupportIntents::OUTREACH_PREFIX.$outreach->id.':stop'], array_values(self::payloads($tips[0])));

        // Outra jornada de marketing no mesmo dia (e na mesma semana) espera, sem registro: a Maria já recebeu as dicas.
        Tenant::admin()->where('id', $o['tenant']->id)->update(['status' => 'ACTIVE']);
        $o['user']->update(['lastLoginAt' => Carbon::now()->subDays(30)]);
        $other = $this->office('ACTIVE', '45955554444');
        $other['user']->update(['lastLoginAt' => Carbon::now()->subDays(30)]);
        $this->consent('MARKETING', '5545955554444');
        $this->sendRound();
        $this->assertCount(1, $this->templatesSent('orvya_sentimos_sua_falta'), 'só quem não recebeu marketing na semana');
        $this->assertSame(0, SupportOutreach::admin()->where('journey', 'reactivation')->where('phone', self::E164)->count());

        // "Parar promoções": tira só as novidades; os avisos da conta continuam.
        $m = $this->tap(SupportIntents::OUTREACH_PREFIX.$outreach->id.':stop', 'Parar promoções');
        $this->assertSame('optout', $m->intent);
        $this->assertSame(['ACCOUNT' => true, 'MARKETING' => false], app(OutreachConsent::class)->state(self::E164));
        $this->assertSame(OutreachService::OPTOUT_MARKETING_TEXT, collect($this->meta->texts())->last());
        $this->assertSame('stop', $outreach->refresh()->reply);
    }

    public function test_parar_por_texto_horario_de_envio_e_chave_geral(): void
    {
        $this->approve('orvya_fatura_vencendo');
        $o = $this->office();
        $this->consent('ACCOUNT');
        $this->consent('MARKETING');
        $this->invoice($o['tenant'], 'PENDING', '2026-11-21');

        $this->assertSame('desligadas', $this->sendRound()['skipped']);
        $this->enable();
        Carbon::setTestNow(Carbon::parse('2026-11-18 23:30:00', 'UTC')); // 20h30 em Brasília
        $this->assertSame('fora do horário de envio', $this->sendRound()['skipped']);
        Carbon::setTestNow(Carbon::parse('2026-11-22 13:00:00', 'UTC')); // domingo
        $this->assertSame('fora do horário de envio', $this->sendRound()['skipped']);
        $this->assertSame([], $this->templatesSent());

        // "parar promoções" por escrito: só as novidades. "PARAR": tudo, também com o assistente desligado.
        Carbon::setTestNow(Carbon::parse('2026-11-18 13:00:00', 'UTC'));
        $this->assertSame('optout', $this->text('Parar promoções')->intent);
        $this->assertSame(['ACCOUNT' => true, 'MARKETING' => false], app(OutreachConsent::class)->state(self::E164));
        $this->assertSame('optout', $this->text('PARAR')->intent);
        $this->assertSame(['ACCOUNT' => false, 'MARKETING' => false], app(OutreachConsent::class)->state(self::E164));
        $this->assertSame(OutreachService::OPTOUT_ALL_TEXT, collect($this->meta->texts())->last());
        $this->assertTrue(AuditLog::admin()->where('action', 'support.consent.revoke')->exists());
        $this->assertSame('text', $this->text('pode parar de me mandar o boleto pelo correio?')->intent, 'frase longa não é pedido para parar');

        $this->sendRound();
        $this->assertSame([], $this->templatesSent(), 'sem aceite, nada sai');
    }

    public function test_tela_do_super_admin_salva_com_auditoria_e_lista_os_envios(): void
    {
        $this->approve('orvya_fatura_vencendo');
        $sa = $this->createSuperAdmin();
        $support = $this->createSuperAdmin('SUPPORT', ['CLIENTS']);

        $view = $sa['client']->get('/superadmin/support/outreach')->assertOk()->json();
        $this->assertSame(array_keys(OutreachJourneys::JOURNEYS), array_column($view['journeys'], 'key'));
        $byKey = array_column($view['journeys'], null, 'key');
        $this->assertSame('APPROVED', $byKey['invoice_due']['template']['status']);
        $this->assertNull($byKey['welcome']['template']);
        $this->assertFalse($view['settings']['enabled']);
        $this->assertSame([true, false], [$byKey['invoice_due']['enabled'], $byKey['reactivation']['enabled']], 'conta e cobrança ligadas; marketing desligado');
        $this->assertSame(array_values(array_slice(app(DunningService::class)->policy()['overdueNoticeDays'], 0, 3)), $view['dunning']['overdueNoticeDays']);

        $support['client']->get('/superadmin/support/outreach')->assertOk();
        $support['client']->put('/superadmin/support/outreach', ['enabled' => true])->assertStatus(403);
        $sa['client']->put('/superadmin/support/outreach', ['startHour' => 20, 'endHour' => 9])->assertStatus(422);
        $saved = $sa['client']->put('/superadmin/support/outreach', ['enabled' => true, 'dailyLimit' => 3, 'journeys' => ['invoice_due' => ['days' => [5, 2, 5]], 'reactivation' => ['enabled' => true]]])->assertOk()->json();
        $this->assertSame([true, 3], [$saved['settings']['enabled'], $saved['settings']['dailyLimit']]);
        $journeys = array_column($saved['journeys'], null, 'key');
        $this->assertSame([2, 5], $journeys['invoice_due']['days']);
        $this->assertTrue($journeys['reactivation']['enabled']);
        $this->assertTrue(AuditLog::admin()->where('action', 'support.outreach.update')->where('entityId', OutreachSettings::SETTING)->exists());

        $o = $this->office();
        $this->consent('ACCOUNT');
        $this->invoice($o['tenant'], 'PENDING', '2026-11-20');
        $run = $sa['client']->post('/superadmin/support/outreach/run')->assertOk()->json('result');
        $this->assertSame(1, $run['sent']);
        $sends = $sa['client']->get('/superadmin/support/outreach/sends')->assertOk()->json('sends');
        $this->assertSame(['invoice_due', 'Fatura vencendo', 'sent', 'Maria Silva', $o['tenant']->name], [$sends[0]['journey'], $sends[0]['journeyLabel'], $sends[0]['status'], $sends[0]['person'], $sends[0]['tenant']]);
        $this->assertStringNotContainsString('9182', (string) $sends[0]['phone'], 'o celular sai mascarado');
        $this->assertSame(1, $sa['client']->get('/superadmin/support/outreach')->json('journeys.2.stats.sent'));
    }

    public function test_modelos_recomendados_por_jornada_e_marketing_com_o_botao_de_parar(): void
    {
        foreach (OutreachJourneys::JOURNEYS as $key => $j) {
            $r = WhatsAppTemplatesService::RECOMMENDED[$j['template']] ?? null;
            $this->assertNotNull($r, "a jornada {$key} tem modelo recomendado");
            $this->assertSame($key, $r['journey']);
            $this->assertSame(OutreachJourneys::category($key), $r['category']);
            $data = ['name' => $j['template'], 'language' => 'pt_BR', 'category' => $r['category'], 'body' => $r['body'], 'footer' => $r['footer'], 'buttons' => WhatsAppTemplatesService::recommendedButtons($r['buttons'])];
            $this->assertSame([], TemplateBuilder::problems($data), "o recomendado {$j['template']} segue as regras da Meta");
            config(['orvya.app_url' => 'https://app.orvya.net']);
            $this->assertSame([], TemplateBuilder::problems(['buttons' => WhatsAppTemplatesService::recommendedButtons($r['buttons'])] + $data), 'com os links https');
            config(['orvya.app_url' => 'http://localhost:5173']);
        }
        $welcome = WhatsAppTemplatesService::RECOMMENDED['orvya_boas_vindas'];
        $this->assertDoesNotMatchRegularExpression('/fatura|cobran|pagamento|compra|plano|assinatura|pre[çc]o/iu', $welcome['body'], 'a primeira mensagem só acolhe: sem fatura, cobrança ou compra');
        config(['orvya.app_url' => 'https://app.orvya.net']);
        $this->assertSame('https://app.orvya.net/app', WhatsAppTemplatesService::recommendedButtons($welcome['buttons'])[0]['url'], 'o botão abre o app no endereço atual');
        config(['orvya.app_url' => 'http://localhost:5173']);
        $problems = TemplateBuilder::problems(['category' => 'MARKETING', 'body' => 'Olá, {{nome}}! Novidades do Orvya para o seu escritório nesta semana.', 'buttons' => [['type' => 'reply', 'text' => 'Quero saber mais']]]);
        $this->assertStringContainsString('parar de receber', $problems['buttons'] ?? '');
        $this->assertSame([], TemplateBuilder::problems(['category' => 'MARKETING', 'body' => 'Olá, {{nome}}! Novidades do Orvya para o seu escritório nesta semana.', 'buttons' => [['type' => 'reply', 'text' => 'Parar promoções']]]));

        $sa = $this->createSuperAdmin();
        $catalog = $sa['client']->get('/superadmin/integrations/whatsapp/templates')->assertOk()->json();
        $this->assertContains('MARKETING', array_column($catalog['categories'], 'value'));
        $this->assertSame(array_keys(WhatsAppTemplatesService::RECOMMENDED), array_column($catalog['recommended'], 'name'));
        $this->assertSame('marketing', collect($catalog['recommended'])->firstWhere('name', 'orvya_plano_anual')['group']);
        $created = $sa['client']->post('/superadmin/integrations/whatsapp/templates/recommended', ['names' => ['orvya_fatura_vencendo', 'orvya_plano_anual']])->assertOk()->json('created');
        $this->assertSame(['orvya_fatura_vencendo', 'orvya_plano_anual'], $created);
        $this->assertSame('MARKETING', WhatsAppTemplate::admin()->where('name', 'orvya_plano_anual')->firstOrFail()->category);
        $sa['client']->post('/superadmin/integrations/whatsapp/templates/recommended', ['names' => ['nao_existe']])->assertStatus(422);

        // Os botões de resposta rápida levam o payload do envio; o link fixo não leva parâmetro.
        $t = $this->approve('orvya_teste_encerrado');
        $components = TemplateSchema::components($t, ['body.1' => 'Maria', 'body.2' => 'Silva'], [0 => 'sup:out:abc1234567:more', 1 => 'sup:out:abc1234567:stop']);
        $quick = array_values(array_filter($components, static fn ($c) => ($c['sub_type'] ?? null) === 'quick_reply'));
        $this->assertSame(['sup:out:abc1234567:more', 'sup:out:abc1234567:stop'], array_map(static fn ($c) => $c['parameters'][0]['payload'], $quick));
    }

    public function test_assistente_recebe_o_aviso_no_historico_e_para_os_avisos_pela_ferramenta(): void
    {
        $this->approve('orvya_fatura_vencendo');
        $this->enable();
        $o = $this->office();
        $this->consent('ACCOUNT');
        $this->consent('MARKETING');
        $this->invoice($o['tenant'], 'PENDING', '2026-11-21');
        $this->sendRound();
        $outreach = SupportOutreach::admin()->where('journey', 'invoice_due')->firstOrFail();
        $c = SupportConversation::admin()->findOrFail($outreach->conversationId);

        $history = app(WhatsAppChannel::class)->history($c);
        $this->assertStringStartsWith('[Aviso automático] Olá, Maria! Tudo bem? Um lembrete rápido do *Orvya*', $history[0]['text']);
        $recent = app(OutreachService::class)->recent($c);
        $this->assertSame(['invoice_due', 'Fatura vencendo'], [$recent['journey'], $recent['label']]);

        $tools = app()->makeWith(SupportTools::class, ['c' => $c]);
        [$out, $error] = $tools->run('parar_avisos', ['escopo' => 'novidades']);
        $this->assertFalse($error);
        $this->assertSame(['ACCOUNT' => true, 'MARKETING' => false], app(OutreachConsent::class)->state(self::E164));
        [$out] = $tools->run('parar_avisos', ['escopo' => 'todos']);
        $this->assertSame('mensagens automáticas desligadas para este número', json_decode($out, true)['estado']);
        $this->assertSame(['ACCOUNT' => false, 'MARKETING' => false], app(OutreachConsent::class)->state(self::E164));
        $this->assertTrue(AuditLog::admin()->where('action', 'support.optout')->where('entityId', $c->id)->exists());
    }
}
