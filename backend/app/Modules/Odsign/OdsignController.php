<?php

namespace App\Modules\Odsign;

use App\Core\Context\Ctx;
use App\Core\Errors\Errors;
use App\Core\Http\Attributes\AllowReadOnly;
use App\Core\Http\Attributes\HttpCode;
use App\Core\Http\Attributes\RequireOffice;
use App\Core\Http\Controller;
use App\Core\Http\UploadFile;
use App\Core\Support\Js;
use App\Models\FeatureFlag;
use Illuminate\Http\Request;

/**
 * ODSign no escritório: conexão da conta (administradores) e envelopes (todos os membros do escritório).
 * A funcionalidade `odsign` (Super Admin › Funcionalidades) desliga o módulo para um escritório ou para todos.
 */
class OdsignController extends Controller
{
    public function __construct(private OdsignConnectionService $connections, private OdsignEnvelopesService $envelopes) {}

    /** Mesma resolução de /auth/me: exceção do escritório e, sem ela, o padrão global; sem chave, ligada. */
    private function ensureEnabled(): void
    {
        $flag = FeatureFlag::admin()->find('odsign');
        if (! $flag) {
            return;
        }
        $tenantId = Ctx::tenantId();
        $overrides = is_array($flag->tenantOverrides) ? $flag->tenantOverrides : [];
        if (! (array_key_exists($tenantId, $overrides) ? Js::truthy($overrides[$tenantId]) : $flag->enabledGlobal)) {
            throw Errors::forbidden('A integração com o ODSign está desativada para o seu escritório.', 'FEATURE_DISABLED');
        }
    }

    public function connection()
    {
        $this->ensureEnabled();

        return $this->connections->status();
    }

    #[RequireOffice('admin.access')]
    #[HttpCode(200)]
    public function saveConnection()
    {
        $this->ensureEnabled();

        return $this->connections->save($this->body(Schemas::connection()));
    }

    #[RequireOffice('admin.access')]
    #[HttpCode(200)]
    public function testConnection()
    {
        $this->ensureEnabled();

        return $this->connections->test();
    }

    #[RequireOffice('admin.access')]
    #[HttpCode(200)]
    public function rotateWebhook()
    {
        $this->ensureEnabled();

        return $this->connections->rotateWebhookUrl();
    }

    #[RequireOffice('admin.access')]
    #[HttpCode(204)]
    public function disconnect()
    {
        $this->ensureEnabled();
        $this->connections->disconnect();
    }

    public function list()
    {
        $this->ensureEnabled();

        return $this->envelopes->list($this->query(Schemas::listQuery()));
    }

    public function export()
    {
        $this->ensureEnabled();

        return $this->envelopes->exportCsv($this->query(Schemas::listQuery()));
    }

    public function counts()
    {
        $this->ensureEnabled();

        return $this->envelopes->counts();
    }

    /** Conferência com o ODSign sob demanda (botão Atualizar da lista). Só espelha: vale também em modo leitura. */
    #[AllowReadOnly]
    #[HttpCode(200)]
    public function sync()
    {
        $this->ensureEnabled();

        return $this->envelopes->sync();
    }

    /**
     * Multipart: `payload` (JSON do envelope, ver `Schemas::envelope`) e `files[]` (de 0 a 10 arquivos; os demais
     * documentos podem vir do Orvya, em `payload.documents`).
     */
    public function create(Request $request)
    {
        $this->ensureEnabled();
        UploadFile::expect($request, ['files' => OdsignCatalog::FILES_MAX]);
        $raw = $request->request->get('payload');
        $payload = is_string($raw) ? json_decode($raw, true) : null;
        if (! is_array($payload)) {
            throw Errors::field('payload', 'Dados do envelope inválidos.');
        }
        $input = $this->param(Schemas::envelope(), $payload);

        return $this->envelopes->create($input, UploadFile::many($request, 'files', OdsignCatalog::FILE_MAX_BYTES, OdsignCatalog::FILES_MAX));
    }

    public function get(string $id)
    {
        $this->ensureEnabled();

        return $this->envelopes->get($id);
    }

    #[HttpCode(200)]
    public function send(string $id)
    {
        $this->ensureEnabled();

        return $this->envelopes->send($id);
    }

    #[HttpCode(200)]
    public function resend(string $id)
    {
        $this->ensureEnabled();

        return $this->envelopes->resend($id);
    }

    #[HttpCode(200)]
    public function void(string $id)
    {
        $this->ensureEnabled();

        return $this->envelopes->void($id, $this->body(Schemas::voidBody())['reason']);
    }

    public function events(string $id)
    {
        $this->ensureEnabled();

        return $this->envelopes->events($id);
    }

    public function download(string $id, string $kind)
    {
        $this->ensureEnabled();

        return $this->envelopes->download($id, $this->param(Schemas::documentKind(), $kind));
    }

    public function link(string $id)
    {
        $this->ensureEnabled();

        return $this->envelopes->link($id, $this->body(Schemas::linkBody()));
    }

    public function archive(string $id)
    {
        $this->ensureEnabled();

        return $this->envelopes->archive($id, $this->body(Schemas::archiveBody()));
    }
}
