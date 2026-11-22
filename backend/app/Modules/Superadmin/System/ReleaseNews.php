<?php

namespace App\Modules\Superadmin\System;

use App\Models\AppRelease;
use Illuminate\Support\Carbon;

/** Projeção pública das notas registradas para cada versão do Orvya. */
class ReleaseNews
{
    public const CATEGORY = 'RELEASE';

    public function __construct(private ReleaseService $releases) {}

    /** @return list<array{id: string, title: string, category: string, body: string, publishedAt: string, version: string, changes: list<string>}> */
    public function published(): array
    {
        $history = $this->changelog();
        $recorded = [];
        $releases = AppRelease::admin()->whereIn('status', ['SUCCESS', ...ReleaseService::ACTIVE])
            ->orderByDesc('createdAt')->orderByDesc('id')
            ->get(['id', 'version', 'notes', 'changes', 'status', 'createdAt', 'finishedAt']);

        foreach ($releases as $release) {
            if (isset($recorded[$release->version]) || ! preg_match(ReleaseService::SEMVER, $release->version)) {
                continue;
            }
            $publishedAt = $this->publishedAt($release);
            if ($publishedAt !== null) {
                $recorded[$release->version] = $this->item($release->version, $release->notes, array_values((array) $release->getAttribute('changes')), $publishedAt);
            }
        }

        // Registros antigos podem ter apenas texto interno no banco e texto público revisado no histórico.
        return array_values(array_filter($recorded) + array_filter($history));
    }

    private function publishedAt(AppRelease $release): ?Carbon
    {
        // A edição já pode ser lida sem esperar que alguém abra o Painel para sincronizar a situação no banco.
        $path = $this->releases->dir("status/{$release->id}.status");
        if (strtolower(trim((string) @file_get_contents($path))) === 'success') {
            $finished = @filemtime($path);
            if ($finished !== false) {
                return Carbon::createFromTimestampUTC($finished);
            }

            return $release->finishedAt ?? $release->createdAt;
        }

        return $release->status === 'SUCCESS' ? ($release->finishedAt ?? $release->createdAt) : null;
    }

    private function changelog(): array
    {
        $local = base_path('../CHANGELOG.md');
        $path = is_file($local) ? $local : resource_path('orvya/changelog.md');
        $content = str_replace("\r\n", "\n", (string) @file_get_contents($path));
        $history = [];
        foreach (preg_split('/^##[ \t]+/m', $content) ?: [] as $entry) {
            if (! preg_match('/\A\[([0-9.]+)\][ \t]+—[ \t]+(\d{2}\/\d{2}\/\d{4})[ \t]*\n/', $entry, $header)
                || ! preg_match(ReleaseService::SEMVER, $header[1])
                || ! preg_match('/^###[ \t]+Notas da revisão[ \t]*\n(.*?)^###[ \t]+Alterações realizadas[ \t]*\n(.*)/ms', $entry, $sections)) {
                continue;
            }

            $date = Carbon::createFromFormat('!d/m/Y', $header[2], config('orvya.commercial_timezone', 'America/Sao_Paulo'));
            $changes = preg_split('/^[-*][ \t]+/m', trim($sections[2]), -1, PREG_SPLIT_NO_EMPTY) ?: [];
            if ($date && $date->format('d/m/Y') === $header[2]) {
                $history[$header[1]] ??= $this->item($header[1], $sections[1], $changes, $date);
            }
        }

        return $history;
    }

    /** Só linhas identificadas pelo autor como públicas entram no mural. */
    private function publicLines(array $lines): array
    {
        $public = [];
        foreach ($lines as $line) {
            if (is_string($line) && preg_match('/^\[App\][ \t]+([^\r\n]+)/iu', trim($line), $match)) {
                $text = trim($match[1]);
                if ($text !== '') {
                    $public[] = $text;
                }
            }
        }

        return $public;
    }

    private function item(string $version, string $notes, array $changes, Carbon $publishedAt): ?array
    {
        $body = implode("\n\n", $this->publicLines(preg_split('/\R/', $notes) ?: []));
        $changes = $this->publicLines($changes);
        if ($body === '' && ! $changes) {
            return null;
        }

        return [
            'id' => 'release-'.$version,
            'title' => 'Orvya '.$version,
            'category' => self::CATEGORY,
            'body' => $body,
            'publishedAt' => $publishedAt->copy()->utc()->format('Y-m-d H:i:s.v'),
            'version' => $version,
            'changes' => $changes,
        ];
    }
}
