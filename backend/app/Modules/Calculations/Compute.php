<?php

namespace App\Modules\Calculations;

use App\Core\Shared\Calc\Engine\CalcError;
use App\Core\Shared\Calc\Engine\Calculate;
use App\Core\Shared\Calc\Engine\Validate;
use App\Core\Shared\Calc\Engine\ValidationFailed;
use App\Core\Shared\Calc\Presentation\Messages;
use App\Core\Support\Js;
use Closure;

/** Núcleo de POST /calculations/compute e de /{id}/run, independente de framework (compute.ts). */
final class Compute
{
    /** CalcError → formato da API: `seq` e `field` são copiados de `details` para o nível superior. @return array<string, mixed> */
    public static function toApiError(CalcError $e): array
    {
        $out = ['code' => $e->errorCode, 'message' => Messages::errorMessage($e)];
        if (array_key_exists('seq', $e->details)) {
            $out['seq'] = (int) $e->details['seq'];
        }
        if (array_key_exists('field', $e->details)) {
            $out['field'] = (string) $e->details['field'];
        }
        $out['details'] = Js::obj($e->details);

        return $out;
    }

    /**
     * @param  Closure(string, array<int, mixed>): list<object>  $query
     * @param  (Closure(): string)|null  $now  instante ISO 8601 (UTC) gravado no resultado
     * @return array{status: int, body: array<string, mixed>}
     */
    public static function compute(mixed $body, Closure $query, ?Closure $now = null): array
    {
        try {
            $input = Validate::validateInput($body); // R-080
        } catch (ValidationFailed $e) {
            return ['status' => 422, 'body' => ['errors' => array_map(self::toApiError(...), $e->errors)]];
        }
        try {
            $loaded = LoadProvider::loadProvider($query, Calculate::requiredSeries($input));
        } catch (SeriesNotLoaded $e) {
            if (isset(Sync::UNAVAILABLE_MESSAGE[$e->series])) {
                // Sem fonte, a série não vai carregar: "tente mais tarde" seria falso.
                return ['status' => 422, 'body' => ['errors' => [['code' => 'SERIES_UNAVAILABLE', 'message' => Sync::UNAVAILABLE_MESSAGE[$e->series], 'details' => ['series' => $e->series]]]]];
            }
            $message = 'A série '.Messages::seriesLabel($e->series).' ainda está sendo carregada. Tente novamente mais tarde.';

            return ['status' => 422, 'body' => ['errors' => [['code' => 'SERIES_LOADING', 'message' => $message, 'details' => ['series' => $e->series]]]]];
        }
        try {
            $result = Calculate::calculate($input, $loaded['provider']);

            return ['status' => 200, 'body' => [
                'input' => $input,
                'result' => $result,
                'computedAt' => $now !== null ? $now() : Js::isoFromMs(Js::now()),
                'indexVersions' => Js::obj($loaded['versions']),
            ]];
        } catch (CalcError $e) {
            return ['status' => 422, 'body' => ['errors' => [self::toApiError($e)]]];
        }
    }
}
