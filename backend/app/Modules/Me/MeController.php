<?php

namespace App\Modules\Me;

use App\Core\Http\Attributes\AllowReadOnly;
use App\Core\Http\Attributes\HttpCode;
use App\Core\Http\Attributes\NoTenant;
use App\Core\Http\Controller;
use App\Core\Http\UploadFile;
use App\Core\Shared\Schemas\Auth as AuthSchemas;
use App\Modules\Alerts\PushService;
use App\Modules\Office\Schemas;
use Illuminate\Http\Request;
use Symfony\Component\HttpKernel\Exception\HttpException;

/**
 * Meu perfil (Identificação, Notificações, Agenda) e os aparelhos do push do app do iPhone. Senha e sessões ficam em
 * /auth/password e /auth/sessions. Sessão do portal recebe 404 (AuthGuard).
 */
#[NoTenant]
#[AllowReadOnly]
class MeController extends Controller
{
    use StreamsPhoto;

    private const PHOTO_MAX_BYTES = 5 * 1024 * 1024;

    public function __construct(private MeService $me, private PushService $push) {}

    public function profile()
    {
        return $this->me->profile();
    }

    public function updateProfile()
    {
        return $this->me->updateProfile($this->body(Schemas::profile()));
    }

    public function putPhoto(Request $request)
    {
        return $this->me->setPhoto($this->uploaded('file', self::PHOTO_MAX_BYTES) ?? $this->multipartDePut($request));
    }

    /** O PHP só preenche `$_FILES` em POST; em PUT o corpo multipart é interpretado com `request_parse_body` (PHP 8.4). */
    private function multipartDePut(Request $request): ?UploadFile
    {
        if (! str_contains((string) $request->header('Content-Type'), 'multipart/form-data')) {
            return null;
        }
        try {
            [, $files] = request_parse_body();
        } catch (\Throwable) {
            return null;
        }
        $file = $files['file'] ?? null;
        if (! is_array($file) || ($file['error'] ?? 1) !== UPLOAD_ERR_OK) {
            return null;
        }
        if ((int) $file['size'] > self::PHOTO_MAX_BYTES) {
            throw new HttpException(413, 'File too large');
        }

        return new UploadFile((string) file_get_contents($file['tmp_name']), (string) $file['name'], (string) $file['type'], (int) $file['size']);
    }

    /** Alias POST (uploads multipart do cliente web usam POST). */
    #[HttpCode(200)]
    public function postPhoto()
    {
        return $this->me->setPhoto($this->uploaded('file', self::PHOTO_MAX_BYTES));
    }

    #[HttpCode(204)]
    public function removePhoto()
    {
        $this->me->removePhoto();
    }

    public function photo()
    {
        return $this->photoResponse($this->me->photo());
    }

    public function preferences()
    {
        return $this->me->preferencesForClient();
    }

    public function privacy()
    {
        return $this->me->privacy();
    }

    /** Objetivo da configuração inicial (`/boas-vindas`). */
    #[HttpCode(204)]
    public function signupGoal()
    {
        $this->me->setSignupGoal($this->body(AuthSchemas::signupGoal())['goal']);
    }

    public function updatePrivacy()
    {
        return $this->me->updatePrivacy($this->body(Schemas::privacy())['adMeasurementOptOut']);
    }

    public function updatePreferences()
    {
        return $this->me->updatePreferences($this->body(Schemas::preferences()));
    }

    public function ical()
    {
        return $this->me->icalUrlGet();
    }

    #[HttpCode(200)]
    public function rotate()
    {
        return $this->me->rotateIcal();
    }

    #[HttpCode(204)]
    public function registerDevice()
    {
        $this->push->registerDevice($this->body(Schemas::pushDevice()));
    }

    #[HttpCode(204)]
    public function removeAndroidDevice()
    {
        $this->push->removeAndroidDevice();
    }

    #[HttpCode(204)]
    public function removeDevice(string $token)
    {
        $this->push->removeDevice($token);
    }
}
