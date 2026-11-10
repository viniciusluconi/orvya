<?php

use App\Core\Errors\ExceptionRenderer;
use App\Core\Database\DatabaseControl;
use App\Core\Http\Middleware\AuthGuard;
use App\Core\Http\Middleware\DatabaseMaintenance;
use App\Core\Http\Middleware\ParseRequest;
use App\Core\Http\Middleware\RequestContext;
use Illuminate\Foundation\Application;
use Illuminate\Foundation\Configuration\Exceptions;
use Illuminate\Foundation\Configuration\Middleware;
use Illuminate\Foundation\Http\Middleware\InvokeDeferredCallbacks;
use Illuminate\Foundation\Http\Middleware\ValidatePostSize;
use Illuminate\Http\Middleware\TrustProxies;
use Illuminate\Http\Request;

$application = Application::configure(basePath: dirname(__DIR__))
    ->withRouting(
        api: __DIR__.'/../routes/api.php',
        apiPrefix: 'api/v1',
        commands: __DIR__.'/../routes/console.php',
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
        $middleware->trustProxies(
            at: ['127.0.0.0/8', '169.254.0.0/16', '10.0.0.0/8', '172.16.0.0/12', '192.168.0.0/16', '::1/128', 'fc00::/7', 'fe80::/10'],
            headers: Request::HEADER_X_FORWARDED_FOR | Request::HEADER_X_FORWARDED_HOST | Request::HEADER_X_FORWARDED_PORT | Request::HEADER_X_FORWARDED_PROTO,
        );
        $middleware->group('api', [AuthGuard::class]);
    })
    ->withExceptions(function (Exceptions $exceptions): void {
        $exceptions->dontReport([App\Core\Errors\AppError::class, App\Core\Validation\ZodError::class]);
        $exceptions->render(fn (Throwable $e, Request $request) => ExceptionRenderer::render($e, $request));
    })->create();

// A seleção de banco vale antes de qualquer provider tocar nas conexões.
$application->booting(static fn () => DatabaseControl::loadSelection());

return $application;
