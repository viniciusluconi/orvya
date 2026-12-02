<?php

namespace App\Modules\Superadmin;

use App\Core\Http\Attributes\HttpCode;
use App\Core\Http\Attributes\RequirePlatform;
use App\Core\Http\Attributes\RequirePlatformAreas;
use App\Core\Http\Controller;
use App\Core\Shared\Notices;
use App\Core\Validation\Z;

#[RequirePlatformAreas('PLATFORM')]
class NoticesAdminController extends Controller
{
    public function __construct(private NoticesService $notices, private BlogArticlesService $blog) {}

    /** `?placement=CARD` lista as Novidades; sem ele, os Avisos (faixas). */
    #[RequirePlatform('platform.read')]
    public function list()
    {
        $query = (array) $this->query(Z::object(['placement' => Z::enum(Notices::PLACEMENTS)->default('BANNER')]));

        return $this->notices->list($query['placement']);
    }

    /** Artigos do blog do site, para escolher um nas Novidades. */
    #[RequirePlatform('platform.read')]
    public function blog()
    {
        return $this->blog->list();
    }

    /** Título, resumo, imagem e data de um artigo do blog do site (`?url=`). */
    #[RequirePlatform('platform.read')]
    public function blogArticle()
    {
        $query = (array) $this->query(Z::object(['url' => Z::string()->trim()->min(1, 'Escolha um artigo do blog do site.')->max(2048)]));

        return $this->blog->article($query['url']);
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
