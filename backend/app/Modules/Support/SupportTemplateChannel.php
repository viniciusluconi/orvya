<?php

namespace App\Modules\Support;

use App\Models\SupportConversation;
use App\Models\SupportMessage;
use App\Models\User;

/**
 * Canal com modelos de mensagem aprovados (WhatsApp): começam a conversa com um número e retomam depois da janela de
 * atendimento. A gaveta da tela lista os modelos com os campos já preenchidos com o que se sabe da pessoa; as
 * mensagens automáticas (Outreach) enviam pelo nome do modelo.
 */
interface SupportTemplateChannel extends SupportChannel
{
    /**
     * Modelos que a equipe pode enviar nesta conversa, com os campos e a prévia, o motivo de não poder sair (`blocked`)
     * e o cuidado antes de enviar (`notice`).
     *
     * @return list<array<string, mixed>>
     */
    public function templatesFor(SupportConversation $c, User $by): array;

    /**
     * Confere o modelo e os valores antes de a equipe assumir a conversa (modelo aprovado, campos preenchidos). Lança
     * AppError (422) com o motivo para a tela.
     *
     * @param  array<string, string>  $values
     */
    public function checkTemplate(SupportConversation $c, string $templateId, array $values): void;

    /**
     * Envia um modelo aprovado com um valor por parâmetro. Lança AppError (422) com o motivo para a tela.
     *
     * @param  array<string, string>  $values
     * @param  array{author: string, senderId?: string|null, action: string}  $meta
     */
    public function sendTemplate(SupportConversation $c, string $templateId, array $values, array $meta): SupportMessage;

    /**
     * Modelo em português pelo nome, para as mensagens automáticas e a tela delas: situação, categoria, botões (com o
     * índice) e a prévia com os exemplos. Null: não existe (ou foi excluído).
     *
     * @return array{id: string, name: string, status: string, statusLabel: string, category: string, categoryLabel: string, buttons: list<array{index: int, type: string, text: string}>, preview: array<string, mixed>}|null
     */
    public function namedTemplate(string $name): ?array;

    /**
     * Cabeçalho com arquivo, rodapé e botões de um modelo pelo nome e idioma, para mostrar na conversa as mensagens
     * de modelo gravadas antes de o envio guardar esses dados (link com variável fica sem endereço). Null: não existe.
     *
     * @return array<string, mixed>|null
     */
    public function sentTemplate(string $name, ?string $language): ?array;

    /**
     * Mensagem automática: modelo aprovado (Utilidade ou Marketing) pelo nome, com os valores por variável (nome,
     * escritorio, valor, vencimento, data) e o payload de cada botão de resposta rápida (índice => payload). Lança
     * AppError (422) quando o modelo não está aprovado ou falta um valor.
     *
     * @param  array<string, string>  $variables
     * @param  array<int, string>  $payloads
     * @param  array{author: string, senderId?: string|null, action: string}  $meta
     */
    public function sendNamed(SupportConversation $c, string $name, array $variables, array $payloads, array $meta): SupportMessage;
}
