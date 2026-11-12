<?php

namespace Tests\Feature;

use App\Core\Services\SettingsService;
use App\Core\Services\SmsMaisService;
use App\Core\Support\Crypto;
use Illuminate\Http\Client\Request;
use Illuminate\Support\Facades\DB as Database;
use Illuminate\Support\Facades\Http;

/**
 * SMS+ nos testes: a API (smsmais.com) é simulada pelo Http::fake e a configuração global fica dentro de uma transação
 * desfeita no tearDown, para que nenhum outro teste encontre a confirmação do celular ligada.
 */
trait SmsMaisFixtures
{
    private const SMS_API_TOKEN = 'sbx_token-de-teste-do-sms-mais';

    private const SMS_WEBHOOK_TOKEN = 'webhook-token-de-teste-0123456789';

    private bool $smsTransaction = false;

    private int $smsSendStatus = 200;

    /** @var array<mixed> */
    private array $smsSendBody = [['id' => 'smsmais-1', 'status' => 'queued']];

    /** Começa a transação que isola a configuração global do SMS+ (desfeita em encerrarSms). */
    private function isolarSms(): void
    {
        Database::connection('admin')->beginTransaction();
        $this->smsTransaction = true;
        $this->registrarFakeSms();
    }

    /**
     * Um único stub (o Http::fake usa o primeiro que responde): simularSmsMais só troca a resposta do /send. Sozinho, sem
     * a transação, serve aos testes com outro processo (ConcorrenciaReal), que precisam ver os dados gravados.
     */
    private function registrarFakeSms(): void
    {
        Http::fake(function (Request $request) {
            if (! str_starts_with($request->url(), SmsMaisService::baseUrl())) {
                return null;
            }

            return match ((string) parse_url($request->url(), PHP_URL_PATH)) {
                '/send' => Http::response($this->smsSendBody, $this->smsSendStatus),
                '/saldo' => Http::response(['data' => ['saldo' => 12.5, 'sms_equivalente' => 125, 'preco_sms_atual' => 0.1]], 200),
                default => Http::response([], 404),
            };
        });
    }

    private function encerrarSms(): void
    {
        if ($this->smsTransaction) {
            Database::connection('admin')->rollBack();
            $this->smsTransaction = false;
        }
        app(SettingsService::class)->invalidate(SmsMaisService::SETTING_KEY, SmsMaisService::SETTING_KEY.'.lastTest', SmsMaisService::SETTING_KEY.'.lastWebhook');
    }

    /** Desliga o SMS+ gravado fora da transação (testes com outro processo). */
    private function desligarSms(): void
    {
        app(SettingsService::class)->remove(SmsMaisService::SETTING_KEY);
    }

    private function ligarSms(): void
    {
        app(SettingsService::class)->set(SmsMaisService::SETTING_KEY, [
            'enabled' => true, 'apiTokenEnc' => Crypto::encrypt(self::SMS_API_TOKEN), 'tokenLast4' => substr(self::SMS_API_TOKEN, -4),
            'webhookTokenEnc' => Crypto::encrypt(self::SMS_WEBHOOK_TOKEN), 'webhookLast4' => substr(self::SMS_WEBHOOK_TOKEN, -4),
        ]);
    }

    /** Resposta do `/send` a partir daqui (padrão: aceito e na fila); `/saldo` sempre responde o saldo de homologação. */
    private function simularSmsMais(int $sendStatus = 200, array $sendBody = [['id' => 'smsmais-1', 'status' => 'queued']]): void
    {
        $this->smsSendStatus = $sendStatus;
        $this->smsSendBody = $sendBody;
    }

    /** @return list<array{to: string, msg: string, id: string, authorization: ?string, idempotency: ?string}> */
    private function smsEnviados(): array
    {
        $sent = [];
        foreach (Http::recorded() as [$request]) {
            if ($request->method() !== 'POST' || ! str_ends_with((string) parse_url($request->url(), PHP_URL_PATH), '/send')) {
                continue;
            }
            $message = $request->data()['messages'][0];
            $sent[] = [
                'to' => $message['destinations'][0]['to'], 'msg' => $message['msg'], 'id' => $message['id'],
                'authorization' => $request->header('Authorization')[0] ?? null, 'idempotency' => $request->header('Idempotency-Key')[0] ?? null,
            ];
        }

        return $sent;
    }

    /** @return array{to: string, msg: string, id: string, authorization: ?string, idempotency: ?string} */
    private function ultimoSms(): array
    {
        $sent = $this->smsEnviados();
        $this->assertNotEmpty($sent, 'Nenhum SMS enviado');

        return $sent[count($sent) - 1];
    }

    private function codigoSms(): string
    {
        $this->assertSame(1, preg_match('/\b(\d{6})\b/', $this->ultimoSms()['msg'], $m), 'SMS sem código');

        return $m[1];
    }

    /** Celular novo a cada chamada: os limites por número não passam de um teste para outro. */
    private static function celular(): string
    {
        return '459'.str_pad((string) random_int(0, 99999999), 8, '0', STR_PAD_LEFT);
    }

    private static function outroCodigo(string $code): string
    {
        return $code === '000000' ? '111111' : '000000';
    }
}
