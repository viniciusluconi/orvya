<?php

namespace App\Modules\Reports;

use App\Core\Http\Attributes\RequirePlanFunction;
use App\Core\Http\Controller;
use App\Core\Http\Http;

/** Central de relatórios (reports.controller.ts). */
#[RequirePlanFunction('reports')]
class ReportsController extends Controller
{
    public function __construct(private ReportsService $reports) {}

    private static function filters(): mixed
    {
        return request()->query->all()['filters'] ?? null;
    }

    public function exportConsultations()
    {
        return Http::sendFile($this->reports->exportConsultations(self::filters()), 'atendimentos-'.Http::stamp().'.xlsx', Http::XLSX);
    }

    public function count(string $type)
    {
        return $this->reports->count($this->param(ReportsService::reportType(), $type), self::filters());
    }

    public function print(string $type)
    {
        ['buf' => $buf, 'name' => $name] = $this->reports->print($this->param(ReportsService::reportType(), $type), self::filters());

        return Http::sendFile($buf, $name, Http::PDF);
    }
}
