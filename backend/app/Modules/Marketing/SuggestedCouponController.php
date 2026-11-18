<?php

namespace App\Modules\Marketing;

use App\Core\Context\Ctx;
use App\Core\Http\Attributes\RequireOffice;
use App\Core\Http\Controller;

/** O cupom que o checkout aplica sozinho (link do cadastro com `cupom` ou o convênio pelo qual o escritório chegou). */
class SuggestedCouponController extends Controller
{
    public function __construct(private PartnersService $partners) {}

    #[RequireOffice('plan.manage')]
    public function suggestedCoupon()
    {
        return ['couponCode' => $this->partners->suggestedCoupon((string) Ctx::tenantId())];
    }
}
