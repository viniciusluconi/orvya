<?php

namespace App\Modules\SearchApi;

use App\Core\Http\Attributes\HttpCode;
use App\Core\Http\Attributes\RequirePlatform;
use App\Core\Http\Attributes\RequirePlatformAreas;
use App\Core\Http\Controller;

/** Painel API Buscas (search-api.controller.ts). */
#[RequirePlatformAreas('OPERATIONS')]
class SearchApiController extends Controller
{
    public function __construct(private SearchApiService $service) {}

    #[RequirePlatform('platform.read')]
    #[RequirePlatformAreas('PLATFORM')]
    public function availability()
    {
        return $this->service->availability();
    }

    #[RequirePlatform('platform.read')]
    public function overview()
    {
        return $this->service->overview($this->query(Schemas::query())['period']);
    }

    #[RequirePlatform('platform.read')]
    public function board()
    {
        return $this->service->board($this->query(Schemas::query())['period']);
    }

    #[RequirePlatform('platform.read')]
    public function egress()
    {
        return $this->service->egress();
    }

    #[RequirePlatform('platform.read')]
    public function jobStatus(string $id)
    {
        return $this->service->jobStatus($id);
    }

    #[RequirePlatform('platform.read')]
    public function coverage()
    {
        return $this->service->coverage();
    }

    #[RequirePlatform('platform.read')]
    public function credentials()
    {
        return $this->service->credentials();
    }

    #[RequirePlatform('platform.read')]
    public function captcha()
    {
        return $this->service->captcha($this->query(Schemas::query())['period']);
    }

    #[RequirePlatform('platform.read')]
    public function solves()
    {
        $q = $this->query(Schemas::query());

        return $this->service->captchaSolves($q['page'], $q['pageSize']);
    }

    #[RequirePlatform('platform.write')]
    public function saveCaptcha()
    {
        return $this->service->saveCaptcha($this->body(Schemas::captchaSettingsSchema()));
    }

    #[RequirePlatform('platform.write')]
    #[HttpCode(200)]
    public function testCaptcha()
    {
        return $this->service->testCaptcha();
    }

    #[RequirePlatform('platform.write')]
    public function clearCaptcha()
    {
        return $this->service->clearCaptcha();
    }

    #[RequirePlatform('platform.read')]
    public function trts()
    {
        return $this->service->trts($this->query(Schemas::query())['period']);
    }

    #[RequirePlatform('platform.write')]
    public function saveTrts()
    {
        return $this->service->saveTrts($this->body(Schemas::trtSettingsSchema()));
    }

    #[RequirePlatform('platform.read')]
    public function detail(string $slug)
    {
        return $this->service->detail($slug, $this->query(Schemas::query())['period']);
    }

    #[RequirePlatform('platform.read')]
    public function events(string $slug)
    {
        $q = $this->query(Schemas::query());

        return $this->service->events($slug, $q['page'], $q['pageSize']);
    }

    #[RequirePlatform('platform.write')]
    public function saveCourt(string $slug)
    {
        return $this->service->saveCourt($slug, $this->body(Schemas::publicCourtSettingsSchema()));
    }

    #[RequirePlatform('platform.write')]
    #[HttpCode(200)]
    public function testCourt(string $slug)
    {
        return $this->service->testCourt($slug, $this->body(Schemas::test())['grade'] ?? null);
    }

    #[RequirePlatform('platform.write')]
    public function account(string $slug)
    {
        return $this->service->account($slug, 'save', $this->body(Schemas::courtAccountSchema()));
    }

    #[RequirePlatform('platform.write')]
    public function deleteAccount(string $slug)
    {
        return $this->service->account($slug, 'delete');
    }

    #[RequirePlatform('platform.write')]
    #[HttpCode(200)]
    public function testAccount(string $slug)
    {
        return $this->service->account($slug, 'test');
    }

    #[RequirePlatform('platform.read')]
    public function source(string $kind)
    {
        return $this->service->source($this->param(Schemas::source(), $kind));
    }

    #[RequirePlatform('platform.write')]
    public function saveSource(string $kind)
    {
        $kind = $this->param(Schemas::source(), $kind);

        return $this->service->saveSource($kind, $this->body(Schemas::sourceUpdate()));
    }

    #[RequirePlatform('platform.write')]
    #[HttpCode(200)]
    public function testSource(string $kind)
    {
        return $this->service->testSource($this->param(Schemas::source(), $kind));
    }

    #[RequirePlatform('platform.write')]
    #[HttpCode(200)]
    public function restart(string $kind)
    {
        return $this->service->restart($this->param(Schemas::source(), $kind));
    }

    #[RequirePlatform('platform.write')]
    public function removeSource(string $kind)
    {
        return $this->service->removeSource($this->param(Schemas::source(), $kind));
    }

    #[RequirePlatform('platform.write')]
    #[HttpCode(202)]
    public function runDailyList()
    {
        return $this->service->dailyRun();
    }
}
