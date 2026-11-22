<?php

namespace App\Modules\Superadmin;

use App\Core\Http\Attributes\HttpCode;
use App\Core\Http\Attributes\RequirePlatform;
use App\Core\Http\Attributes\RequirePlatformAreas;
use App\Core\Http\Controller;

#[RequirePlatformAreas('PLATFORM')]
class PublicNewsAdminController extends Controller
{
    public function __construct(private PublicNewsService $news) {}

    #[RequirePlatform('platform.read')]
    public function list()
    {
        return $this->news->list();
    }

    #[RequirePlatform('platform.write')]
    public function create()
    {
        return $this->news->save($this->body(Schemas::publicNews()));
    }

    #[RequirePlatform('platform.write')]
    public function update(string $id)
    {
        return $this->news->save($this->body(Schemas::publicNews(updating: true)), $id);
    }

    #[RequirePlatform('platform.write')]
    #[HttpCode(204)]
    public function remove(string $id)
    {
        $this->news->remove($id);
    }
}
