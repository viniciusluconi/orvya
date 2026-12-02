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

    /** Novidades: os cards do fim do menu do app. */
    public function cards()
    {
        return $this->notices->cards();
    }

    #[HttpCode(204)]
    public function dismiss(string $id)
    {
        $this->notices->dismiss($id);
    }
}
