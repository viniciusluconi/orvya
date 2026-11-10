<?php

namespace App\Modules\Dashboards;

use App\Core\Http\Controller;
use App\Core\Shared\Schemas\Activities;
use App\Core\Validation\Schema;
use App\Core\Validation\Z;

/** Indicadores: visão geral, gestão estratégica, pessoais e análise de atividades (dashboards.controller.ts). */
class DashboardsController extends Controller
{
    public function __construct(private DashboardsService $svc) {}

    private static function periodQuery(): Schema
    {
        return Z::object(['period' => Z::enum(DashboardsService::DASHBOARD_PERIODS)->default('month'), 'responsibleIds' => Activities::csvList()]);
    }

    private static function overviewQuery(): Schema
    {
        return Z::object(['period' => Z::coerceNumber()->int()->optional(), 'clientId' => Z::string()->optional()]);
    }

    public function overview()
    {
        return $this->svc->overview($this->query(self::overviewQuery()));
    }

    public function strategic()
    {
        return $this->svc->strategic($this->query(self::periodQuery()));
    }

    public function personal()
    {
        return $this->svc->personal();
    }

    public function activities()
    {
        return $this->svc->activities($this->query(self::periodQuery()));
    }

    public function onboardingStatus()
    {
        return $this->svc->onboardingStatus();
    }
}
