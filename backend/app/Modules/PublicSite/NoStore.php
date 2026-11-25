<?php

namespace App\Modules\PublicSite;

use App\Core\Http\ResponseCookies;
use Closure;
use Illuminate\Http\Request;
use Symfony\Component\HttpFoundation\Response;

/**
 * Nada guardado no caminho: respostas que nenhum cache pode guardar (`Cache-Control: no-store`), inclusive as de erro,
 * e sem cookie (a chamada é servidor a servidor, e o cookie CSRF de toda requisição não serve para nada aqui). Usado no
 * chat do site (`/public/site/chat*`), que devolve o token e as mensagens de cada visitante.
 */
class NoStore
{
    public function handle(Request $request, Closure $next): Response
    {
        $response = $next($request);
        $response->headers->set('Cache-Control', 'no-store');
        ResponseCookies::reset();

        return $response;
    }
}
