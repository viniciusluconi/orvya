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

    /** Situação do signatário que abriu o envelope ("Visualizado"): vira o aviso "visualizou o envelope" a quem enviou. */
    public const RECIPIENT_VIEWED = 'delivered';

    /** Situações anteriores à visualização: a passagem delas para {@see self::RECIPIENT_VIEWED} é uma visualização nova. */
    public const RECIPIENT_NOT_VIEWED = ['created', 'sent'];

    public const CHANNELS = ['email', 'whatsapp', 'sms'];

    public const CHANNEL_LABEL = ['email' => 'E-mail', 'whatsapp' => 'WhatsApp', 'sms' => 'SMS'];

    /** Formas de autenticação de quem assina (`auth_methods[]`), na ordem do app. */
    public const AUTH_METHODS = ['link', 'signature', 'email', 'sms', 'whatsapp', 'document', 'selfie'];

    public const AUTH_METHOD_LABEL = [
        'link' => 'Link pessoal', 'signature' => 'Assinatura na tela', 'email' => 'Código por e-mail',
        'sms' => 'Código por SMS', 'whatsapp' => 'Código pelo WhatsApp', 'document' => 'Documento pessoal',
        'selfie' => 'Selfie com documento',
    ];

    /**
     * Ordem das etapas quando a pessoa tem várias formas (a mesma do ODSign, `Recipient::AUTH_ORDER`): desenhar,
     * fotografar o documento, a selfie e, por último, o código, que conclui. O link pessoal vale sozinho.
     */
    public const AUTH_ORDER = ['signature', 'document', 'selfie', 'email', 'sms', 'whatsapp', 'link'];

    /** Formas com código de 6 dígitos na hora de assinar: só uma por pessoa. */
    public const TOKEN_AUTH_METHODS = ['email', 'sms', 'whatsapp'];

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

    /** Eventos de envelope dos eventos do aplicativo tratados pelo Orvya (os mesmos dos webhooks do ODSign). */
    public const WEBHOOK_EVENTS = [
        'envelope.sent', 'envelope.delivered', 'envelope.completed', 'envelope.declined', 'envelope.voided',
        'recipient.sent', 'recipient.delivered', 'recipient.signed', 'recipient.declined',
    ];

    /** Eventos da conexão: desfeita no ODSign e mudança de plano, limites ou situação da conta. */
    public const CONNECTION_EVENTS = ['connection.revoked', 'account.plan_changed'];

    /** Perfis de quem autorizou no ODSign (`User::ROLES` de lá). */
    public const ODSIGN_ROLES = ['admin' => 'Administrador', 'sender' => 'Remetente', 'viewer' => 'Visualizador'];

    /**
     * Papel na assinatura (`recipients[i][sign_as][]`, `Recipient::SIGN_AS` do ODSign): até MAX_SIGN_AS que se somam;
     * as ações (aprovar, homologar, acusar recebimento) ficam sozinhas. "Outro" leva o texto de `sign_as_label`.
     */
    public const SIGN_AS = [
        'party' => 'Parte', 'contractor' => 'Contratante', 'contractee' => 'Contratada', 'witness' => 'Testemunha',
        'surety' => 'Fiador', 'guarantor' => 'Avalista', 'joint_debtor' => 'Devedor solidário', 'co_responsible' => 'Responsável solidário',
        'lessor' => 'Locador', 'lessee' => 'Locatário', 'seller' => 'Vendedor', 'buyer' => 'Comprador', 'transferor' => 'Cedente',
        'transferee' => 'Cessionário', 'service_provider' => 'Prestador(a) de serviços', 'employer' => 'Empregador(a)',
        'employee' => 'Empregado(a)', 'legal_representative' => 'Representante legal', 'attorney' => 'Procurador',
        'intervening' => 'Interveniente', 'consenting_intervenor' => 'Interveniente anuente', 'consenting' => 'Anuente',
        'issuer' => 'Emitente', 'endorser' => 'Endossante', 'other' => 'Outro',
        'approve' => 'Aprovar', 'ratify' => 'Homologar', 'receipt' => 'Acusar recebimento',
    ];

    /** Papéis que são ações: ficam sozinhos e trocam o verbo da página de assinatura. */
    public const SIGN_AS_ACTIONS = ['approve', 'ratify', 'receipt'];

    public const MAX_SIGN_AS = 3;

    public const SIGN_AS_LABEL_MAX = 60;

    /** Documentos pedidos a quem assina (`attachment_requests`, funcionalidade `signer_attachments` do plano). */
    public const ATTACHMENT_REQUESTS_MAX = 10;

    public const ATTACHMENT_NAME_MAX = 80;

    public const ATTACHMENT_HELP_MAX = 200;

    /** Arquivos aceitos na criação do envelope: PDF, JPG, PNG, DOC e DOCX, até 25 MB cada, de 1 a 10. */
    public const FILE_EXTENSIONS = ['pdf', 'jpg', 'jpeg', 'png', 'doc', 'docx'];

    public const FILE_MAX_BYTES = 25 * 1024 * 1024;

    /** O envelope inteiro: o ODSign aceita pedidos de até 30 MB, e 1 MB fica para os campos e os cabeçalhos do multipart. */
    public const TOTAL_MAX_BYTES = 29 * 1024 * 1024;

    public const TOTAL_MAX_MESSAGE = 'Os documentos somam mais de 29 MB, o limite do ODSign por envelope. Reduza os arquivos ou divida-os em mais de um envelope.';

    public const FILES_MAX = 10;

    /**
     * O PDF já tem assinatura digital? A mesma regra do ODSign: só a feita conta (com os trechos assinados do arquivo), e
     * não o campo ainda por assinar. No documento assinado pelo ODSign ela deixa de valer.
     */
    public static function digitallySigned(string $contents): bool
    {
        return str_starts_with($contents, '%PDF-') && preg_match('~/ByteRange\s*\[\s*\d+\s+\d+\s+\d+\s+\d+~', $contents) === 1;
    }

    public const RECIPIENTS_MAX = 50;

    /**
     * Formas de autenticação de um destinatário copiado de outro envelope: só as que o Orvya envia, na ordem das etapas. Com
     * outra forma do ODSign (a "Assinatura pelo WhatsApp", `whatsapp_sign`) ou nenhuma, vale o padrão, documento pessoal.
     *
     * @param  list<string>  $methods
     * @return list<string>
     */
    public static function copiedAuth(array $methods, ?string $single): array
    {
        $known = array_values(array_intersect(self::AUTH_ORDER, $methods !== [] ? $methods : [$single]));

        return $known !== [] ? $known : ['document'];
    }

    public static function statusLabel(?string $status, ?string $fallback = null): string
    {
        return $fallback !== null && $fallback !== '' ? $fallback : (self::STATUS_LABEL[$status ?? ''] ?? (string) $status);
    }
}
