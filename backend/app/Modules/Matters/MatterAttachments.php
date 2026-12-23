<?php

namespace App\Modules\Matters;

use App\Core\Context\Ctx;
use App\Core\Errors\Errors;
use App\Core\Services\AuditService;
use App\Core\Shared\Permissions;
use App\Core\Support\Js;
use App\Models\Matter;

/** Apensos: vincula e desvincula o processo filho ao pai, barrando ciclos. */
class MatterAttachments
{
    public function __construct(
        private AuditService $audit,
        private MatterAccess $access,
        private MatterDetail $details,
    ) {}

    public function attach(string $parentId, string $childId): array
    {
        if ($parentId === $childId) {
            throw Errors::rule('MATTER_ATTACH_SELF', 'Um processo não pode ser apensado a ele mesmo.');
        }
        $this->access->getEditable($parentId);
        $child = $this->access->getVisible($childId);
        if (! Permissions::canEditRecord(Ctx::member(), $child)) {
            throw Errors::forbidden();
        }
        // Evita ciclos: o "pai" não pode estar abaixo do "filho".
        $cursor = $parentId;
        for ($i = 0; $cursor && $i < 50; $i++) {
            if ($cursor === $childId) {
                throw Errors::rule('MATTER_ATTACH_CYCLE', 'Este processo já está apensado a este.');
            }
            $cursor = Matter::query()->where('id', $cursor)->first(['parentMatterId'])?->parentMatterId;
        }
        MatterRows::updateMatter($childId, ['parentMatterId' => $parentId]);
        $this->audit->log(['action' => 'matter.attach', 'entity' => 'Matter', 'entityId' => $childId, 'before' => ['parentMatterId' => $child->parentMatterId], 'after' => ['parentMatterId' => $parentId]]);

        return $this->details->get($parentId);
    }

    public function detach(string $id): array
    {
        $m = $this->access->getEditable($id);
        if (! Js::truthy($m->parentMatterId)) {
            throw Errors::rule('MATTER_NOT_ATTACHED', 'Este processo não está apensado a outro.');
        }
        MatterRows::updateMatter($id, ['parentMatterId' => null]);
        $this->audit->log(['action' => 'matter.detach', 'entity' => 'Matter', 'entityId' => $id, 'before' => ['parentMatterId' => $m->parentMatterId], 'after' => ['parentMatterId' => null]]);

        return $this->details->get($id);
    }
}
