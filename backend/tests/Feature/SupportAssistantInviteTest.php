<?php

namespace Tests\Feature;

use App\Core\Context\Ctx;
use App\Core\Context\RequestCtx;
use App\Core\Jobs\JobsService;
use App\Models\AuditLog;
use App\Models\Membership;
use App\Models\OutboundMessage;
use App\Models\SupportAction;
use App\Models\SupportConversation;
use App\Models\SupportMessage;
use App\Models\User;
use App\Modules\Reviews\Ai\AnthropicService;
use App\Modules\Support\Assistant\AssistantSettings;
use App\Modules\Support\Assistant\SupportAssistant;
use App\Modules\Support\SupportIntents;
use App\Modules\WhatsApp\WhatsAppSettings;
use Illuminate\Support\Carbon;
use Illuminate\Support\Facades\DB as Database;
use Tests\Feature\Support\OfflineAnthropic;
use Tests\Feature\Support\ScriptedAssistant;
use Tests\TestCase;

/**
 * Ação "reenviar convite" do assistente, de ponta a ponta: o clique em Confirmar executa pelo service da tela de
 * Equipe (MembersService, na conexão do escritório, com RLS), como a pessoa confirmada, uma vez, com a origem
 * "assistente" na auditoria. A conexão do escritório só vê dados gravados: o escritório e o convite são gravados antes
 * (dados únicos, como no resto da suíte); a configuração global e o atendimento ficam numa transação do papel
 * administrativo, desfeita no fim (também se o processo cair: a conexão fechada desfaz a transação).
 */
class SupportAssistantInviteTest extends TestCase
{
    private const FROM = '554587651234';

    private WhatsAppMetaFake $meta;

    protected function setUp(): void
    {
        parent::setUp();
        foreach (WhatsAppSettings::FIELDS as [$key]) {
            config(["orvya.whatsapp.$key" => null]);
        }
        ScriptedAssistant::reset();
        $this->app->instance(AnthropicService::class, new OfflineAnthropic);
        $this->app->bind(SupportAssistant::class, ScriptedAssistant::class);
    }

    protected function tearDown(): void
    {
        if (Database::connection('admin')->transactionLevel() > 0) {
            Database::connection('admin')->rollBack();
        }
        ScriptedAssistant::reset();
        parent::tearDown();
    }

    /** Daqui em diante, a configuração e o atendimento ficam na transação desfeita no fim. */
    private function startSupport(): void
    {
        Database::connection('admin')->beginTransaction();
        $this->meta = (new WhatsAppMetaFake)->install();
        WhatsAppMetaFake::configure();
        app(AssistantSettings::class)->save(['enabled' => true], null);
    }

    private function inbound(array $message): SupportMessage
    {
        $id = 'wamid.IN-'.self::uid();
        $value = ['metadata' => ['phone_number_id' => WhatsAppMetaFake::PHONE_ID], 'contacts' => [['wa_id' => self::FROM, 'profile' => ['name' => 'Bruna T.']]], 'messages' => [$message + ['id' => $id, 'from' => self::FROM, 'timestamp' => '1800000000']]];
        $raw = (string) json_encode(['object' => 'whatsapp_business_account', 'entry' => [['id' => WhatsAppMetaFake::WABA, 'changes' => [['field' => 'messages', 'value' => $value]]]]], JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES);
        $this->call('POST', '/api/v1/webhooks/whatsapp', [], [], [], ['CONTENT_TYPE' => 'application/json', 'HTTP_ACCEPT' => 'application/json', 'HTTP_X_HUB_SIGNATURE_256' => 'sha256='.hash_hmac('sha256', $raw, WhatsAppMetaFake::APP_SECRET)], $raw)->assertOk();
        $m = SupportMessage::admin()->where('wamid', $id)->firstOrFail();
        $this->job('support.answer', ['messageId' => $m->id]);

        return $m->refresh();
    }

    private function job(string $name, array $data): mixed
    {
        return Ctx::run(new RequestCtx('job'), static fn () => app(JobsService::class)->runNow($name, $data));
    }

    public function test_reenvia_o_convite_como_a_pessoa_uma_vez_com_a_origem_assistente(): void
    {
        $owner = $this->createTenantWithOwner(['name' => 'Torres Advocacia']);
        $invitee = User::admin()->create(['email' => 'bia-'.self::uid().'@teste.local', 'name' => 'Beatriz Lima', 'passwordHash' => password_hash(self::PASSWORD, PASSWORD_BCRYPT, ['cost' => 4])]);
        $invite = Membership::admin()->create(['tenantId' => $owner['tenant']->id, 'userId' => $invitee->id, 'profile' => 'COLLABORATOR', 'status' => 'INVITED', 'inviteTokenHash' => str_repeat('b', 64), 'inviteExpiresAt' => Carbon::now()->subDay()]);
        $this->startSupport();

        $m = $this->inbound(['type' => 'text', 'text' => ['body' => 'reenvia o convite da Beatriz que venceu']]);
        $c = SupportConversation::admin()->findOrFail($m->conversationId);
        $c->update(['verifiedUserId' => $owner['user']->id, 'verifiedAt' => Carbon::now()]);
        ScriptedAssistant::$script = [
            ScriptedAssistant::tool('ver_conta'),
            ScriptedAssistant::tool('preparar_acao', ['tipo' => 'reenviar_convite', 'alvo' => 'c1']),
            ScriptedAssistant::text('Posso reenviar o convite da Beatriz?'),
        ];
        $this->assertSame('ANSWERED', $this->job(SupportAssistant::JOB, ['messageId' => $m->id]));
        $invites = json_decode((string) ScriptedAssistant::$params[1]['messages'][array_key_last(ScriptedAssistant::$params[1]['messages'])]['content'][0]['content'], true)['convites_pendentes'];
        $this->assertSame([['id' => 'c1', 'nome' => 'Beatriz', 'situacao' => 'vencido em '.Carbon::now('America/Sao_Paulo')->subDay()->format('d/m/Y')]], $invites, 'só o primeiro nome, sem o e-mail de terceiros');
        $action = SupportAction::admin()->where('conversationId', $c->id)->firstOrFail();
        $this->assertSame(['resend_invite', $invite->id, 'Reenviar o convite de Beatriz para Torres Advocacia'], [$action->type, $action->target, $action->summary]);

        $click = fn () => $this->inbound(['type' => 'interactive', 'interactive' => ['type' => 'button_reply', 'button_reply' => ['id' => SupportIntents::ACTION_PREFIX.$action->id.':ok', 'title' => 'Confirmar']]]);
        $click();
        $this->assertSame('EXECUTED', $action->refresh()->status);
        $invite->refresh();
        $this->assertTrue($invite->inviteExpiresAt->gt(Carbon::now()->addDays(6)), 'novo link de 7 dias');
        $this->assertNotSame(str_repeat('b', 64), $invite->inviteTokenHash, 'o link anterior deixa de valer');
        $this->assertSame(1, OutboundMessage::admin()->where('template', 'membership.invite')->where('to', $invitee->email)->count());
        $audit = AuditLog::admin()->where('action', 'membership.invite.resend')->where('entityId', $invite->id)->firstOrFail();
        $this->assertSame([$owner['user']->id, $owner['tenant']->id], [$audit->actorId, $audit->tenantId]);
        $this->assertStringContainsString('Assistente do Atendimento (WHATSAPP, conversa '.$c->id.')', (string) $audit->userAgent);
        $this->assertSame('assistente', AuditLog::admin()->where('action', 'support.assistant.resend_invite')->where('entityId', $action->id)->firstOrFail()->after['origem']);
        $this->assertTrue(AuditLog::admin()->where('entityId', $c->id)->where('action', 'support.actionExecuted')->exists());

        // Clique duplo: o convite não sai de novo.
        $click();
        $this->assertSame(1, OutboundMessage::admin()->where('template', 'membership.invite')->where('to', $invitee->email)->count());
    }
}
