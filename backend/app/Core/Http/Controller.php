<?php

namespace App\Core\Http;

use App\Core\Errors\Errors;
use App\Core\Http\Attributes\HttpCode;
use App\Core\Validation\Schema;
use App\Core\Validation\ZodError;
use Illuminate\Http\JsonResponse;
use Illuminate\Http\Request;
use Illuminate\Routing\Controller as BaseController;
use ReflectionMethod;
use Symfony\Component\HttpFoundation\Response;

/**
 * Base dos controllers de módulo. O retorno do método vira a resposta JSON com o status padrão do contrato
 * (POST 201, demais 200, ou o `#[HttpCode]` da rota); uma Response devolvida segue como está.
 */
abstract class Controller extends BaseController
{
    public const JSON_FLAGS = JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES;

    public function callAction($method, $parameters)
    {
        $result = $this->{$method}(...array_values($parameters));
        if ($result instanceof Response) {
            return $result;
        }
        $attribute = (new ReflectionMethod($this, $method))->getAttributes(HttpCode::class)[0] ?? null;
        $status = $attribute?->newInstance()->status ?? (request()->isMethod('POST') ? 201 : 200);
        if ($result === null || $status === 204) {
            return new Response('', $status);
        }

        return new JsonResponse($result, $status, [], self::JSON_FLAGS);
    }

    /** Corpo validado e normalizado pelo esquema (equivale a `@Body(zp(schema))`). */
    protected function body(Schema $schema, ?Request $request = null): mixed
    {
        $request ??= request();
        // Corpo JSON com `{}` e `[]` distintos, como o zod do original os recebe (ver `JsonShape`).
        $json = $request->attributes->get('orvya.json');

        return self::validated($schema, $json ?? self::rawBody($request) ?? []);
    }

    /** Query string validada e normalizada pelo esquema (equivale a `@Query(zp(schema))`). */
    protected function query(Schema $schema, ?Request $request = null): mixed
    {
        return self::validated($schema, ($request ?? request())->query->all());
    }

    /** Valida um valor avulso, como um parâmetro de rota. */
    protected function param(Schema $schema, mixed $value): mixed
    {
        return self::validated($schema, $value);
    }

    public static function validated(Schema $schema, mixed $value): mixed
    {
        $result = $schema->safeParse($value ?? []);
        if ($result['success']) {
            return $result['data'];
        }
        /** @var ZodError $error */
        $error = $result['error'];

        throw Errors::validation($error->fieldErrors());
    }

    /** Corpo já interpretado pelo middleware (JSON, formulário ou campos de multipart). */
    public static function rawBody(Request $request): mixed
    {
        return $request->attributes->get('orvya.body', $request->request->all());
    }

    /** `FileInterceptor($field)`: um arquivo nesse campo; arquivo em outro campo, ou um segundo, responde 400 "Unexpected field". */
    protected function uploaded(string $field = 'file', ?int $maxBytes = null, ?int $maxFiles = null): ?UploadFile
    {
        UploadFile::expect(request(), [$field => 1], $maxFiles);

        return UploadFile::from(request(), $field, $maxBytes);
    }
}
