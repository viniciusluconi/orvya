<?php

namespace App\Modules\Alerts;

use App\Core\Http\Attributes\AllowReadOnly;
use App\Core\Http\Attributes\HttpCode;
use App\Core\Http\Controller;
use App\Core\Shared\CourtHearings;
use App\Core\Shared\Enums;
use App\Core\Shared\Schemas\Activities;
use App\Core\Validation\Schema;
use App\Core\Validation\Z;

/** Notificações, sugestões de audiência e SSE (alerts.controller.ts). */
class AlertsController extends Controller
{
    public function __construct(private AlertsInboxService $svc, private EventStream $stream) {}

    /** Ações em massa valem para a aba aberta: categoria, importantes ou todas. */
    private static function bulkBody(): Schema
    {
        return Z::object(['category' => Z::enum(Enums::ALERT_CATEGORIES)->optional(), 'important' => Z::boolean()->optional()]);
    }

    private static function voteBody(): Schema
    {
        return Z::object(['vote' => Z::enum(CourtHearings::HEARING_SUGGESTION_VOTES)]);
    }

    public function list()
    {
        return $this->svc->list($this->query(Activities::alertListQuery()));
    }

    public function detail(string $id)
    {
        return $this->svc->own($id);
    }

    public function counts()
    {
        return $this->svc->counts();
    }

    #[AllowReadOnly]
    #[HttpCode(200)]
    public function readAll()
    {
        return $this->svc->readAll($this->body(self::bulkBody()));
    }

    #[AllowReadOnly]
    #[HttpCode(200)]
    public function unreadAll()
    {
        return $this->svc->unreadAll($this->body(self::bulkBody()));
    }

    #[AllowReadOnly]
    #[HttpCode(200)]
    public function read(string $id)
    {
        return $this->svc->read($id, $this->body(Z::object(['createdAt' => Z::string()->datetime()->optional()])->default([])));
    }

    #[AllowReadOnly]
    #[HttpCode(200)]
    public function unread(string $id)
    {
        return $this->svc->unread($id);
    }

    #[AllowReadOnly]
    #[HttpCode(200)]
    public function handledSuggestion(string $id, string $movementId)
    {
        return $this->svc->handledSuggestion($id, $movementId);
    }

    #[AllowReadOnly]
    #[HttpCode(200)]
    public function suggestionFeedback(string $id, string $movementId)
    {
        return $this->svc->suggestionFeedback($id, $movementId, $this->body(self::voteBody())['vote']);
    }

    #[AllowReadOnly]
    #[HttpCode(200)]
    public function removeSuggestionFeedback(string $id, string $movementId)
    {
        return $this->svc->removeSuggestionFeedback($id, $movementId);
    }

    public function matterSuggestions(string $id)
    {
        return $this->svc->matterSuggestions($id);
    }

    #[AllowReadOnly]
    #[HttpCode(200)]
    public function matterSuggestionFeedback(string $id, string $movementId)
    {
        return $this->svc->matterSuggestionFeedback($id, $movementId, $this->body(self::voteBody())['vote']);
    }

    #[AllowReadOnly]
    #[HttpCode(200)]
    public function removeMatterSuggestionFeedback(string $id, string $movementId)
    {
        return $this->svc->removeMatterSuggestionFeedback($id, $movementId);
    }

    #[AllowReadOnly]
    public function important(string $id)
    {
        return $this->svc->important($id, $this->body(Activities::alertImportant())['important']);
    }

    /** SSE do usuário: alertas e eventos em tempo real, heartbeat a cada 25s. */
    public function stream()
    {
        return $this->stream->response();
    }
}
