<?php

namespace App\Modules\Superadmin;

use App\Core\Http\Attributes\HttpCode;
use App\Core\Http\Attributes\RequirePlatform;
use App\Core\Http\Attributes\RequirePlatformAreas;
use App\Core\Http\Controller;

#[RequirePlatformAreas('OPERATIONS')]
class DatabaseController extends Controller
{
    public function __construct(private DatabaseService $database) {}

    #[RequirePlatform('platform.ops.read')]
    public function overview()
    {
        return $this->database->overview();
    }

    #[RequirePlatform('platform.ops.write')]
    public function create()
    {
        return $this->database->save($this->body(Schemas::databaseConnection()));
    }

    #[RequirePlatform('platform.ops.write')]
    public function update(string $id)
    {
        return $this->database->save($this->body(Schemas::databaseConnection()), $id);
    }

    #[RequirePlatform('platform.ops.write')]
    public function remove(string $id)
    {
        return $this->database->remove($id);
    }

    #[RequirePlatform('platform.ops.write')]
    public function credentials(string $id)
    {
        return $this->database->removeCredentials($id, $this->body(Schemas::databaseCredentialRemoval())['credentials']);
    }

    #[RequirePlatform('platform.ops.write')]
    #[HttpCode(200)]
    public function test(string $id)
    {
        return $this->database->test($id);
    }

    #[RequirePlatform('platform.ops.write')]
    #[HttpCode(202)]
    public function transfer(string $id)
    {
        return $this->database->transfer($id, $this->body(Schemas::databaseTransfer()));
    }

    #[RequirePlatform('platform.ops.write')]
    #[HttpCode(200)]
    public function recover(string $id)
    {
        return $this->database->recover($id);
    }
}
