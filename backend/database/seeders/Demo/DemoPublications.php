<?php

namespace Database\Seeders\Demo;

use App\Core\Shared\Validators;
use App\Models\LawsuitMonitor;
use App\Models\Matter;
use App\Models\Publication;
use App\Models\PublicationSearch;
use App\Modules\Matters\MockCourtDataProvider;
use Illuminate\Support\Carbon;

/** seed/demo/publications.ts: publicações, pesquisas em diários e buscas automáticas (dados fictícios). */
final class DemoPublications
{
    private const JOURNALS = ['DJE-SP', 'DJE-RJ', 'DJE-MG', 'DJEN', 'DJE-TRT2'];

    private const TEXTS = [
        'Intimação: fica a parte autora intimada para, no prazo de 15 (quinze) dias, apresentar réplica à contestação. Processo {cnj}.',
        'Despacho: manifestem-se as partes, no prazo comum de 5 (cinco) dias, sobre o laudo pericial juntado aos autos. Processo {cnj}.',
        'Designo audiência de conciliação para o dia {date} às 14h30, a ser realizada por videoconferência. Intimem-se. Processo {cnj}.',
        'Sentença: julgo procedente o pedido, nos termos do art. 487, I, do CPC. Prazo de 15 dias para eventual recurso de apelação. Processo {cnj}.',
        'Decisão: defiro a tutela de urgência requerida. Cite-se a parte ré para contestar no prazo legal de 15 dias. Processo {cnj}.',
        'Ato ordinatório: intime-se a parte para recolher as custas de diligência do oficial de justiça no prazo de 10 dias. Processo {cnj}.',
    ];

    private static function randomCnj(DemoContext $c): string
    {
        $n7 = str_pad((string) (int) floor($c->rand() * 9_999_999), 7, '0', STR_PAD_LEFT);
        $year = (string) (2019 + (int) floor($c->rand() * 6));
        $tr = str_pad((string) (1 + (int) floor($c->rand() * 26)), 2, '0', STR_PAD_LEFT);
        $origin = str_pad((string) (1 + (int) floor($c->rand() * 800)), 4, '0', STR_PAD_LEFT);

        return $n7.Validators::cnjCheckDigits($n7, $year, '8', $tr, $origin).$year.'8'.$tr.$origin;
    }

    public static function seed(DemoContext $c): void
    {
        $lawyers = $c->lawyers();
        $recipients = array_column(array_slice($lawyers ?: $c->users, 0, 2), 'id');
        $owner = $c->ownerId;
        $now = (int) floor(microtime(true) * 1000);
        $day = 86400000;
        $ownerName = null;
        foreach ($c->users as $u) {
            if ($u['id'] === $owner) {
                $ownerName = $u['name'];
                break;
            }
        }
        $oab = (string) (100000 + $c->index * 1111);

        PublicationSearch::insertRows([
            [
                'tenantId' => $c->tenantId, 'kind' => 'DIARIO', 'personKind' => 'PF', 'name' => $ownerName ?? 'Advogada Titular', 'homonymRisk' => false,
                'oabNumber' => $oab, 'oabUf' => 'SP', 'scope' => 'ALL', 'states' => [], 'courtCodes' => [], 'recipientIds' => $recipients, 'isActive' => true,
                'activeFrom' => Carbon::createFromTimestampMsUTC($now - 30 * $day),
            ],
            [
                'tenantId' => $c->tenantId, 'kind' => 'INTIMACAO', 'personKind' => 'PJ', 'name' => $c->tenantName, 'homonymRisk' => true, 'oabNumber' => null, 'oabUf' => null,
                'scope' => 'MANY_STATES', 'states' => ['SP', 'RJ'], 'courtCodes' => ['TJSP', 'TJRJ'], 'recipientIds' => $recipients, 'isActive' => true,
                'activeFrom' => Carbon::createFromTimestampMsUTC($now - 10 * $day),
            ],
        ]);
        $searches = PublicationSearch::query()->get(['id'])->pluck('id')->all();

        $matters = Matter::query()->whereIn('id', $c->matterIds)->whereNull('deletedAt')->whereNotNull('cnjNumber')->limit(10)->get(['id', 'cnjNumber'])->all();
        $rows = [];
        for ($i = 0; $i < 15 * $c->scale; $i++) {
            $m = $matters ? $matters[$i % count($matters)] : null;
            $cnj = $i % 15 < 9 && $m ? $m->cnjNumber : self::randomCnj($c);
            $publishedAt = $now - ($i + 1) * $day * (1 + (int) floor($c->rand() * 2));
            $status = $i % 15 < 9 ? 'RECEIVED' : ($i % 15 < 13 ? 'ASSIGNED' : 'REJECTED');
            $date = Carbon::createFromTimestampMsUTC($now + (20 + $i) * $day)->setTimezone('America/Sao_Paulo')->format('d/m/Y');
            $content = str_replace('{date}', $date, preg_replace('/\{cnj\}/', Validators::formatCnj($cnj), self::TEXTS[$i % count(self::TEXTS)], 1));
            $rows[] = [
                'tenantId' => $c->tenantId,
                'searchId' => $searches ? $searches[$i % count($searches)] : null,
                'source' => $i % 4 === 0 ? 'IMPORT' : 'PROVIDER',
                'publishedAt' => Carbon::createFromTimestampMsUTC($publishedAt),
                'journal' => self::JOURNALS[$i % count(self::JOURNALS)],
                'content' => $content,
                'cnjNumber' => $cnj,
                'status' => $status,
                'matterId' => $status === 'ASSIGNED' && $m ? $m->id : null,
                'treatedById' => $status === 'RECEIVED' ? null : $owner,
                'treatedAt' => $status === 'RECEIVED' ? null : Carbon::createFromTimestampMsUTC($publishedAt + 3600000),
            ];
        }
        Publication::insertRows($rows);

        // Buscas automáticas: CNJ encontrado, CNJ não encontrado e lote pela OAB.
        $court = new MockCourtDataProvider;
        $cnjFound = self::randomCnj($c);
        $found = $court->searchByCnj($cnjFound);
        // O mock trata números com origem "9999" como "processo não encontrado".
        $nf7 = str_pad((string) (int) floor($c->rand() * 9_999_999), 7, '0', STR_PAD_LEFT);
        $notFoundCnj = $nf7.Validators::cnjCheckDigits($nf7, '2024', '8', '26', '9999').'2024826'.'9999';
        $oabResult = $court->searchByOab($oab, 'SP');
        $base = ['tenantId' => $c->tenantId, 'lastSyncAt' => Carbon::now(), 'creditsUsed' => 0, 'createdById' => $owner];
        LawsuitMonitor::query()->create($base + ['mode' => 'CNJ', 'cnjNumber' => $cnjFound, 'status' => $found ? 'FOUND' : 'NOT_FOUND', 'result' => $found ? [$found] : []]);
        LawsuitMonitor::query()->create($base + ['mode' => 'CNJ', 'cnjNumber' => $notFoundCnj, 'status' => 'NOT_FOUND', 'result' => []]);
        LawsuitMonitor::query()->create($base + ['mode' => 'OAB_BATCH', 'oabNumber' => $oab, 'oabUf' => 'SP', 'status' => $oabResult ? 'FOUND' : 'NOT_FOUND', 'result' => $oabResult]);
    }
}
