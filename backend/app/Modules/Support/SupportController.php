<?php

namespace App\Modules\Support;

use App\Core\Context\Ctx;
use App\Core\Errors\Errors;
use App\Core\Http\Attributes\HttpCode;
use App\Core\Http\Attributes\RequirePlatform;
use App\Core\Http\Attributes\RequirePlatformAreas;
use App\Core\Http\Controller;
use App\Core\Services\AuditService;
use App\Core\Services\RateLimitService;
use App\Models\SupportConversation;
use App\Models\SupportMessage;
use App\Models\User;
use App\Modules\Reviews\Ai\AnthropicService;
use App\Modules\Reviews\Ai\OpenAiService;
use App\Modules\Support\Assistant\AssistantSettings;
use App\Modules\Support\Assistant\AssistantUsage;
use App\Modules\Support\Reference\ProductReference;
use App\Modules\Support\Site\SiteChatSettings;
use Illuminate\Http\Request;
use Illuminate\Support\Carbon;
use Illuminate\Support\Str;
use Symfony\Component\HttpFoundation\HeaderUtils;
use Symfony\Component\HttpFoundation\Response;

/**
 * Super Admin › Atendimento (suporte do Orvya; não confundir com o módulo Atendimentos dos escritórios): lista de
 * conversas, conversa aberta (atualizadas pela tela por consulta, porque o Super Admin não tem SSE), resposta da equipe
 * (texto, emoji, arquivo e modelo aprovado), agenda e contatos, assumir, devolver e encerrar, e respostas rápidas.
 *
 * Área Clientes. Ler: `platform.read`. Responder, assumir, devolver, salvar contato, enviar modelo e editar respostas
 * rápidas: `platform.support.reply` (Super Admin e Suporte). Ajustes (também os do assistente de IA e os do chat do
 * site) e exclusão a pedido do titular: `platform.write`. O chat do site em si (o lado do visitante) fica em
 * `Site/SiteChatController`, pelas rotas com a chave do site.
 */
#[RequirePlatformAreas('CLIENTS')]
class SupportController extends Controller
{
    public function __construct(
        private SupportConversationsService $conversations,
        private SupportTimelineService $timeline,
        private SupportContactsService $contacts,
        private SupportSettings $settings,
        private SupportRetentionService $retention,
        private SupportChannels $channels,
        private RateLimitService $rate,
        private AssistantSettings $assistant,
        private AssistantUsage $usage,
        private ProductReference $reference,
        private AnthropicService $ai,
        private AuditService $audit,
    ) {}

    private static function me(): User
    {
        return User::admin()->where('id', Ctx::userId())->firstOrFail();
    }

    /**
     * Conversa, contadores e itens. `since` é o que a tela manda na próxima atualização: a hora do servidor com folga
     * de 10 s, para não perder o que outra transação gravou enquanto esta lia (repetir uma mensagem não faz mal).
     *
     * @return array<string, mixed>
     */
    private function thread(SupportConversation $c, ?string $before = null, ?string $after = null, ?string $since = null): array
    {
        return ['conversation' => $this->timeline->detail($c), 'counts' => $this->timeline->counts(self::me())]
            + $this->timeline->items($c, $before, $after, $since)
            + ['since' => Carbon::now()->subSeconds(10)->toIso8601ZuluString('millisecond')];
    }

    #[RequirePlatform('platform.read')]
    public function list()
    {
        $q = $this->query(Schemas::listQuery());

        $whatsapp = $this->channels->has('WHATSAPP') ? $this->channels->get('WHATSAPP') : null;
        $outreach = app(Outreach\OutreachSettings::class);

        return $this->timeline->listing(self::me(), (string) ($q['q'] ?? ''), (int) $q['limit']) + [
            'quickReplies' => $this->settings->quickReplies(),
            'hours' => $this->settings->hours(),
            // Nova conversa e envio dependem do canal: a tela explica quando o WhatsApp não está pronto.
            'channel' => ['ready' => $whatsapp?->ready() ?? false, 'reason' => $whatsapp ? $whatsapp->unavailableReason() : 'Conecte o WhatsApp em Atendimento › WhatsApp.'],
            'assistant' => $this->assistant->status(),
            // Mensagens automáticas: o botão da lista mostra se estão ligadas (uma API anterior não envia a chave).
            'outreach' => ['enabled' => $outreach->enabled(), 'active' => $outreach->active()],
        ];
    }

    #[RequirePlatform('platform.read')]
    public function counts()
    {
        return $this->timeline->counts(self::me());
    }

    /** Conversa aberta: cabeçalho e itens. Abrir com mensagens novas marca a última como lida, depois da resposta. */
    #[RequirePlatform('platform.read')]
    public function show(string $id)
    {
        $q = $this->query(Schemas::threadQuery());
        $c = $this->conversations->find($id);
        if (! isset($q['before']) && $c->unread > 0) {
            SupportConversation::admin()->where('id', $c->id)->update(['unread' => 0]);
            $c->unread = 0;
            // ✓✓ azuis para a pessoa, depois da resposta: a tela não espera a Meta.
            defer(fn () => $this->conversations->markRead($c));
        }

        return $this->thread($c, $q['before'] ?? null, $q['after'] ?? null, $q['since'] ?? null);
    }

    #[RequirePlatform('platform.support.reply')]
    #[HttpCode(200)]
    public function send(string $id)
    {
        $this->rate->hit('support:send:'.Ctx::userId(), 60, 60);
        $input = $this->body(Schemas::message());
        $c = $this->conversations->find($id);
        $last = $this->lastSeq($c);
        $this->conversations->send($c, self::me(), $input['text']);

        return $this->thread($c->refresh(), null, $last);
    }

    /** Arquivo da equipe (multipart com `file` e `caption`), só quando o canal aceita mensagem livre. */
    #[RequirePlatform('platform.support.reply')]
    #[HttpCode(200)]
    public function sendFile(Request $request, string $id)
    {
        $this->rate->hit('support:file:'.Ctx::userId(), 30, 60);
        $file = $this->uploaded('file', SupportMedia::MAX_UPLOAD) ?? throw Errors::field('file', 'Escolha o arquivo.');
        $input = self::validated(Schemas::caption(), self::rawBody($request));
        $c = $this->conversations->find($id);
        $last = $this->lastSeq($c);
        $this->conversations->sendMedia($c, self::me(), $file, $input['caption'] ?? null);

        return $this->thread($c->refresh(), null, $last);
    }

    /** Arquivo de uma mensagem: imagem, vídeo e áudio na página; o resto só baixa. */
    #[RequirePlatform('platform.read')]
    public function file(Request $request, string $id, string $item)
    {
        $c = $this->conversations->find($id);
        [$contents, $mime, $name] = $this->conversations->file($c, $item);
        $inline = ! $request->boolean('download') && SupportMedia::inline($mime);
        // O nome vem de quem enviou: sem barras, aspas, "%" nem caracteres de controle no cabeçalho.
        $name = trim((string) preg_replace('/[\x00-\x1F\x7F\/\\\\"%]+/u', ' ', $name)) ?: 'arquivo';
        $fallback = trim((string) preg_replace('/[^\x20-\x7E]+/', '', Str::ascii($name))) ?: 'arquivo';

        return new Response($contents, 200, [
            'Content-Type' => $inline ? $mime : 'application/octet-stream',
            'Content-Disposition' => HeaderUtils::makeDisposition($inline ? 'inline' : 'attachment', $name, $fallback),
            'Content-Security-Policy' => "default-src 'none'; img-src 'self'; media-src 'self'; sandbox",
            'X-Content-Type-Options' => 'nosniff',
            'Cache-Control' => 'private, max-age=3600',
        ]);
    }

    #[RequirePlatform('platform.read')]
    public function templates(string $id)
    {
        $c = $this->conversations->find($id);

        return ['templates' => $this->conversations->templates($c, self::me())];
    }

    /** Modelo aprovado: começa a conversa com um número ou contato e retoma depois da janela de atendimento. */
    #[RequirePlatform('platform.support.reply')]
    #[HttpCode(200)]
    public function sendTemplate(string $id)
    {
        $this->rate->hit('support:template:'.Ctx::userId(), 30, 60);
        $input = $this->body(Schemas::template());
        $c = $this->conversations->find($id);
        $values = [];
        foreach ($input['values'] as $v) {
            $values[$v['key']] = (string) ($v['value'] ?? '');
        }
        $last = $this->lastSeq($c);
        $this->conversations->sendTemplate($c, self::me(), $input['templateId'], $values);

        return $this->thread($c->refresh(), null, $last);
    }

    #[RequirePlatform('platform.support.reply')]
    #[HttpCode(200)]
    public function take(string $id)
    {
        $c = $this->conversations->find($id);
        $this->conversations->takeOver($c, self::me());

        return $this->thread($c->refresh());
    }

    #[RequirePlatform('platform.support.reply')]
    #[HttpCode(200)]
    public function release(string $id)
    {
        $c = $this->conversations->find($id);
        $this->conversations->handBack($c, self::me());

        return $this->thread($c->refresh());
    }

    /** Encerra o atendimento e, com a janela aberta, pede a nota de 1 a 5. */
    #[RequirePlatform('platform.support.reply')]
    #[HttpCode(200)]
    public function close(string $id)
    {
        $c = $this->conversations->find($id);
        $this->conversations->closeByTeam($c, self::me());

        return $this->thread($c->refresh());
    }

    #[RequirePlatform('platform.support.reply')]
    public function contact(string $id)
    {
        $input = $this->body(Schemas::contact());
        $c = $this->conversations->find($id);
        $this->conversations->saveContact($c, $input['name'] ?? null);

        return $this->thread($c->refresh());
    }

    /** "Digitando…" para a pessoa enquanto a equipe escreve (a tela pede no máximo a cada 20 s). */
    #[RequirePlatform('platform.support.reply')]
    #[HttpCode(204)]
    public function typing(string $id)
    {
        $this->rate->hit('support:typing:'.Ctx::userId(), 10, 60);
        $c = $this->conversations->find($id);
        $this->conversations->markRead($c, true);

        return null;
    }

    /** Agenda da Nova conversa: contatos salvos e conversas, usuários com celular (confirmado ou não) e cadastros em andamento. */
    #[RequirePlatform('platform.read')]
    public function contactsList()
    {
        $q = $this->query(Schemas::contactsQuery());

        return $this->contacts->agenda((string) ($q['q'] ?? ''), (int) $q['limit']);
    }

    /** Abre a conversa com um número ou contato (a primeira mensagem é um modelo); com o nome, salva o contato. */
    #[RequirePlatform('platform.support.reply')]
    #[HttpCode(200)]
    public function start()
    {
        $input = $this->body(Schemas::start());
        $c = $this->conversations->start($input['phone'], $input['name'] ?? null);

        return $this->thread($c);
    }

    /** Exclusão a pedido do titular: o contato, as conversas, as mensagens e os arquivos. */
    #[RequirePlatform('platform.write')]
    #[HttpCode(200)]
    public function deleteContact(Request $request, string $id)
    {
        $this->rate->hit('sa:sensitive:'.Ctx::userId(), 10, 600);
        $input = self::validated(Schemas::deleteContact(), $request->query->all());

        return $this->retention->deleteContact($id, $input['reason'] ?? null);
    }

    #[RequirePlatform('platform.read')]
    public function quickReplies()
    {
        return ['replies' => $this->settings->quickReplies()];
    }

    /** Respostas rápidas da equipe (atalho "/" na caixa de mensagem): a lista inteira é salva de uma vez. */
    #[RequirePlatform('platform.support.reply')]
    public function saveQuickReplies()
    {
        $input = $this->body(Schemas::quickReplies());

        return ['replies' => $this->settings->saveQuickReplies($input['replies'], Ctx::userId())];
    }

    /**
     * Ajustes: horário da equipe em texto, retenção e chat do site (ligado, agenda, IA no site, se está no horário agora
     * e se o assistente de IA está ativo, que a IA no site também exige).
     */
    #[RequirePlatform('platform.read')]
    public function settingsView()
    {
        $site = app(SiteChatSettings::class);

        return [
            'hours' => $this->settings->hours(), 'defaultHours' => SupportSettings::DEFAULT_HOURS, 'retentionDays' => $this->settings->retentionDays(), 'supportEmail' => SupportSettings::SUPPORT_EMAIL,
            'siteChat' => $site->get() + ['online' => $site->online(), 'assistantActive' => $this->assistant->active()],
        ];
    }

    /** Salva o que veio: o horário em texto (vazio volta ao padrão) e o chat do site (com auditoria). */
    #[RequirePlatform('platform.write')]
    public function saveSettings()
    {
        $input = $this->body(Schemas::settings());
        // O chat do site primeiro: o horário que não fecha recusa tudo, sem salvar só metade.
        if (isset($input['siteChat'])) {
            $saved = app(SiteChatSettings::class)->save($input['siteChat'], Ctx::userId());
            if ($saved['before'] !== $saved['after']) {
                $this->audit->log(['action' => 'support.siteChat.update', 'entity' => 'GlobalSetting', 'entityId' => SiteChatSettings::KEY, 'tenantId' => null, 'before' => $saved['before'], 'after' => $saved['after']]);
            }
        }
        if (array_key_exists('hours', $input)) {
            $this->settings->saveHours($input['hours'], Ctx::userId());
        }

        return $this->settingsView();
    }

    /** Painel do assistente de IA: ajustes, situação, números e custos dos últimos 30 dias e a referência do produto. */
    #[RequirePlatform('platform.read')]
    public function assistantView()
    {
        return $this->assistantPayload();
    }

    /** Liga ou desliga o assistente e muda modelo, esforço, teto diário e as orientações da equipe (com auditoria). */
    #[RequirePlatform('platform.write')]
    public function saveAssistant()
    {
        $input = $this->body(Schemas::assistant());
        $saved = $this->assistant->save($input, Ctx::userId());
        $view = static fn (array $s) => ['instructions' => mb_strimwidth((string) $s['instructions'], 0, 300, '…')] + $s;
        $this->audit->log(['action' => 'support.assistant.update', 'entity' => 'GlobalSetting', 'entityId' => AssistantSettings::SETTING, 'tenantId' => null, 'before' => $view($saved['before']), 'after' => $view($saved['after'])]);

        return $this->assistantPayload();
    }

    /** @return array<string, mixed> */
    private function assistantPayload(): array
    {
        $efforts = AssistantSettings::EFFORTS;
        $list = static fn (string $provider) => array_map(static fn (string $id, array $m) => ['id' => $id, 'label' => $m['label'], 'efforts' => $m['efforts']], array_keys(AssistantSettings::models($provider)), AssistantSettings::models($provider));

        return [
            'settings' => $this->assistant->get(),
            'status' => $this->assistant->status(),
            'stats' => $this->usage->stats(),
            'reference' => $this->reference->status(),
            'integrationModel' => $this->ai->model(),
            'models' => $list('anthropic'),
            // Cada provedor com os modelos dele e o padrão (sempre pela chave de API).
            'providers' => [
                ['id' => 'anthropic', 'label' => 'Anthropic', 'integration' => 'anthropic', 'defaultModel' => $this->ai->model(), 'models' => $list('anthropic')],
                ['id' => 'openai', 'label' => 'OpenAI', 'integration' => 'openai', 'defaultModel' => OpenAiService::DEFAULT_MODEL, 'models' => $list('openai')],
            ],
            'efforts' => array_map(static fn (string $id) => ['id' => $id, 'label' => $efforts[$id]], array_keys($efforts)),
            'defaults' => ['effort' => AssistantSettings::DEFAULT_EFFORT, 'dailyBudgetUsd' => AssistantSettings::DEFAULT_BUDGET_USD],
            'maxInstructions' => AssistantSettings::MAX_INSTRUCTIONS,
            'pricesCheckedAt' => AssistantUsage::PRICES_CHECKED_AT,
            'openaiPricesCheckedAt' => AssistantUsage::OPENAI_PRICES_CHECKED_AT,
        ];
    }

    private function lastSeq(SupportConversation $c): ?string
    {
        $seq = SupportMessage::admin()->where('conversationId', $c->id)->max('seq');

        return $seq !== null ? (string) $seq : null;
    }
}
