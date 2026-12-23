<?php

namespace App\Modules\Billing;

use App\Core\Errors\Errors;
use App\Core\Http\Attributes\HttpCode;
use App\Core\Http\Attributes\RequireOffice;
use App\Core\Http\Attributes\RequirePlanFunction;
use App\Core\Http\Controller;
use App\Core\Http\UploadFile;
use Illuminate\Http\Request;
use Illuminate\Http\UploadedFile;
use Symfony\Component\HttpKernel\Exception\HttpException;

/** Despesas e adiantamentos (billing.controller.ts). */
#[RequireOffice('honoraries.access')]
#[RequirePlanFunction('billing')]
class ExpensesController extends Controller
{
    private const MAX_FILE = 25 * 1024 * 1024;

    public function __construct(private BillingService $billing) {}

    /**
     * Todos os arquivos do envio, com o campo de origem, como o AnyFilesInterceptor.
     *
     * @return list<array{fieldname: string, file: UploadFile}>
     */
    private static function uploads(Request $request, int $maxFiles): array
    {
        $found = [];
        $walk = static function (array $files, string $prefix) use (&$walk, &$found) {
            foreach ($files as $key => $value) {
                $name = $prefix === '' ? (string) $key : "{$prefix}[$key]";
                if ($value instanceof UploadedFile) {
                    $found[] = [$name, $value];
                } elseif (is_array($value)) {
                    $walk($value, $name);
                }
            }
        };
        $walk($request->allFiles(), '');
        if (count($found) > $maxFiles) {
            throw Errors::field('files', "Envie até $maxFiles arquivos por vez.");
        }

        return array_map(static fn (array $f) => ['fieldname' => $f[0], 'file' => self::wrap($f[1])], $found);
    }

    /** Mesmas respostas de `UploadFile` para envio inválido (400) ou acima do limite por arquivo (413). */
    private static function wrap(UploadedFile $file): UploadFile
    {
        if (! $file->isValid()) {
            throw new HttpException(in_array($file->getError(), [UPLOAD_ERR_INI_SIZE, UPLOAD_ERR_FORM_SIZE], true) ? 413 : 400, 'Upload inválido');
        }
        $size = (int) $file->getSize();
        if ($size > self::MAX_FILE) {
            throw new HttpException(413, 'File too large');
        }

        return new UploadFile((string) file_get_contents($file->getRealPath()), $file->getClientOriginalName(), (string) $file->getClientMimeType(), $size);
    }

    /** ParseIntPipe: número inteiro, ou 400. */
    private static function intParam(string $value): int
    {
        if (! preg_match('/^-?\d+$/D', $value)) {
            throw new HttpException(400, 'Validation failed (numeric string is expected)');
        }

        return (int) $value;
    }

    /** O anexo pela identidade, que não muda quando a lista muda, ou pela posição, dos apps antigos. */
    private static function attachmentRef(string $value): string|int
    {
        return preg_match('/^[a-f0-9]{64}$/D', $value) ? $value : self::intParam($value);
    }

    /** `?id=`: o anexo que a pessoa viu na posição. */
    private static function expectedAttachment(): ?string
    {
        $id = request()->query->all()['id'] ?? null;

        return is_string($id) && $id !== '' ? $id : null;
    }

    public function list()
    {
        return $this->billing->listExpenses($this->query(Schemas::billingListQuery()));
    }

    public function get(string $id)
    {
        return $this->billing->getExpense($id);
    }

    /** JSON ou multipart (campo `data` com o JSON + arquivos `files.<linha>`). */
    public function create(Request $request)
    {
        $files = self::uploads($request, 30);
        $body = self::rawBody($request);
        $payload = $body;
        if (is_array($body) && is_string($body['data'] ?? null)) {
            $payload = json_decode($body['data'], true, 512, JSON_BIGINT_AS_STRING);
            if (json_last_error() !== JSON_ERROR_NONE) {
                throw Errors::field('data', 'Dados inválidos');
            }
        }

        return $this->billing->createExpenses(self::validated(Schemas::expenseCreateSchema(), $payload), $files);
    }

    public function update(string $id)
    {
        return $this->billing->updateExpense($id, $this->body(Schemas::expenseUpdateSchema()));
    }

    #[HttpCode(204)]
    public function remove(string $id)
    {
        $this->billing->deleteExpense($id);
    }

    public function addAttachments(Request $request, string $id)
    {
        return $this->billing->addAttachments($id, array_column(self::uploads($request, 20), 'file'));
    }

    public function download(string $id, string $index)
    {
        return $this->billing->downloadAttachment($id, self::expectedAttachment() ?? self::attachmentRef($index));
    }

    public function removeAttachment(string $id, string $index)
    {
        return $this->billing->removeAttachment($id, self::attachmentRef($index), self::expectedAttachment());
    }
}
