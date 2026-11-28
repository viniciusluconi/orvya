<?php

namespace App\Modules\Me;

use App\Core\Http\Attributes\AllowReadOnly;
use App\Core\Http\Attributes\AnySession;
use App\Core\Http\Attributes\HttpCode;
use App\Core\Http\Attributes\NoTenant;
use App\Core\Http\Controller;
use App\Core\Services\SessionService;
use App\Core\Validation\Z;

/** Exclusão da própria conta, pelo app web e pelo app do iPhone, também na sessão do portal do cliente. */
#[NoTenant]
#[AnySession]
#[AllowReadOnly]
class AccountDeletionController extends Controller
{
    public function __construct(private AccountDeletionService $svc, private SessionService $sessions) {}

    public function preview()
    {
        return $this->svc->preview();
    }

    #[HttpCode(200)]
    public function execute()
    {
        $result = $this->svc->execute($this->body(Z::object([
            'password' => Z::string()->max(200)->optional(),
            'confirmEmail' => Z::string()->max(320)->optional(),
            'reason' => Z::string()->max(500)->optional(),
        ])));
        if ($result['status'] === 'DELETED') {
            // As sessões saíram com a conta: o navegador também esquece o cookie.
            $this->sessions->clear();
        }

        return $result;
    }
}
