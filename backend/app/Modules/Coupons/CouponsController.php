<?php

namespace App\Modules\Coupons;

use App\Core\Http\Attributes\NoTenant;
use App\Core\Http\Attributes\RequirePlatform;
use App\Core\Http\Attributes\RequirePlatformAreas;
use App\Core\Http\Controller;
use Illuminate\Http\Request;

/** Cadastro de cupons no Super Admin (coupons.controller.ts). */
#[NoTenant]
#[RequirePlatformAreas('BILLING')]
class CouponsController extends Controller
{
    public function __construct(private CouponsService $coupons) {}

    #[RequirePlatform('platform.read')]
    public function list(Request $request)
    {
        return $this->coupons->list($request->query->all());
    }

    #[RequirePlatform('platform.read')]
    public function detail(string $id)
    {
        return $this->coupons->detail($id);
    }

    #[RequirePlatform('platform.billing.write')]
    public function create()
    {
        return $this->coupons->create($this->body(Schemas::couponCreate()));
    }

    #[RequirePlatform('platform.billing.write')]
    public function update(string $id)
    {
        return $this->coupons->update($id, $this->body(Schemas::couponUpdate()));
    }

    #[RequirePlatform('platform.billing.write')]
    public function remove(string $id)
    {
        return $this->coupons->remove($id);
    }
}
