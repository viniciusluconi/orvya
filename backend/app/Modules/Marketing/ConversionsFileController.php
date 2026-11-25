<?php

namespace App\Modules\Marketing;

use App\Core\Http\Attributes\PublicRoute;
use App\Core\Http\Controller;
use App\Core\Http\Http;
use App\Core\Services\RateLimitService;
use Illuminate\Http\Request;

/**
 * Arquivo da importação programada de conversões offline: o Google Ads e a Microsoft Ads buscam o endereço HTTPS com o
 * usuário e a senha configurados em Super Admin › Integrações › Conversões de anúncios. Destino desligado (ou o Google
 * no modo Data Manager API, para a mesma conversão não sair por dois caminhos) ou credencial errada: 404 ou 401, sem
 * dizer qual. `?amostra=1`: o mesmo arquivo com uma linha de exemplo, sem ler nem marcar a fila (para conferir o formato).
 * `?evento=cadastro` (só Google): o arquivo de uma ação, no formato da conexão HTTPS da Central de dados (uma conexão
 * por ação de conversão); evento desconhecido ou fora do envio: 404.
 *
 * Limite por IP: as falhas de senha contam à parte (30 por hora) para o Google, que busca o endereço várias vezes ao
 * configurar cada conexão, não esbarrar no limite das buscas válidas (240 por hora).
 */
#[PublicRoute]
class ConversionsFileController extends Controller
{
    public function __construct(private ConversionsService $conversions, private ConversionSettings $settings, private RateLimitService $rate) {}

    public function file(Request $request, string $file)
    {
        $destination = $file === 'google-ads.csv' ? 'GOOGLE_ADS' : 'MICROSOFT_ADS';
        $this->rate->hit('conversions-file:ip:'.$request->ip(), 240, 3600);
        if (! $this->settings->fileEnabled($destination)) {
            abort(404);
        }
        if (! $this->settings->fileAuthorized($destination, $request->getUser(), $request->getPassword())) {
            $this->rate->hit('conversions-file-auth:ip:'.$request->ip(), 30, 3600);

            return response('Autenticação necessária.', 401, ['WWW-Authenticate' => 'Basic realm="Orvya"', 'Cache-Control' => 'no-store']);
        }
        $event = $request->query('evento');
        if ($event !== null && ($destination !== 'GOOGLE_ADS' || ! is_string($event) || ! in_array($event, $this->settings->events($destination), true))) {
            abort(404);
        }

        $response = Http::sendFile($this->conversions->file($destination, null, $request->query('amostra') === '1', $event), $file, Http::CSV);
        $response->headers->set('Cache-Control', 'no-store');

        return $response;
    }
}
