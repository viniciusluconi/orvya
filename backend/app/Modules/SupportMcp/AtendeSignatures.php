<?php

namespace App\Modules\SupportMcp;

use App\Core\Errors\AppError;
use App\Core\Services\RateLimitService;
use App\Models\OdsignEnvelope;

/** Documentos para assinatura (ODSign) que a pessoa vê no Orvya. Nada aqui altera um documento já assinado. */
class AtendeSignatures
{
    public const SITUATIONS = ['rascunho' => 'created', 'em_curso' => 'sent,delivered', 'a_corrigir' => 'correct', 'concluido' => 'completed', 'recusado' => 'declined', 'anulado' => 'voided', 'expirado' => 'expired'];

    private const PAGE = 15;

    private const RESEND_SECONDS = 900;

    public function __construct(private RateLimitService $rate) {}

    /** @return array<string, mixed> */
    public function search(AtendeCall $call): array
    {
        $page = $call->get('odsign/envelopes', ['q' => $call->text('busca'), 'period' => '12m', 'limit' => self::PAGE, 'status' => $call->has('situacao') ? self::SITUATIONS[$call->choice('situacao', array_keys(self::SITUATIONS))] : null]);
        [$items, $hidden] = AtendeSecrecy::filter($call->person, OdsignEnvelope::class, AtendeSecrecy::envelopes(), $page['items']);

        return ['documentos' => array_map(self::label(...), $items), 'total' => $page['total'] - $hidden, 'periodo' => 'últimos 12 meses'] + AtendeSecrecy::note($hidden);
    }

    /**
     * @param  array<string, mixed>  $e
     * @return array<string, mixed>
     */
    private static function label(array $e): array
    {
        return ['id' => $e['id'], 'assunto' => $e['subject'], 'situacao' => $e['statusLabel'], 'destinatarios' => $e['recipientsText'], 'enviado_por' => $e['senderName'], 'prazo' => $e['expiresAt'], 'concluido_em' => $e['completedAt']];
    }

    /** @return array<string, mixed> */
    private function visible(AtendeCall $call): array
    {
        $e = $call->get('odsign/envelopes/'.$call->id('documento_id', 'orvya_buscar_documentos_assinatura'));
        AtendeSecrecy::assertOpen($call->person, OdsignEnvelope::class, AtendeSecrecy::envelopes(), $e['id']);

        return $e;
    }

    /** @return array<string, mixed> */
    public function view(AtendeCall $call): array
    {
        $e = $this->visible($call);

        return self::label($e) + [
            'enviado_em' => $e['sentAt'], 'anulado_em' => $e['voidedAt'], 'motivo_da_anulacao' => $e['voidReason'], 'ordem_de_assinatura' => $e['signingOrder'],
            'arquivos' => array_column($e['documents'], 'name'),
            'quem_assina' => array_map(static fn (array $r) => [
                'nome' => $r['name'], 'papel' => $r['typeLabel'], 'email' => $r['email'], 'celular' => self::maskPhone($r['phone']), 'enviado_por' => $r['channel'], 'situacao' => $r['statusLabel'], 'na_vez' => $r['current'],
                'recebeu_em' => $r['deliveredAt'], 'assinou_em' => $r['signedAt'], 'recusou_em' => $r['declinedAt'], 'motivo_da_recusa' => $r['declineReason'],
            ], $e['recipients']),
            'aviso' => $e['stale'] ? 'O ODSign não respondeu agora: estes são os dados da última sincronização.' : null,
            'pode_reenviar' => $e['actions']['resend'], 'pode_anular' => $e['actions']['void'],
            'orientacao' => 'Para corrigir nome, e-mail ou celular de quem assina, a pessoa abre o documento no ODSign: o Orvya não faz essa correção.',
        ];
    }

    private static function maskPhone(?string $phone): ?string
    {
        return $phone ? '(…) …'.substr((string) preg_replace('/\D+/', '', $phone), -4) : null;
    }

    /** @return array<string, mixed> */
    public function resend(AtendeCall $call): array
    {
        $e = $this->visible($call);
        if (! $e['actions']['resend']) {
            throw new SupportToolDenied('Só dá para reenviar o convite de um documento em curso, com o ODSign conectado. Situação atual: '.$e['statusLabel'].'.');
        }
        $key = "atende:resend:{$e['id']}";
        try {
            $this->rate->hit($key, 1, self::RESEND_SECONDS);
        } catch (AppError $error) {
            throw $error->status === 429 ? new SupportToolDenied('O convite deste documento já foi reenviado há menos de 15 minutos. Peça para conferir o spam antes de reenviar.') : $error;
        }
        $result = $call->send('POST', "odsign/envelopes/{$e['id']}/resend");
        $waiting = array_values(array_filter($result['recipients'], static fn (array $r) => $r['current']));

        return ['feito' => true, 'documento' => $e['subject'], 'reenviado_para' => array_column($waiting, 'name'), 'aviso' => $result['notice'] ?? null];
    }

    public function void(AtendeCall $call): AtendeStep
    {
        $reason = $call->required('motivo', 'Pergunte o motivo da anulação. Quem recebeu o documento vê esse texto.');
        if (mb_strlen($reason) > 200) {
            throw new SupportToolDenied('O motivo pode ter até 200 letras.');
        }
        $e = $this->visible($call);
        if (! $e['actions']['void']) {
            throw new SupportToolDenied('Só dá para anular um documento em curso. Situação atual: '.$e['statusLabel'].'. Documento concluído não é alterado nem anulado.');
        }

        return new AtendeStep(
            ['acao' => 'anular o documento', 'documento' => $e['subject'], 'destinatarios' => $e['recipientsText'], 'motivo' => $reason, 'efeito' => 'Ninguém mais consegue assinar, e quem já recebeu é avisado. Não tem volta.'],
            static function () use ($call, $e, $reason): array {
                $call->send('POST', "odsign/envelopes/{$e['id']}/void", ['reason' => $reason]);

                return ['feito' => true];
            },
            $e['status'],
        );
    }
}
