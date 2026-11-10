<?php

namespace App\Modules\Superadmin;

use App\Core\Http\Attributes\HttpCode;
use App\Core\Http\Attributes\RequirePlatform;
use App\Core\Http\Attributes\RequirePlatformAreas;
use App\Core\Http\Controller;
use App\Core\Shared\Notices;

#[RequirePlatformAreas('PLATFORM')]
class NoticesAdminController extends Controller
{
    public function __construct(private NoticesService $notices) {}

    #[RequirePlatform('platform.read')]
    public function list()
    {
        return $this->notices->list();
    }

    #[RequirePlatform('platform.write')]
    public function create()
    {
        return $this->notices->save($this->body(Notices::noticeInputSchema()));
    }

    #[RequirePlatform('platform.write')]
    public function update(string $id)
    {
        return $this->notices->save($this->body(Notices::noticeInputSchema()), $id);
    }

    #[RequirePlatform('platform.write')]
    #[HttpCode(204)]
    public function remove(string $id)
    {
        $this->notices->remove($id);
    }
}
