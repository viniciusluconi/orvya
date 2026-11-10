<?php

namespace App\Modules\Superadmin;

use App\Core\Http\Attributes\AllowReadOnly;
use App\Core\Http\Attributes\HttpCode;
use App\Core\Http\Attributes\NoTenant;
use App\Core\Http\Controller;

#[NoTenant]
#[AllowReadOnly]
class NoticesController extends Controller
{
    public function __construct(private NoticesService $notices) {}

    public function active()
    {
        return $this->notices->active();
    }

    #[HttpCode(204)]
    public function dismiss(string $id)
    {
        $this->notices->dismiss($id);
    }
}
