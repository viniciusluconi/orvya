<?php

namespace App\Modules\Publications;

use App\Core\Http\Attributes\HttpCode;
use App\Core\Http\Attributes\RequireOffice;
use App\Core\Http\Attributes\RequirePlanFunction;
use App\Core\Http\Controller;

/** Tratamento de publicações: Recebidas → Atribuídas | Descartadas. */
#[RequireOffice('publications.access')]
#[RequirePlanFunction('publications')]
class PublicationsController extends Controller
{
    public function __construct(private PublicationsService $svc) {}

    public function list()
    {
        return $this->svc->list($this->query(Schemas::publicationListQuery()));
    }

    public function counts()
    {
        return $this->svc->counts($this->query(Schemas::publicationCountsQuery()));
    }

    public function import()
    {
        return $this->svc->import($this->body(Schemas::publicationImport()));
    }

    /** Página da publicação: o item da lista, a pesquisa que a capturou e as atividades criadas a partir dela. */
    public function get(string $id)
    {
        return $this->svc->detail($id);
    }

    public function suggestions(string $id)
    {
        return $this->svc->suggestions($id, $this->query(Schemas::publicationSuggestionsQuery())['matterId'] ?? null);
    }

    /** Anterior e próxima na lista de onde a página foi aberta (mesma situação, período e busca). */
    public function neighbors(string $id)
    {
        return $this->svc->neighbors($id, $this->query(Schemas::publicationNeighborsQuery()));
    }

    /** Vincula a um processo sem concluir: a publicação continua em Recebidas até ser tratada. */
    #[HttpCode(200)]
    public function link(string $id)
    {
        return $this->svc->link($id, $this->body(Schemas::publicationLink()));
    }

    #[HttpCode(200)]
    public function assign(string $id)
    {
        return $this->svc->assign($id, $this->body(Schemas::publicationAssign()));
    }

    #[HttpCode(200)]
    public function complete(string $id)
    {
        return $this->svc->complete($id);
    }

    /** A publicação não é do escritório (veio por engano): sai do app. */
    #[HttpCode(200)]
    public function exclude(string $id)
    {
        return $this->svc->exclude($id, $this->body(Schemas::publicationExclude()));
    }

    #[HttpCode(200)]
    public function discard(string $id)
    {
        return $this->svc->discard($id);
    }

    #[HttpCode(200)]
    public function restore(string $id)
    {
        return $this->svc->restore($id);
    }
}
