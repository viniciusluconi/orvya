<?php

namespace App\Modules\Calculations;

use App\Core\Http\Attributes\RequirePlatform;
use App\Core\Http\Attributes\RequirePlatformAreas;
use App\Core\Http\Controller;

/** Índices dos cálculos no Super Admin (calculations.controller.ts, CalculationIndicesController). */
#[RequirePlatformAreas('OPERATIONS')]
class CalculationIndicesController extends Controller
{
    public function __construct(private CalculationIndicesService $service) {}

    #[RequirePlatform('platform.read'), RequirePlatformAreas('PLATFORM')]
    public function availability()
    {
        return $this->service->availability();
    }

    #[RequirePlatform('platform.read')]
    public function list()
    {
        return $this->service->list();
    }

    #[RequirePlatform('platform.read')]
    public function history()
    {
        $q = $this->query(Schemas::indexHistory());

        return $this->service->history($q['code'] ?? null, $q['offset']);
    }

    #[RequirePlatform('platform.write')]
    public function sync()
    {
        return $this->service->request();
    }

    #[RequirePlatform('platform.write')]
    public function syncOne(string $code)
    {
        return $this->service->request($code);
    }

    #[RequirePlatform('platform.write')]
    public function manual()
    {
        return $this->service->manual(Controller::rawBody(request()));
    }
}
