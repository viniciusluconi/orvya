<?php

namespace App\Core\Context;

/** Contexto da requisição ou do job: usuário, escritório ativo, vínculo e dados para auditoria. */
final class RequestCtx
{
    public ?string $userId = null;

    public ?string $userName = null;

    public ?string $platformRole = null;

    /** @var list<string>|null */
    public ?array $platformAreas = null;

    public ?bool $isPrimarySuperAdmin = null;

    public ?string $sessionId = null;

    public ?string $tenantId = null;

    public ?MemberCtx $member = null;

    public ?string $impersonatedBy = null;

    public ?string $impersonationMode = null;

    public ?string $portalContactId = null;

    public bool $databaseMaintenanceRead = false;

    public ?string $csrfToken = null;

    public function __construct(
        public string $requestId,
        public ?string $ip = null,
        public ?string $userAgent = null,
    ) {}
}
