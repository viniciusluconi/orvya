<?php

namespace Tests\Feature;

use App\Core\Context\Ctx;
use App\Core\Database\Db;
use App\Models\KanbanBoard;
use App\Models\KanbanColumn;
use App\Models\Matter;
use App\Models\Movement;
use App\Models\Team;
use App\Models\TeamMember;
use App\Models\UserPreference;
use App\Modules\Matters\AutomaticMovements;
use Illuminate\Http\UploadedFile;
use Illuminate\Support\Facades\Http;
use ReflectionProperty;
use Tests\ApiClient;

/** Cenários compartilhados dos testes da rotina (atividades, kanban, alertas e indicadores), como helpers.ts do original. */
trait ActivitiesHelpers
{
    /** Cadastra explicitamente um título usado pelo cenário, sem popular catálogos na criação do escritório. */
    protected function catalogTitle(ApiClient $client, string $type, string $title): array
    {
        $list = $client->get("/activity-title-items/$type")->json();
        foreach ($list as $entry) {
            if (mb_strtolower($entry['name']) === mb_strtolower($title)) {
                return ['type' => $type, 'title' => $title, 'titleItemId' => $entry['id']];
            }
        }
        $created = $client->post("/activity-title-items/$type", ['name' => $title]);
        $this->assertSame(201, $created->getStatusCode(), 'Falha ao cadastrar título do cenário: '.$created->getContent());

        return ['type' => $type, 'title' => $title, 'titleItemId' => $created->json('id')];
    }

    protected function defaultList(ApiClient $client): string
    {
        foreach ($client->get('/task-lists')->json() as $list) {
            if ($list['isDefault']) {
                return $list['id'];
            }
        }
        $this->fail('Lista padrão não encontrada');
    }

    protected function newMatter(string $tenantId, string $ownerId, array $extra = []): Matter
    {
        return Matter::admin()->create($extra + ['tenantId' => $tenantId, 'type' => 'LAWSUIT', 'title' => 'Processo '.self::uid(), 'responsibleId' => $ownerId, 'createdById' => $ownerId, 'visibility' => 'PUBLIC']);
    }

    protected function spToday(): string
    {
        return gmdate('Y-m-d', time() - 3 * 3600);
    }

    protected function addDays(string $iso, int $days): string
    {
        return gmdate('Y-m-d', strtotime("{$iso}T12:00:00Z") + $days * 86400);
    }

    /** Quadro padrão de um escritório, como na criação do escritório (provisioning.service.ts). */
    protected function defaultBoard(string $tenantId): KanbanBoard
    {
        $board = KanbanBoard::admin()->create(['tenantId' => $tenantId, 'name' => 'Kanban Padrão', 'isDefault' => true]);
        foreach ([['A Fazer', 1, null], ['Fazendo', 2, null], ['Concluído', 3, 'DONE']] as [$name, $position, $status]) {
            KanbanColumn::admin()->create(['tenantId' => $tenantId, 'boardId' => $board->id, 'name' => $name, 'position' => $position, 'mapsToStatus' => $status]);
        }

        return $board;
    }

    /** @param list<string> $userIds */
    protected function makeTeam(string $tenantId, string $name, array $userIds): Team
    {
        $team = Team::admin()->create(['tenantId' => $tenantId, 'name' => $name]);
        foreach ($userIds as $userId) {
            TeamMember::admin()->create(['tenantId' => $tenantId, 'teamId' => $team->id, 'userId' => $userId]);
        }

        return $team;
    }

    protected function userPreferences(string $userId, array $notificationPrefs = []): UserPreference
    {
        return UserPreference::admin()->create(['userId' => $userId, 'icalToken' => bin2hex(random_bytes(16)), 'notificationPrefs' => $notificationPrefs ?: [
            'dailyDigest' => 'BUSINESS_DAYS',
            'email' => ['tasks' => true, 'deadlines' => true, 'hearings' => true, 'events' => true, 'publications' => true, 'movements' => false, 'financial' => true, 'comments' => true, 'signatures' => true],
            'inApp' => ['tasks' => true, 'deadlines' => true, 'hearings' => true, 'events' => true, 'publications' => true, 'movements' => true, 'financial' => true, 'comments' => true, 'signatures' => true],
        ], 'widgetsConfig' => new \stdClass, 'helpTipsSeen' => [], 'onboardingState' => new \stdClass]);
    }

    /** Grava andamentos do tribunal pela mesma rotina da coleta. @param list<string> $texts @return list<object> */
    protected function persistMovements(string $tenantId, string $matterId, array $texts, int &$sequence): array
    {
        $rows = array_map(function (string $text) use (&$sequence) {
            return ['text' => $text, 'occurredAt' => gmdate('Y-m-d\TH:i:s', gmmktime(12, $sequence++, 0, 11, 2, 2026)).'.000Z'];
        }, $texts);
        $fresh = Ctx::runAsTenant($tenantId, static fn () => Db::tx(static fn () => AutomaticMovements::persistCourtMovements($tenantId, $matterId, $rows)));

        return array_map(static fn ($movement) => (object) $movement, $fresh);
    }

    /** Vários arquivos no mesmo campo, como `files[]` em multipart. @param array<string, string> $files nome => conteúdo */
    protected function uploadMany(ApiClient $client, string $path, array $files)
    {
        $uploads = [];
        foreach ($files as $name => $content) {
            $tmp = tempnam(sys_get_temp_dir(), 'up');
            file_put_contents($tmp, $content);
            $uploads[] = new UploadedFile($tmp, $name, null, null, true);
        }
        $token = (new ReflectionProperty(ApiClient::class, 'sessionToken'))->getValue($client);

        return $this->call('POST', "/api/v1$path", [], ['orvya_sid' => $token, 'orvya_csrf' => 'teste-csrf-token'], ['files' => $uploads], ['HTTP_ACCEPT' => 'application/json', 'HTTP_X_CSRF_TOKEN' => 'teste-csrf-token', 'CONTENT_TYPE' => 'multipart/form-data; boundary=x']);
    }

    /** O serviço de PDF não roda nos testes: responde um PDF mínimo. */
    protected function fakeEngine(): void
    {
        Http::fake(['*/v1/reports/pdf' => Http::response('%PDF-1.7 teste', 200, ['Content-Type' => 'application/pdf'])]);
    }
}
