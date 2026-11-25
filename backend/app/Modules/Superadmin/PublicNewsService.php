<?php

namespace App\Modules\Superadmin;

use App\Core\Database\Db;
use App\Core\Errors\Errors;
use App\Core\Services\AuditService;
use App\Core\Support\Pagination;
use App\Models\PlatformNews;
use Illuminate\Database\Eloquent\Collection;
use Illuminate\Support\Carbon;

class PublicNewsService
{
    public const EDITORIAL_CATEGORIES = ['NEWS', 'GUIDE', 'ANNOUNCEMENT'];

    /** O mural das telas públicas só tem as notícias do Super Admin: as notas das versões não aparecem mais nele. */
    public const CATEGORIES = self::EDITORIAL_CATEGORIES;

    public function __construct(private AuditService $audit) {}

    public function published(?string $cursor, ?string $category = null, int $limit = 3): array
    {
        $offset = Pagination::decodeCursor($cursor);
        $items = Db::admin()->table('PlatformNews')->select(['id', 'title', 'category', 'body', 'publishedAt'])
            ->when($category !== null, fn ($query) => $query->where('category', $category))
            ->whereRaw('"publishedAt" <= CURRENT_TIMESTAMP')
            ->orderByDesc('publishedAt')->orderByDesc('id')->offset($offset)->limit($limit + 1)->get()
            ->map(static fn ($row) => [...(array) $row, 'publishedAt' => Carbon::parse($row->publishedAt)->toISOString()]);

        return Pagination::toPage($items->all(), $offset, $limit);
    }

    public function list(): Collection
    {
        return PlatformNews::admin()->orderByDesc('updatedAt')->orderByDesc('id')->get();
    }

    private function forUpdate(string $id): PlatformNews
    {
        return PlatformNews::admin()->lockForUpdate()->find($id) ?? throw Errors::notFound('Notícia não encontrada.');
    }

    public function save(array $input, ?string $id = null): PlatformNews
    {
        return Db::adminTx(function () use ($input, $id) {
            $news = $id === null ? null : $this->forUpdate($id);
            if ($news !== null && ! $news->updatedAt->equalTo(Carbon::parse($input['expectedUpdatedAt']))) {
                throw Errors::conflict('NEWS_CHANGED', 'A notícia foi alterada em outra sessão. Reabra a edição para ver a versão atual.');
            }
            $before = $news?->toArray();
            $data = [
                'category' => $input['category'], 'title' => $input['title'], 'body' => $input['body'],
                'publishedAt' => $input['published'] ? ($news?->publishedAt ?? Carbon::now()) : null,
            ];
            if ($news === null) {
                $news = PlatformNews::admin()->create($data);
            } else {
                $news->update($data);
            }
            $this->audit->log([
                'action' => $id === null ? 'news.create' : 'news.update', 'entity' => 'PlatformNews',
                'entityId' => $news->id, 'tenantId' => null, 'before' => $before, 'after' => $news->toArray(),
            ]);

            return $news;
        });
    }

    public function remove(string $id): void
    {
        Db::adminTx(function () use ($id) {
            $news = $this->forUpdate($id);
            $this->audit->log(['action' => 'news.delete', 'entity' => 'PlatformNews', 'entityId' => $id, 'tenantId' => null, 'before' => $news->toArray()]);
            $news->delete();
        });
    }
}
