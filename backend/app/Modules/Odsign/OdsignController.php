<?php

namespace App\Modules\Odsign;

use App\Core\Context\Ctx;
use App\Core\Errors\Errors;
use App\Core\Http\Attributes\AllowReadOnly;
use App\Core\Http\Attributes\HttpCode;
use App\Core\Http\Attributes\PublicRoute;
use App\Core\Http\Attributes\RequireOffice;
use App\Core\Http\Controller;
use App\Core\Http\UploadFile;
use App\Core\Services\FeatureAccess;
use Illuminate\Http\Request;
use Symfony\Component\HttpFoundation\RedirectResponse;

/**
 * ODSign no escritório: conexão da conta pelo "Conectar com ODSign" (administradores) e envelopes (todos os membros).
 * A funcionalidade `odsign` (Super Admin › Funcionalidades) desliga o módulo para um escritório ou para todos.
 */
class OdsignController extends Controller
{
    public function __construct(private OdsignConnectionService $connections, private OdsignEnvelopesService $envelopes) {}

    /** Mesma resolução de /auth/me (FeatureAccess): exceção do escritório; sem ela, a chave global e o plano. */
    private function ensureEnabled(): void
    {
        if (! FeatureAccess::enabled('odsign', Ctx::tenantId())) {
            throw Errors::forbidden('A integração com o ODSign está desativada para o seu escritório.', 'FEATURE_DISABLED');
        }
    }

    /** `?atualizar=1` (as configurações abertas): relê o plano no ODSign, no máximo a cada 5 min. */
    public function connection(Request $request)
    {
        $this->ensureEnabled();

        return $this->connections->status($request->query('atualizar') === '1');
    }

    /** Preferências da conexão (arquivamento automático). */
    #[RequireOffice('admin.access')]
    #[HttpCode(200)]
    public function saveConnection()
    {
        $this->ensureEnabled();

        return $this->connections->savePreferences($this->body(Schemas::connection()));
    }

    /** "Atualizar dados": relê a conta, o plano e o uso no ODSign. */
    #[RequireOffice('admin.access')]
    #[HttpCode(200)]
    public function testConnection()
    {
        $this->ensureEnabled();

        return $this->connections->refreshNow();
    }

    /** Desconecta: revoga no ODSign (se ele responder) e apaga as credenciais; envelopes, vínculos e preferências ficam. */
    #[RequireOffice('admin.access')]
    #[HttpCode(200)]
    public function disconnect()
    {
        $this->ensureEnabled();

        return $this->connections->disconnect();
    }

    /** "Conectar com ODSign": cria a tentativa e devolve o endereço da janela do ODSign. */
    #[RequireOffice('admin.access')]
    #[HttpCode(200)]
    public function oauthStart(OdsignOAuthService $oauth)
    {
        $this->ensureEnabled();

        return $oauth->start($this->body(Schemas::oauthStart()));
    }

    /**
     * Volta da janela do ODSign (redirect_uri cadastrado). Rota pública: a sessão vem do cookie (Lax) e é conferida
     * contra a tentativa. Sem COOP (`unsafe-none`), para a página de retorno ainda falar com quem abriu a janela.
     */
    #[PublicRoute]
    public function oauthCallback(Request $request, OdsignOAuthService $oauth)
    {
        $path = $oauth->callback($request->query->all());

        return new RedirectResponse(rtrim((string) config('orvya.app_url'), '/').$path, 302, [
            'Cache-Control' => 'no-store', 'Referrer-Policy' => 'no-referrer', 'Cross-Origin-Opener-Policy' => 'unsafe-none',
        ]);
    }

    public function oauthAttempt(OdsignOAuthService $oauth, string $id)
    {
        $this->ensureEnabled();

        return $oauth->attempt($id);
    }

    #[RequireOffice('admin.access')]
    #[HttpCode(200)]
    public function oauthConfirm(OdsignOAuthService $oauth, string $id)
    {
        $this->ensureEnabled();

        return $oauth->confirm($id);
    }

    #[HttpCode(200)]
    public function oauthCancel(OdsignOAuthService $oauth, string $id)
    {
        $this->ensureEnabled();

        return $oauth->cancel($id);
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

    /**
     * Exclui o envelope do Orvya (o ODSign não exclui pela API): fora de curso, direto; em curso, com `reason` no corpo,
     * o envelope é anulado no ODSign antes.
     */
    public function remove(string $id)
    {
        $this->ensureEnabled();

        return $this->envelopes->delete($id, $this->body(Schemas::deleteBody())['reason'] ?? null);
    }

    /** Volta da pasta Excluídos para as listas. */
    #[HttpCode(200)]
    public function restore(string $id)
    {
        $this->ensureEnabled();

        return $this->envelopes->restore($id);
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
