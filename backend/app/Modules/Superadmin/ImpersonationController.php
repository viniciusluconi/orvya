<?php

namespace App\Modules\Superadmin;

use App\Core\Http\Attributes\AllowImpersonationWrite;
use App\Core\Http\Attributes\AllowReadOnly;
use App\Core\Http\Attributes\HttpCode;
use App\Core\Http\Attributes\NoTenant;
use App\Core\Http\Controller;
use Illuminate\Http\Request;

/** Encerrar impersonação: chamado da sessão filha, por isso sem RequirePlatform (o guard daria 404). */
class ImpersonationController extends Controller
{
    public function __construct(private ImpersonationService $imp) {}

    #[NoTenant]
    #[AllowReadOnly]
    #[AllowImpersonationWrite]
    #[HttpCode(200)]
    public function end(Request $request)
    {
        return $this->imp->end($request);
    }
}
