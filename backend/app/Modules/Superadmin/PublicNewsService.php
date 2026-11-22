<?php

namespace App\Modules\Superadmin;

use App\Core\Database\Db;
use App\Core\Errors\Errors;
use App\Core\Services\AuditService;
use App\Core\Support\Pagination;
use App\Models\PlatformNews;
use App\Modules\Superadmin\System\ReleaseNews;
use Illuminate\Database\Eloquent\Collection;
use Illuminate\Support\Carbon;

class PublicNewsService
{
    public const EDITORIAL_CATEGORIES = ['NEWS', 'GUIDE', 'ANNOUNCEMENT'];

    public const CATEGORIES = [...self::EDITORIAL_CATEGORIES, ReleaseNews::CATEGORY];

    public function __construct(private AuditService $audit, private ReleaseNews $releases) {}

    public function published(?string $cursor, ?string $category = null, int $limit = 3): array
    {
        $offset = Pagination::decodeCursor($cursor);
        $includeReleases = $category === null || $category === ReleaseNews::CATEGORY;
        $editorial = Db::admin()->table('PlatformNews')->select(['id', 'title', 'category', 'body', 'publishedAt'])
            ->selectRaw('NULL::text AS version, NULL::jsonb AS changes')
            ->when($category !== null, fn ($query) => $query->where('category', $category))
            ->whereRaw('"publishedAt" <= CURRENT_TIMESTAMP');
        $feed = $editorial;
        if ($includeReleases) {
            $versions = $editorial->newQuery()->fromRaw(
                'jsonb_to_recordset(?::jsonb) AS releases(id text, title text, category text, body text, "publishedAt" timestamp, version text, changes jsonb)',
                [json_encode($this->releases->published(), JSON_THROW_ON_ERROR)],
            )->whereRaw('"publishedAt" <= CURRENT_TIMESTAMP');
            $feed = $category === null ? $editorial->newQuery()->fromSub($editorial->unionAll($versions), 'feed') : $versions;
        }

        $items = $feed->orderByDesc('publishedAt')
            ->when($includeReleases, fn ($query) => $query->orderByRaw("string_to_array(version, '.')::int[] DESC NULLS LAST"))
            ->orderByDesc('id')->offset($offset)->limit($limit + 1)->get()->map(static function ($row) {
                $item = (array) $row;
                $item['publishedAt'] = Carbon::parse($row->publishedAt)->toISOString();
                if ($row->category === ReleaseNews::CATEGORY) {
                    $item['changes'] = json_decode($row->changes, true, flags: JSON_THROW_ON_ERROR);
                } else {
                    unset($item['version'], $item['changes']);
                }

                return $item;
            });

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
