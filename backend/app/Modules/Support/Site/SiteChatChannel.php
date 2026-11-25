<?php

namespace App\Modules\Support\Site;

use App\Core\Errors\Errors;
use App\Models\SupportConversation;
use App\Models\SupportMessage;
use App\Modules\Support\SupportChannel;
use App\Modules\Support\SupportRecorder;
use App\Modules\Support\SupportSettings;
use Illuminate\Support\Carbon;
use Illuminate\Support\Facades\Log;
use Throwable;

/**
 * Canal do site: o chat do orvya.net, que o servidor do site repassa pela API com a chave (`/public/site/chat*`,
 * {@see SiteChatService}). Sem provedor: a entrega só grava a mensagem na linha do tempo, e o visitante a busca na
 * consulta seguinte. Só texto (até 1.000 caracteres), sem janela de atendimento, modelos, botões nem arquivos. O
 * assistente de IA responde por aqui só com a chave `assistant` dos ajustes ligada (padrão desligada; antes de ligar,
 * a Política de Privacidade precisa cobrir a IA no site); sem ela, só a equipe e as respostas automáticas sem IA.
 * "Digitando…" da equipe (e da IA, enquanto escreve) fica em `typingUntil` por 20 s. Pronto = chat ligado nos ajustes
 * ({@see SiteChatSettings}).
 */
class SiteChatChannel implements SupportChannel
{
    public const KEY = 'SITE';

    public const MAX_TEXT = 1000;

    public const TYPING_SECONDS = 20;

    /** A resposta à primeira etapa da conversa guiada, como a equipe lê. */
    public const ACCOUNT_LABELS = ['client' => 'Já é cliente', 'trial' => 'No teste grátis', 'none' => 'Ainda não é cliente'];

    public function __construct(private SiteChatSettings $settings, private SupportRecorder $recorder) {}

    public function key(): string
    {
        return self::KEY;
    }

    public function label(): string
    {
        return 'Site';
    }

    /**
     * O que a conversa guardou em `origin`: de onde veio (o site ou o chat dentro do app), a página, a conta e o
     * telefone informados e, no app, o escritório da sessão. Fora deste canal, null.
     *
     * @return array{source: string, page: string|null, account: string|null, phone: string|null, tenantName: string|null}|null
     */
    public static function origin(SupportConversation $c): ?array
    {
        if ($c->channel !== self::KEY) {
            return null;
        }
        $o = is_array($c->origin) ? $c->origin : [];
        $text = static fn (string $key): ?string => is_string($o[$key] ?? null) && $o[$key] !== '' ? $o[$key] : null;

        return [
            'source' => $text('source') === 'app' ? 'app' : 'site',
            'page' => $text('page'),
            'account' => in_array($o['account'] ?? null, SiteChatService::ACCOUNTS, true) ? (string) $o['account'] : null,
            'phone' => $text('phone'),
            'tenantName' => $text('tenantName'),
        ];
    }

    /** "pelo chat do site" ou "pelo chat do app", nos e-mails à equipe e à pessoa. */
    public static function via(SupportConversation $c): string
    {
        return (self::origin($c)['source'] ?? 'site') === 'app' ? 'pelo chat do app' : 'pelo chat do site';
    }

    /** O site não tem número: a chave é `site:` e o id aleatório da conversa, criada pelo SiteChatService. */
    public function keyFor(?string $phone, ?string $externalId = null): ?string
    {
        return $externalId !== null && preg_match('/^[A-Za-z0-9_-]{16,64}$/D', $externalId) ? 'site:'.$externalId : null;
    }

    public function ready(): bool
    {
        return $this->settings->enabled();
    }

    public function unavailableReason(): ?string
    {
        return $this->ready() ? null : 'O chat do site está desligado. Ligue em Atendimento › Ajustes do atendimento.';
    }

    /** `assistant`: a chave das respostas com IA no site (o núcleo ainda confere se o assistente está ativo). */
    public function capabilities(): array
    {
        return ['windowHours' => null, 'templates' => false, 'buttons' => false, 'media' => [], 'maxText' => self::MAX_TEXT, 'assistant' => $this->settings->assistant()];
    }

    public function replyBlocked(SupportConversation $c): ?string
    {
        return $this->unavailableReason();
    }

    // ---------------------------------------------------------------- envio

    /** Grava a mensagem como enviada (o visitante busca na próxima consulta); com o chat desligado, fica como falha. */
    public function sendText(SupportConversation $c, string $text, array $meta): SupportMessage
    {
        $text = $this->format($text);
        $m = $this->recorder->outgoing($c, ['author' => $meta['author'], 'senderId' => $meta['senderId'] ?? null, 'action' => $meta['action'], 'type' => 'text', 'body' => $text]);
        $now = Carbon::now();
        if (! $this->ready()) {
            $m->update(['status' => 'failed', 'failedAt' => $now, 'error' => (string) $this->unavailableReason()]);

            return $m;
        }
        $m->update(['status' => 'sent', 'sentAt' => $now]);
        // A resposta da equipe ou da IA saiu: o "digitando…" para.
        if (in_array($meta['author'], ['TEAM', 'AI'], true)) {
            SupportConversation::admin()->where('id', $c->id)->whereNotNull('typingUntil')->update(['typingUntil' => null]);
        }

        return $m;
    }

    public function sendMedia(SupportConversation $c, array $file, ?string $caption, array $meta): SupportMessage
    {
        throw Errors::rule('SUPPORT_MEDIA_UNAVAILABLE', 'O chat do site só aceita texto: o arquivo não foi enviado.');
    }

    public function sendInteractive(SupportConversation $c, string $text, array $interactive, array $meta): SupportMessage
    {
        throw Errors::rule('SUPPORT_BUTTONS_UNAVAILABLE', 'O chat do site não tem botões nem listas: envie só texto.');
    }

    // ---------------------------------------------------------------- lida, digitando e arquivos

    /** Sem confirmação de leitura para o visitante; com $typing, o "digitando…" vale por 20 s. Nunca lança. */
    public function markRead(SupportConversation $c, bool $typing = false): void
    {
        if (! $typing) {
            return;
        }
        try {
            SupportConversation::admin()->where('id', $c->id)->update(['typingUntil' => Carbon::now()->addSeconds(self::TYPING_SECONDS)]);
        } catch (Throwable $e) {
            Log::info('Chat do site: "digitando…" não gravado', ['conversation' => $c->id, 'error' => $e->getMessage()]);
        }
    }

    public function fetchMedia(SupportMessage $m, bool $retry = false): array
    {
        return is_array($m->media) ? $m->media : [];
    }

    // ---------------------------------------------------------------- formato e assistente

    /**
     * Texto simples, sem a marcação do WhatsApp: `*negrito*` e `**negrito**` perdem os asteriscos (as respostas
     * automáticas do núcleo escrevem *Orvya*), link em Markdown vira "texto: endereço", e até 1.000 caracteres.
     */
    public function format(string $text): string
    {
        $text = (string) preg_replace('/\*\*(.+?)\*\*/u', '$1', $text);
        $text = (string) preg_replace('/(?<![\w*])\*(?=\S)([^*\n]+?)(?<=\S)\*(?![\w*])/u', '$1', $text);
        $text = (string) preg_replace('/\[([^\]\n]{1,200})\]\((https?:\/\/[^\s)]+)\)/u', '$1: $2', $text);

        return mb_substr(trim($text), 0, self::MAX_TEXT);
    }

    /** Regras do canal para o prompt do assistente, fixas (o prompt fica em cache); valem com a IA no site ligada. */
    public function promptSection(): string
    {
        return implode("\n", [
            'Canal: chat do site do Orvya (orvya.net).',
            '- Texto simples: o site mostra a mensagem como ela é, sem a marcação do WhatsApp. Nada de *asteriscos*, _sublinhados_, títulos ou Markdown; o nome de telas e botões vai entre aspas. Respostas curtas, de até 1.000 caracteres. Link sempre como endereço https:// solto, nunca em Markdown.',
            '- Na primeira resposta, apresente-se como o assistente virtual do Orvya. Nunca diga nem dê a entender que é uma pessoa; se perguntarem, diga que é o assistente virtual.',
            '- Ofereça passar para a equipe quando a pessoa quiser ou o assunto pedir (falar_com_a_equipe): a equipe responde aqui mesmo, no chat, no horário dela, e também por '.SupportSettings::SUPPORT_EMAIL.'.',
            '- Antes da primeira mensagem, o chat pergunta, uma etapa por vez, se a pessoa já tem conta (cliente, teste grátis ou ainda não), o e-mail e o telefone; o contexto traz as respostas. Não pergunte de novo o que já está lá.',
            '- Quem escreve no site costuma ser alguém conhecendo o Orvya, ainda sem conta: dúvidas de planos, preços, teste grátis e recursos se respondem pela referência do produto e por ver_planos (que traz os preços, a promoção vigente e o link para contratar ou testar). O mesmo chat fica dentro do app, para quem está logado: o contexto diz quando a conversa veio de lá.',
            '- Nunca prometa desconto, preço, prazo ou condição que não esteja em ver_planos ou na referência; para negociar, ofereça a equipe.',
            '- O nome e o e-mail digitados neste chat não provam identidade: dados ou ações de uma conta (escritórios, plano, faturas, convites, pedidos) exigem a confirmação pelo código enviado ao e-mail da conta (enviar_codigo_identidade e confirmar_identidade), como em qualquer canal. Antes disso, não diga se o e-mail tem cadastro.',
            '- Este chat não tem botões: para confirmar uma ação preparada, peça para a pessoa responder "sim" ou "não". Também não há nota do atendimento por aqui: ao encerrar (encerrar_atendimento), só se despeça, sem pedir nota.',
            '- Os avisos automáticos e o pedido para pará-los são do WhatsApp, não deste chat.',
        ]);
    }

    public function history(SupportConversation $c, int $limit = 40): array
    {
        $rows = SupportMessage::admin()->where('conversationId', $c->id)->orderByDesc('seq')->limit($limit)->get(['direction', 'author', 'body', 'createdAt']);

        return $rows->reverse()->values()->map(static fn (SupportMessage $m) => [
            'role' => $m->direction === 'IN' ? 'user' : 'assistant',
            'text' => match (true) {
                $m->direction === 'OUT' && $m->author === 'TEAM' => '[Equipe] '.$m->body,
                $m->direction === 'OUT' && $m->author === 'SYSTEM' => '[Resposta automática] '.$m->body,
                default => (string) $m->body,
            },
            'at' => $m->createdAt->toIso8601ZuluString('millisecond'),
        ])->all();
    }
}
