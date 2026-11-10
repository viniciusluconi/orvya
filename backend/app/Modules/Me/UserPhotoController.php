<?php

namespace App\Modules\Me;

use App\Core\Http\Controller;

/** Avatar de outro membro do escritório ativo. */
class UserPhotoController extends Controller
{
    use StreamsPhoto;

    public function __construct(private MeService $me) {}

    public function photo(string $id)
    {
        return $this->photoResponse($this->me->memberPhoto($id));
    }
}
