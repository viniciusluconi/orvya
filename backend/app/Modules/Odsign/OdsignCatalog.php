<?php

namespace App\Modules\Odsign;

/**
 * Vocabulário da API v1 do ODSign (https://docs.odsign.com.br/integracoes), com os rótulos usados no app deles.
 * Valores novos que o ODSign venha a criar continuam aceitos na leitura: o Orvya mostra o rótulo que vier na resposta.
 */
final class OdsignCatalog
{
    /** Estados do envelope (`status`). */
    public const STATUSES = ['created', 'sent', 'delivered', 'correct', 'completed', 'declined', 'voided', 'expired'];

    public const STATUS_LABEL = [
        'created' => 'Rascunho', 'sent' => 'Em curso', 'delivered' => 'Em curso', 'correct' => 'A corrigir',
        'completed' => 'Concluído', 'declined' => 'Recusado', 'voided' => 'Anulado', 'expired' => 'Expirado',
    ];

    /** Em curso: enviados e ainda não concluídos, inclusive em correção (pasta "Em curso" do app). */
    public const IN_PROGRESS = ['sent', 'delivered', 'correct'];

    /** Encerrados sem conclusão. */
    public const CLOSED = ['declined', 'voided', 'expired'];

    /**
     * Pode sair da lista (o Eliminar do app do ODSign): rascunho, concluído, recusado, anulado e expirado. Em curso ou a
     * corrigir, só depois de anular, como no app.
     */
    public static function deletable(?string $status): bool
    {
        return ! in_array($status, self::IN_PROGRESS, true);
    }

    public const RECIPIENT_TYPES = ['signer', 'in_person_signer', 'viewer', 'cc'];

    public const RECIPIENT_TYPE_LABEL = [
        'signer' => 'Assinatura obrigatória', 'in_person_signer' => 'Assinatura presencial',
        'viewer' => 'Apenas visualização', 'cc' => 'Apenas cópia',
    ];

    /** Tipos que assinam e, por isso, têm forma de autenticação. */
    public const SIGNER_TYPES = ['signer', 'in_person_signer'];

    public const RECIPIENT_STATUS_LABEL = [
        'created' => 'Aguardando a vez', 'sent' => 'Enviado', 'delivered' => 'Visualizado', 'signed' => 'Assinado',
        'completed' => 'Cópia entregue', 'declined' => 'Recusou',
    ];

    public const CHANNELS = ['email', 'whatsapp', 'sms'];

    public const CHANNEL_LABEL = ['email' => 'E-mail', 'whatsapp' => 'WhatsApp', 'sms' => 'SMS'];

    /** Formas de autenticação de quem assina (`auth_method`), na ordem do app. */
    public const AUTH_METHODS = ['link', 'signature', 'email', 'sms', 'whatsapp', 'document', 'selfie'];

    public const AUTH_METHOD_LABEL = [
        'link' => 'Link pessoal', 'signature' => 'Assinatura manuscrita', 'email' => 'Token por e-mail',
        'sms' => 'Token por SMS', 'whatsapp' => 'Token pelo WhatsApp', 'document' => 'Documento pessoal',
        'selfie' => 'Selfie com documento',
    ];

    /** Tokens enviados ao celular: exigem o `phone`. */
    public const PHONE_AUTH_METHODS = ['sms', 'whatsapp'];

    /** Campos posicionáveis pela API (o menu suspenso não entra: exige opções que a API não recebe). */
    public const FIELD_TYPES = ['signature', 'initials', 'date_signed', 'name', 'email', 'company', 'title', 'text', 'number', 'checkbox', 'note'];

    /** Arquivos do envelope concluído (`GET /envelopes/{id}/documents/{kind}`). */
    public const DOCUMENT_KINDS = ['signed', 'original', 'package', 'final', 'certificate', 'timestamp'];

    public const DOCUMENT_KIND_LABEL = [
        'signed' => 'Documento assinado', 'original' => 'Documento original', 'package' => 'Trilha completa (.zip)',
        'final' => 'Contrato final', 'certificate' => 'Comprovante de conclusão', 'timestamp' => 'Carimbo do tempo (.tsr)',
    ];

    /** Eventos de saída do ODSign tratados pelo Orvya; o `test.ping` do botão Testar só confirma a conexão. */
    public const WEBHOOK_EVENTS = [
        'envelope.sent', 'envelope.delivered', 'envelope.completed', 'envelope.declined', 'envelope.voided',
        'recipient.sent', 'recipient.delivered', 'recipient.signed', 'recipient.declined',
    ];

    /** Arquivos aceitos na criação do envelope: PDF, JPG, PNG, DOC e DOCX, até 25 MB cada, de 1 a 10. */
    public const FILE_EXTENSIONS = ['pdf', 'jpg', 'jpeg', 'png', 'doc', 'docx'];

    public const FILE_MAX_BYTES = 25 * 1024 * 1024;

    public const FILES_MAX = 10;

    public const RECIPIENTS_MAX = 50;

    public static function statusLabel(?string $status, ?string $fallback = null): string
    {
        return $fallback !== null && $fallback !== '' ? $fallback : (self::STATUS_LABEL[$status ?? ''] ?? (string) $status);
    }
}
