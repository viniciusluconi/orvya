<?php

namespace App\Core\Services;

use App\Models\InstallationState;

/** Estado da instalação. Após concluída não muda mais. */
class InstallationStateService
{
    private bool $completed = false;

    public function isCompleted(): bool
    {
        if ($this->completed) {
            return true;
        }
        $state = InstallationState::admin()->find(1);
        $this->completed = (bool) $state?->completedAt;

        return $this->completed;
    }

    public function markCompleted(): void
    {
        $this->completed = true;
    }
}
