<?php

namespace App\Modules\Plans;

use App\Core\Http\Attributes\PublicRoute;
use App\Core\Http\Controller;

/** Planos públicos ativos (página "Escolha o seu plano" e cadastro). */
class PlansController extends Controller
{
    public function __construct(private PlansService $plans) {}

    #[PublicRoute]
    public function list()
    {
        return $this->plans->publicList();
    }
}
