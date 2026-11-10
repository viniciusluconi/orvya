<?php

namespace App\Modules\Acquisition;

use App\Core\Database\Db;
use App\Core\Http\Attributes\RequirePlatform;
use App\Core\Http\Attributes\RequirePlatformAreas;
use App\Core\Http\Controller;
use App\Core\Support\Js;
use App\Models\ConversionOutbox;
use App\Modules\Plans\CommercialOffer;
use Illuminate\Support\Carbon;
use Illuminate\Support\Facades\DB as Database;

/** Resumo do funil de aquisição no Super Admin (acquisition.controller.ts). */
#[RequirePlatformAreas('BILLING')]
#[RequirePlatform('platform.read')]
class AcquisitionAdminController extends Controller
{
    public function summary()
    {
        $cohorts = Db::admin()->select(<<<'SQL'
            SELECT date_trunc('day', "signupStartedAt") AS day, count(*)::int AS started,
              count(*) FILTER (WHERE "signupCompletedAt" <= "signupStartedAt" + interval '24 hours')::int AS completed,
              count(*) FILTER (WHERE "signupCompletedAt" IS NULL OR "signupCompletedAt" > "signupStartedAt" + interval '24 hours')::int AS abandoned
            FROM "AcquisitionVisitor" WHERE analytics = true AND "signupStartedAt" < now() - interval '24 hours' GROUP BY 1 ORDER BY 1 DESC LIMIT 90
            SQL);
        $delivery = ConversionOutbox::admin()->groupBy('eventName', 'status')->get(['eventName', 'status', Database::raw('count(*)::int as n')]);
        $offer = CommercialOffer::commercialOffer();

        return [
            'acquisitionResult' => $offer['trialEnabled'] ? 'StartTrial' : 'CompleteRegistration',
            'label' => 'Origem capturada pelo Orvya',
            'cohorts' => array_map(static fn ($c) => ['day' => Js::isoFromMs(Carbon::parse((string) $c->day, 'UTC')->getTimestampMs()), 'started' => (int) $c->started, 'completed' => (int) $c->completed, 'abandoned' => (int) $c->abandoned], $cohorts),
            'delivery' => $delivery->map(static fn ($d) => ['_count' => (int) $d->getAttributes()['n'], 'eventName' => $d->eventName, 'status' => $d->status])->values()->all(),
            'metaConfirmation' => 'Confirmação no Gerenciador de Eventos não verificada',
        ];
    }
}
