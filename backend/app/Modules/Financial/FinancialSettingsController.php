<?php

namespace App\Modules\Financial;

use App\Core\Http\Attributes\HttpCode;
use App\Core\Http\Attributes\RequireOffice;
use App\Core\Http\Attributes\RequirePlanFunction;
use App\Core\Http\Controller;
use App\Core\Shared\Schemas\Common;

/** Contas, categorias e centros de custo (financial.controller.ts). */
#[RequireOffice('financial.access')]
class FinancialSettingsController extends Controller
{
    public function __construct(private FinancialSettingsService $settings) {}

    public function accounts()
    {
        return $this->settings->listAccounts();
    }

    public function account(string $id)
    {
        return $this->settings->getAccount($id);
    }

    #[RequirePlanFunction('financial')]
    public function createAccount()
    {
        return $this->settings->createAccount($this->body(Schemas::accountSchema()));
    }

    #[RequirePlanFunction('financial')]
    public function updateAccount(string $id)
    {
        return $this->settings->updateAccount($id, $this->body(Common::partialObject(Schemas::accountSchema())));
    }

    #[HttpCode(204)]
    #[RequirePlanFunction('financial')]
    public function deleteAccount(string $id)
    {
        $this->settings->deleteAccount($id);
    }

    public function categories()
    {
        return $this->settings->listCategories();
    }

    #[RequirePlanFunction('financial')]
    public function createCategory()
    {
        return $this->settings->createCategory($this->body(Schemas::categorySchema()));
    }

    #[RequirePlanFunction('financial')]
    public function updateCategory(string $id)
    {
        return $this->settings->updateCategory($id, $this->body(Common::partialObject(Schemas::categorySchema())));
    }

    #[HttpCode(204)]
    #[RequirePlanFunction('financial')]
    public function deleteCategory(string $id)
    {
        $this->settings->deleteCategory($id);
    }

    public function costCenters()
    {
        return $this->settings->listCostCenters();
    }

    #[RequirePlanFunction('financial')]
    public function createCostCenter()
    {
        return $this->settings->createCostCenter($this->body(Schemas::costCenterSchema()));
    }

    #[RequirePlanFunction('financial')]
    public function updateCostCenter(string $id)
    {
        return $this->settings->updateCostCenter($id, $this->body(Common::partialObject(Schemas::costCenterSchema())));
    }

    #[HttpCode(204)]
    #[RequirePlanFunction('financial')]
    public function deleteCostCenter(string $id)
    {
        $this->settings->deleteCostCenter($id);
    }
}
