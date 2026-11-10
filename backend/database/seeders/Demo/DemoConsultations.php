<?php

namespace Database\Seeders\Demo;

use App\Models\Consultation;
use App\Models\ConsultationNote;
use Illuminate\Support\Carbon;

/** seed/demo/consultations.ts: 10 atendimentos por unidade de escala, com registros, alguns vinculados a processos e 2 encerrados. */
final class DemoConsultations
{
    private const SUBJECTS = [
        'Dúvida sobre rescisão de contrato de trabalho',
        'Revisão de contrato de locação comercial',
        'Pensão alimentícia — atualização de valores',
        'Cobrança de cliente inadimplente',
        'Abertura de inventário',
        'Negativação indevida em cadastro de crédito',
        'Planejamento tributário para 2027',
        'Acidente de trânsito — orientação inicial',
        'Distrato de compra de imóvel na planta',
        'Reclamação contra plano de saúde',
    ];

    private const NOTES = [
        'Cliente relatou o ocorrido e apresentou os documentos iniciais. Solicitada cópia do contrato.',
        'Reunião por videoconferência para esclarecer dúvidas sobre prazos e custos.',
        'Enviada proposta de honorários por e-mail; aguardando retorno.',
        'Cliente entregou comprovantes de pagamento e troca de mensagens com a outra parte.',
        'Orientado a não assinar novos documentos antes da análise do escritório.',
        'Análise preliminar concluída: há fundamentos para ajuizamento da ação.',
    ];

    public static function seed(DemoContext $c): void
    {
        $clients = $c->clientIds ?: $c->contactIds;
        if (! $clients) {
            return;
        }
        $now = (int) floor(microtime(true) * 1000);
        $n = count(self::SUBJECTS);
        for ($i = 0; $i < $n * $c->scale; $i++) {
            $resp = $c->pick($c->users);
            $createdAt = $now - (5 + (int) floor($c->rand() * 120)) * 86400000;
            $closed = $i % $n === 3 || $i % $n === 8;
            $notesCount = 1 + (int) floor($c->rand() * 3);
            $noteDates = [];
            for ($k = 0; $k < $notesCount; $k++) {
                $noteDates[] = Carbon::createFromTimestampMsUTC($createdAt + $k * (1 + (int) floor($c->rand() * 6)) * 86400000);
            }
            $lastNote = $noteDates[count($noteDates) - 1];
            $consultation = Consultation::query()->create([
                'tenantId' => $c->tenantId,
                'subject' => self::SUBJECTS[$i % $n],
                'status' => $closed ? 'CLOSED' : 'ACTIVE',
                'clientIds' => [$clients[($i * 2) % count($clients)]],
                'matterId' => $i % 4 === 1 && $c->matterIds ? $c->matterIds[$i % count($c->matterIds)] : null,
                'responsibleId' => $resp['id'],
                'createdById' => $resp['id'],
                'closedAt' => $closed ? $lastNote : null,
                'lastNoteAt' => $lastNote,
                'createdAt' => Carbon::createFromTimestampMsUTC($createdAt),
            ]);
            foreach ($noteDates as $k => $at) {
                ConsultationNote::query()->create(['tenantId' => $c->tenantId, 'consultationId' => $consultation->id, 'contentHtml' => '<p>'.self::NOTES[($i + $k) % count(self::NOTES)].'</p>', 'authorId' => $k === 0 ? $resp['id'] : $c->pick($c->users)['id'], 'occurredAt' => $at]);
            }
            $c->consultationIds[] = $consultation->id;
        }
    }
}
