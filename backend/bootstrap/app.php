<?php

use App\Core\Database\DatabaseControl;
use App\Core\Errors\AppError;
use App\Core\Errors\ExceptionRenderer;
use App\Core\Http\Middleware\AuthGuard;
use App\Core\Http\Middleware\DatabaseMaintenance;
use App\Core\Http\Middleware\ParseRequest;
use App\Core\Http\Middleware\RequestContext;
use App\Core\Validation\ZodError;
use Illuminate\Foundation\Application;
use Illuminate\Foundation\Configuration\Exceptions;
use Illuminate\Foundation\Configuration\Middleware;
use Illuminate\Foundation\Http\Middleware\InvokeDeferredCallbacks;
use Illuminate\Foundation\Http\Middleware\ValidatePostSize;
use Illuminate\Http\Middleware\TrustProxies;
use Illuminate\Http\Request;
use Illuminate\Support\Facades\Route;

$application = Application::configure(basePath: dirname(__DIR__))
    ->withRouting(
        api: __DIR__.'/../routes/api.php',
        apiPrefix: 'api/v1',
        commands: __DIR__.'/../routes/console.php',
        // Fora do /api/v1: o endereço combinado com o painel do atendimento, no mesmo formato do ODSign.
        then: static fn () => Route::middleware('api')->prefix('api')->group(app_path('Modules/SupportMcp/atende.php')),
    )
    ->withCommands([__DIR__.'/../app/Core/Console'])
    ->withMiddleware(function (Middleware $middleware): void {
        // Sem TrimStrings/ConvertEmptyStringsToNull: os esquemas de validação definem o tratamento de cada campo.
        $middleware->use([
            InvokeDeferredCallbacks::class,
            TrustProxies::class,
            ValidatePostSize::class,
            RequestContext::class,
            DatabaseMaintenance::class,
            ParseRequest::class,
        ]);
        // Faixas confiáveis em config/trustedproxy.php (`TRUSTED_PROXIES`), lidas a cada requisição.
        $middleware->trustProxies(
            headers: Request::HEADER_X_FORWARDED_FOR | Request::HEADER_X_FORWARDED_HOST | Request::HEADER_X_FORWARDED_PORT | Request::HEADER_X_FORWARDED_PROTO,
        );
        $middleware->group('api', [AuthGuard::class]);
    })
    ->withExceptions(function (Exceptions $exceptions): void {
        $exceptions->dontReport([AppError::class, ZodError::class]);
        $exceptions->render(fn (Throwable $e, Request $request) => ExceptionRenderer::render($e, $request));
    })->create();

// A seleção de banco vale antes de qualquer provider tocar nas conexões.
$application->booting(static fn () => DatabaseControl::loadSelection());

return $application;
