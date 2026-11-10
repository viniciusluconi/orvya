<?php

namespace App\Modules\Signatures;

use App\Core\Errors\Errors;
use App\Core\Http\Attributes\HttpCode;
use App\Core\Http\Controller;
use App\Core\Http\Http;
use App\Core\Http\UploadFile;
use App\Core\Shared\Schemas\Signatures as Schemas;
use App\Core\Shared\Signatures as S;
use App\Core\Shared\Uploads;
use App\Core\Support\Js;
use App\Models\SignatureIdPhoto;
use App\Modules\Documents\DocumentsService;
use App\Modules\Documents\Files;
use Symfony\Component\HttpFoundation\Response;
use Throwable;

/** Envelopes do escritório (signatures.controller.ts › SignaturesController). */
class SignaturesController extends Controller
{
    public function __construct(
        private SignaturesService $service,
        private SignatureSealService $seals,
        private DocumentsService $documents,
    ) {}

    /** @param array{bytes: string, name: string} $f */
    public static function pdf(array $f, bool $inline = false, string $mime = 'application/pdf'): Response
    {
        if ($inline) {
            $response = new Response($f['bytes'], 200, ['Content-Type' => $mime, 'Content-Disposition' => "inline; filename*=UTF-8''".rawurlencode($f['name'])]);
        } else {
            $response = Http::sendFile($f['bytes'], $f['name'], Files::safeContentType($mime));
            $response->headers->set('Content-Security-Policy', 'sandbox');
        }
        $response->headers->set('Cache-Control', 'private, no-store');
        $response->headers->set('Referrer-Policy', 'no-referrer');

        return $response;
    }

    /** Posição do documento no envelope (`?position=`); sem ela, o primeiro. */
    public static function documentPosition(mixed $value): int
    {
        if (is_array($value)) {
            throw Errors::notFound();
        }
        $position = Js::number($value ?? 0);
        if (is_float($position) && (is_nan($position) || floor($position) !== $position)) {
            throw Errors::notFound();
        }
        $position = (int) $position;
        if ($position < 0 || $position >= S::MAX_DOCUMENTS) {
            throw Errors::notFound();
        }

        return $position;
    }

    public function list()
    {
        return $this->service->list($this->query(Schemas::listQuery()));
    }

    public function create()
    {
        return $this->service->create($this->body(Schemas::create()), request()->header('idempotency-key'));
    }

    public function upload()
    {
        $request = request();
        $key = $request->header('idempotency-key');
        UploadFile::expect($request, ['files' => S::MAX_DOCUMENTS, 'file' => 1]); // FileFieldsInterceptor, antes do handler
        $this->service->assertFeature();
        $single = UploadFile::from($request, 'file', S::MAX_BYTES);
        $files = [...UploadFile::many($request, 'files', S::MAX_BYTES, S::MAX_DOCUMENTS), ...($single ? [$single] : [])];
        if ($files === [] || array_filter($files, static fn ($f) => ! preg_match('/\.(pdf|docx)$/iD', $f->originalname)) !== []) {
            throw Errors::field('file', 'Selecione um PDF ou DOCX.');
        }
        if (array_sum(array_map(static fn ($f) => $f->size, $files)) > Uploads::UPLOAD_MAX_TOTAL_BYTES) {
            throw Errors::field('file', Uploads::UPLOAD_TOO_LARGE_MESSAGE);
        }
        // Valida o envelope inteiro antes de criar os documentos de origem.
        $body = self::rawBody($request);
        $raw = $body['envelope'] ?? '{}';
        try {
            $draft = is_string($raw) ? json_decode($raw, true, 512, JSON_THROW_ON_ERROR) : throw new \JsonException;
        } catch (\JsonException) {
            throw Errors::field('envelope', 'Dados do envelope inválidos.');
        }
        $input = self::validated(Schemas::upload(), $draft);
        $sources = $input['sources'] ?? array_map(static fn ($upload) => ['upload' => $upload], array_keys($files));
        unset($input['sources']);
        $uploads = array_values(array_map(static fn ($s) => $s['upload'], array_filter($sources, static fn ($s) => array_key_exists('upload', $s))));
        if (count($sources) > S::MAX_DOCUMENTS) {
            throw Errors::field('file', 'Envie no máximo '.S::MAX_DOCUMENTS.' documentos por envelope.');
        }
        if (count($uploads) !== count($files) || count(array_unique($uploads)) !== count($files) || array_filter($uploads, static fn ($i) => $i >= count($files)) !== []) {
            throw Errors::field('envelope', 'Dados do envelope inválidos.');
        }
        $requestPayload = [
            ...$input,
            'sources' => $sources,
            'files' => array_map(static fn ($f) => ['fileName' => $f->originalname, 'sha256' => Evidence::sha256($f->buffer)], $files),
        ];
        if (Js::truthy($key)) {
            $previous = $this->service->replayCreate($key, $requestPayload);
            if ($previous) {
                return $previous;
            }
        }
        $docs = $this->documents->createFiles($files, [
            'description' => S::UPLOAD_DESCRIPTION,
            'matterId' => $input['matterId'] ?? null,
            'consultationId' => null,
            'contactId' => null,
            'responsibleId' => null,
            'shareWithClient' => false,
        ]);
        $documentIds = array_map(static fn ($s) => array_key_exists('upload', $s) ? $docs[$s['upload']]['id'] : $s['documentId'], $sources);
        try {
            $envelope = $this->service->create([...$input, 'documentIds' => $documentIds], $key, $requestPayload);
            // No replay, as vias originais já pertencem aos documentos do primeiro envelope confirmado.
            if (! in_array($docs[0]['id'], array_column($envelope['documents'], 'documentId'), true)) {
                foreach ($docs as $doc) {
                    $this->documents->remove($doc['id']);
                }
            }

            return $envelope;
        } catch (Throwable $e) {
            // Uma falha posterior ao commit não pode apagar os documentos do envelope confirmado.
            foreach ($docs as $doc) {
                if (! $this->service->hasEnvelopeForDocument($doc['id'])) {
                    $this->documents->remove($doc['id']);
                }
            }
            throw $e;
        }
    }

    public function batch()
    {
        $input = $this->body(Schemas::batch());
        $succeeded = 0;
        $failed = [];
        foreach (array_values(array_unique($input['ids'])) as $id) {
            try {
                match ($input['action']) {
                    'CANCEL' => $this->service->cancel($id, $input['reason']),
                    'DELETE' => $this->service->remove($id),
                    'SEND' => $this->service->send($id),
                    'RETRY_SEAL' => $this->seals->retry($id),
                    default => $this->resendAll($id),
                };
                $succeeded++;
            } catch (Throwable $e) {
                $failed[] = ['id' => $id, 'message' => $e->getMessage()];
            }
        }

        return ['succeeded' => $succeeded, 'failed' => $failed];
    }

    private function resendAll(string $id): void
    {
        $envelope = $this->service->get($id);
        $recipients = array_filter($envelope['signers'], static fn ($s) => $s['delivery'] === 'EMAIL' && in_array($s['status'], ['INVITED', 'VIEWED'], true));
        if ($recipients === []) {
            throw Errors::rule('SIGNATURE_LINK', 'Este envelope não possui convites por e-mail disponíveis para reenvio.');
        }
        foreach ($recipients as $signer) {
            $this->service->resend($id, $signer['id']);
        }
    }

    public function get(string $id)
    {
        return $this->service->get($id);
    }

    public function update(string $id)
    {
        return $this->service->update($id, $this->body(Schemas::update()));
    }

    public function fields(string $id)
    {
        return $this->service->fields($id, $this->body(Schemas::fields()));
    }

    public function send(string $id)
    {
        return $this->service->send($id);
    }

    public function cancel(string $id)
    {
        return $this->service->cancel($id, $this->body(Schemas::cancel())['reason']);
    }

    public function remove(string $id)
    {
        return $this->service->remove($id);
    }

    public function retry(string $id)
    {
        return $this->seals->retry($id);
    }

    #[HttpCode(200)]
    public function link(string $id, string $signerId)
    {
        return $this->service->link($id, $signerId);
    }

    public function resend(string $id, string $signerId)
    {
        return $this->service->resend($id, $signerId);
    }

    public function prepared(string $id)
    {
        return self::pdf($this->service->file($id, 'PRESENTED'), true);
    }

    public function file(string $id, string $kind)
    {
        $f = $this->service->file($id, strtoupper($kind), self::documentPosition(request()->query('position')));

        return self::pdf($f, false, $f['mime']);
    }

    public function photo(string $id, string $signerId, string $side)
    {
        $this->service->find($id, true);
        if ($side !== 'FRONT' && $side !== 'BACK') {
            throw Errors::notFound();
        }
        $p = SignatureIdPhoto::query()->where(['envelopeId' => $id, 'signerId' => $signerId, 'side' => $side])->first();
        if (! $p) {
            throw Errors::notFound();
        }

        return self::pdf([
            'bytes' => $this->service->storage->getBuffer($p->storageKey),
            'name' => 'documento-'.strtolower($side).'.'.($p->mimeType === 'image/png' ? 'png' : 'jpg'),
        ], false, $p->mimeType);
    }
}
