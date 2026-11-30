<?php

use App\Modules\Alerts\AlertsController as A;
use App\Modules\Alerts\RealtimeController;
use Illuminate\Support\Facades\Route;

Route::get('alerts', [A::class, 'list']);
Route::get('alerts/counts', [A::class, 'counts']);
Route::get('alerts/{id}', [A::class, 'detail']);
Route::post('alerts/read-all', [A::class, 'readAll']);
Route::post('alerts/unread-all', [A::class, 'unreadAll']);
Route::post('alerts/{id}/read', [A::class, 'read']);
Route::post('alerts/{id}/unread', [A::class, 'unread']);
Route::post('alerts/{id}/hearing-suggestions/{movementId}/handled', [A::class, 'handledSuggestion']);
Route::post('alerts/{id}/hearing-suggestions/{movementId}/feedback', [A::class, 'suggestionFeedback']);
Route::delete('alerts/{id}/hearing-suggestions/{movementId}/feedback', [A::class, 'removeSuggestionFeedback']);
Route::get('matters/{id}/hearing-suggestions', [A::class, 'matterSuggestions']);
Route::post('matters/{id}/hearing-suggestions/{movementId}/feedback', [A::class, 'matterSuggestionFeedback']);
Route::delete('matters/{id}/hearing-suggestions/{movementId}/feedback', [A::class, 'removeMatterSuggestionFeedback']);
Route::patch('alerts/{id}/important', [A::class, 'important']);
Route::get('events/stream', [A::class, 'stream']);
// Serviço de tempo real (services/realtime): rotas internas, com token, fora do contrato público (REV-001).
Route::get('events/authorize', [RealtimeController::class, 'authorize']);
Route::post('internal/realtime/check', [RealtimeController::class, 'check']);
