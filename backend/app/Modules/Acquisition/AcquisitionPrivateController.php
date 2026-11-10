<?php

namespace App\Modules\Acquisition;

use App\Core\Context\Ctx;
use App\Core\Http\Controller;
use App\Models\ConversionOutbox;
use App\Models\Tenant;
use App\Models\User;
use Illuminate\Http\Request;

/** Recibos de conversão e complementos do cadastro para o escritório logado (acquisition.controller.ts). */
class AcquisitionPrivateController extends Controller
{
    public function __construct(private AcquisitionService $acquisition) {}

    public function receipts(Request $request)
    {
        return $this->acquisition->receipts(Ctx::tenantId(), Ctx::userId(), $request);
    }

    public function complements()
    {
        $body = $this->body(Schemas::complements());
        $data = [];
        if (! empty($body['gender'])) {
            $data['gender'] = $body['gender'];
        }
        if (! empty($body['attribution'])) {
            $sources = $body['attribution']['sources'];
            $data['signupSources'] = $sources;
            $data['signupSourceOther'] = in_array('OTHER', $sources, true) ? $body['attribution']['other'] : null;
        }
        User::admin()->findOrFail(Ctx::userId())->update($data);

        return ['ok' => true];
    }

    public function intent()
    {
        $tenantId = Ctx::tenantId();
        $tenant = Tenant::admin()->where('id', $tenantId)->firstOrFail(['acquisitionIntent', 'activatedAt']);

        return [
            'acquisitionIntent' => $tenant->acquisitionIntent,
            'activatedAt' => $tenant->activatedAt,
            'registered' => ConversionOutbox::admin()->where('tenantId', $tenantId)->where('eventName', 'CompleteRegistration')->exists(),
        ];
    }
}
