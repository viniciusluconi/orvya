<?php

namespace App\Modules\Support;

use App\Models\SupportConversation;
use App\Models\SupportMessage;

/**
 * O que cada canal do atendimento fornece ao núcleo (WhatsApp e o chat do site; o app depois): a entrega das
 * mensagens, o formato do texto, o que ele sabe fazer (janela de atendimento, modelos aprovados, botões, arquivos e se
 * o assistente de IA pode responder), a seção do prompt com as regras do canal e o histórico para o modelo (fase 2). O
 * núcleo cuida do resto: conversas, contatos, linha do tempo, quem atende, ciclo do atendimento e avisos à equipe.
 *
 * As entregas nunca assumem a conversa nem conferem quem envia: isso é do núcleo (SupportConversationsService::claim).
 * Toda entrega grava a mensagem na linha do tempo, inclusive quando a Meta (ou outro provedor) recusa: o registro
 * fica com a situação "failed" e o erro em português.
 */
interface SupportChannel
{
    /** WHATSAPP, SITE ou APP (SupportConversation.channel). */
    public function key(): string;

    public function label(): string;

    /** Chave da conversa para um número (E.164) ou outro identificador do canal; null quando não dá para conversar. */
    public function keyFor(?string $phone, ?string $externalId = null): ?string;

    /** Pronto para enviar (integração ligada e configurada). */
    public function ready(): bool;

    /** Motivo de não estar pronto, para a tela (null: pronto). */
    public function unavailableReason(): ?string;

    /**
     * `assistant`: o assistente de IA pode responder neste canal (no site, só com a chave dos ajustes ligada; sem ela,
     * lá só a equipe e as respostas automáticas sem IA).
     *
     * @return array{windowHours: int|null, templates: bool, buttons: bool, media: array<string, array{label: string, maxMb: int, accept: string}>, maxText: int, assistant: bool}
     */
    public function capabilities(): array;

    /** Por que a conversa não aceita mensagem livre agora (janela fechada, canal desligado…); null: aceita. */
    public function replyBlocked(SupportConversation $c): ?string;

    /**
     * Texto livre. $meta: author (TEAM, AI ou SYSTEM), senderId, action (chat_reply, handoff_reply…).
     *
     * @param  array{author: string, senderId?: string|null, action: string}  $meta
     */
    public function sendText(SupportConversation $c, string $text, array $meta): SupportMessage;

    /**
     * Arquivo já conferido pelo núcleo (tipo e formato pelo conteúdo, tamanho), com a legenda.
     *
     * @param  array{type: string, mime: string, name: string, size: int, contents: string}  $file
     * @param  array{author: string, senderId?: string|null, action: string}  $meta
     */
    public function sendMedia(SupportConversation $c, array $file, ?string $caption, array $meta): SupportMessage;

    /**
     * Botões de resposta (até 3) ou lista (até 10 linhas). Os ids são do núcleo e voltam no clique.
     *
     * @param  array{type: 'button'|'list', buttons?: list<array{id: string, title: string}>, button?: string, sections?: list<array{title?: string, rows: list<array{id: string, title: string, description?: string}>}>}  $interactive
     * @param  array{author: string, senderId?: string|null, action: string}  $meta
     */
    public function sendInteractive(SupportConversation $c, string $text, array $interactive, array $meta): SupportMessage;

    /** Marca como lida a última mensagem recebida e, com $typing, mostra "digitando…". Nunca lança. */
    public function markRead(SupportConversation $c, bool $typing = false): void;

    /**
     * Garante a cópia do arquivo recebido (baixa do provedor quando falta). Devolve o `media` atualizado. $retry
     * relança erro passageiro para a fila tentar de novo.
     *
     * @return array<string, mixed>
     */
    public function fetchMedia(SupportMessage $m, bool $retry = false): array;

    /** Texto no formato do canal: limites de tamanho e marcação (no WhatsApp, *negrito* e nada de link em Markdown). */
    public function format(string $text): string;

    /** Regras do canal para o prompt do assistente (fase 2). */
    public function promptSection(): string;

    /**
     * Histórico para o modelo (fase 2): os últimos itens da conversa como a pessoa os viu.
     *
     * @return list<array{role: string, text: string, at: string}>
     */
    public function history(SupportConversation $c, int $limit = 40): array;
}
