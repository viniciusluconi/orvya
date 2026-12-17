<?php

namespace App\Modules\Captain\LegalBase;

use App\Core\Http\Attributes\RequirePlatform;
use App\Core\Http\Attributes\RequirePlatformAreas;
use App\Core\Http\Controller;
use App\Core\Validation\Z;

/** Super Admin › Assistente › Base jurídica ({@see LegalBaseAdmin}). */
#[RequirePlatformAreas('CLIENTS')]
class LegalBaseController extends Controller
{
    public function __construct(private LegalBaseAdmin $admin) {}

    #[RequirePlatform('platform.read')]
    public function view()
    {
        return $this->admin->view();
    }

    #[RequirePlatform('platform.read')]
    public function sections(string $id)
    {
        return $this->admin->sections($id);
    }

    #[RequirePlatform('platform.read')]
    public function section(string $id)
    {
        return $this->admin->section($id);
    }

    #[RequirePlatform('platform.write')]
    public function preview()
    {
        return $this->admin->preview($this->uploaded('file', LegalBaseAdmin::MAX_BYTES), self::baseDate());
    }

    #[RequirePlatform('platform.write')]
    public function upload()
    {
        return $this->admin->upload($this->uploaded('file', LegalBaseAdmin::MAX_BYTES), self::baseDate());
    }

    #[RequirePlatform('platform.write')]
    public function activate(string $id)
    {
        return $this->admin->activate($id);
    }

    #[RequirePlatform('platform.write')]
    public function rollback()
    {
        return $this->admin->rollback();
    }

    #[RequirePlatform('platform.write')]
    public function saveSettings()
    {
        $n = static fn () => Z::coerceNumber('Informe um número')->int('Informe um número inteiro')->min(0, 'Mínimo 0')->max(120000, 'Máximo 120.000')->optional();

        return $this->admin->saveSettings($this->body(Z::object([
            'budget' => $n(), 'deepBudget' => $n(), 'triageBudget' => $n(), 'deepFull' => Z::boolean()->optional(),
        ])));
    }

    /** Data da base informada no envio (AAAA-MM-DD), quando o arquivo não a traz. */
    private static function baseDate(): ?string
    {
        $v = request()->input('baseDate');

        return is_string($v) && preg_match('/^\d{4}-\d{2}-\d{2}$/', $v) === 1 ? $v : null;
    }
}
