<?php

namespace App\Modules\Ops;

use App\Core\Http\Attributes\HttpCode;
use App\Core\Http\Attributes\RequirePlatform;
use App\Core\Http\Attributes\RequirePlatformAreas;
use App\Core\Http\Controller;
use Illuminate\Http\Request;

/** Abas, tickets e imagens do terminal (cli.controller.ts). */
#[RequirePlatformAreas('OPERATIONS')]
class OpsCliController extends Controller
{
    public function __construct(private OpsCliService $cli) {}

    /** `@Body('campo')`: distingue ausente (valor padrão do serviço) de `null`. */
    private static function field(Request $request, string $name, mixed $default = null): mixed
    {
        $body = Controller::rawBody($request);

        return is_array($body) && array_key_exists($name, $body) ? $body[$name] : $default;
    }

    #[HttpCode(200)]
    #[RequirePlatform('platform.ops.write')]
    public function ticket(Request $request)
    {
        return $this->cli->ticket(self::field($request, 'tabId', 'default'));
    }

    #[RequirePlatform('platform.ops.write')]
    public function tabs()
    {
        return $this->cli->tabs();
    }

    #[RequirePlatform('platform.ops.write')]
    public function createTab()
    {
        return $this->cli->createTab();
    }

    #[RequirePlatform('platform.ops.write')]
    public function renameTab(Request $request, string $id)
    {
        return $this->cli->renameTab($id, self::field($request, 'name'));
    }

    #[RequirePlatform('platform.ops.write')]
    public function closeTab(string $id)
    {
        return $this->cli->closeTab($id);
    }

    #[HttpCode(200)]
    #[RequirePlatform('platform.ops.write')]
    public function image()
    {
        return $this->cli->uploadImage($this->uploaded('file', 10 * 1024 * 1024, 1)); // limits.files: 1
    }

    #[RequirePlatform('platform.ops.write')]
    public function preview(Request $request)
    {
        $image = $this->cli->previewImage($request->query('path'), $request->query('tabId', 'default'));

        return response($image['data'], 200, [
            'Content-Type' => $image['mimeType'],
            'Cache-Control' => 'private, no-store',
            'X-Content-Type-Options' => 'nosniff',
        ]);
    }
}
