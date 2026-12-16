<?php

namespace App\Modules\Dashboards;

use App\Core\Http\Controller;
use App\Core\Http\Http;
use App\Core\Shared\Schemas\Activities;
use App\Core\Shared\Schemas\Common;
use App\Core\Validation\Schema;
use App\Core\Validation\Z;

/** Indicadores: visão geral, gestão estratégica, pessoais e análise de atividades (dashboards.controller.ts). */
class DashboardsController extends Controller
{
    public function __construct(private DashboardsService $svc, private DashboardCompare $compare) {}

    private static function compareQuery(): Schema
    {
        return Z::object([
            'from' => Common::isoDate()->optional(),
            'to' => Common::isoDate()->optional(),
            'userIds' => Activities::csvList(),
            'teamIds' => Activities::csvList(),
            'format' => Z::enum(['csv', 'xlsx'])->default('xlsx'),
        ]);
    }

    /** Período livre comparado ao anterior de mesma duração, com corte por responsável e equipe. */
    public function compare()
    {
        return $this->compare->compare($this->query(self::compareQuery()));
    }

    public function exportCompare()
    {
        $q = $this->query(self::compareQuery());
        $file = $this->compare->export($q, $q['format']);

        return Http::sendFile($file['buf'], $file['name'], $q['format'] === 'csv' ? Http::CSV : Http::XLSX);
    }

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
}
