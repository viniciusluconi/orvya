<?php

namespace App\Modules\Financial;

use App\Core\Http\Attributes\HttpCode;
use App\Core\Http\Attributes\RequireOffice;
use App\Core\Http\Controller;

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

    public function createAccount()
    {
        return $this->settings->createAccount($this->body(Schemas::accountSchema()));
    }

    public function updateAccount(string $id)
    {
        return $this->settings->updateAccount($id, $this->body(Schemas::accountSchema()));
    }

    #[HttpCode(204)]
    public function deleteAccount(string $id)
    {
        $this->settings->deleteAccount($id);
    }

    public function categories()
    {
        return $this->settings->listCategories();
    }

    public function createCategory()
    {
        return $this->settings->createCategory($this->body(Schemas::categorySchema()));
    }

    public function updateCategory(string $id)
    {
        return $this->settings->updateCategory($id, $this->body(Schemas::categorySchema()));
    }

    #[HttpCode(204)]
    public function deleteCategory(string $id)
    {
        $this->settings->deleteCategory($id);
    }

    public function costCenters()
    {
        return $this->settings->listCostCenters();
    }

    public function createCostCenter()
    {
        return $this->settings->createCostCenter($this->body(Schemas::costCenterSchema()));
    }

    public function updateCostCenter(string $id)
    {
        return $this->settings->updateCostCenter($id, $this->body(Schemas::costCenterSchema()));
    }

    #[HttpCode(204)]
    public function deleteCostCenter(string $id)
    {
        $this->settings->deleteCostCenter($id);
    }
}
