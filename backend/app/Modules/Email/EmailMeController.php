<?php

namespace App\Modules\Email;

use App\Core\Context\Ctx;
use App\Core\Http\Attributes\AllowReadOnly;
use App\Core\Http\Attributes\HttpCode;
use App\Core\Http\Attributes\NoTenant;
use App\Core\Http\Controller;
use App\Models\User;

/** Situação do e-mail da própria conta: aviso no perfil quando os e-mails do Orvya estão voltando. */
#[NoTenant]
#[AllowReadOnly]
class EmailMeController extends Controller
{
    public function status()
    {
        $email = (string) User::admin()->where('id', Ctx::get()->userId)->value('email');

        return $email !== '' ? EmailAdminService::selfStatus($email) : ['blocked' => false];
    }

    /** "Já corrigi": libera o próprio endereço para os próximos envios. */
    #[HttpCode(200)]
    public function release()
    {
        $email = (string) User::admin()->where('id', Ctx::get()->userId)->value('email');
        if ($email !== '') {
            Suppressions::release($email);
        }

        return ['blocked' => false];
    }
}
