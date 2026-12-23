<?php

namespace Tests\Feature;

use App\Core\Services\SettingsService;
use App\Modules\Captain\Office\FakeOfficeLlm;
use App\Modules\Captain\Office\OfficeLlm;
use App\Modules\Captain\Office\OfficePolicy;
use Tests\ApiClient;

/** Cartões de confirmação do chat com o motor falso: pedir uma alteração, ler o cartão e responder a ele. */
trait CaptainCartoes
{
    private FakeOfficeLlm $llm;

    private function startCaptain(): void
    {
        $this->llm = new FakeOfficeLlm;
        $this->app->instance(OfficeLlm::class, $this->llm);
        config(['orvya.captain.anthropic_key' => 'sk-ant-plataforma-'.str_repeat('x', 20)]);
        $sa = $this->createSuperAdmin();
        $sa['client']->put('/superadmin/captain/offices/policy', ['enabled' => true])->assertOk();
    }

    private function stopCaptain(): void
    {
        app(SettingsService::class)->remove(OfficePolicy::KEY);
    }

    /** @return list<array{0: string, 1: array<string, mixed>}> eventos do corpo SSE, na ordem */
    private static function frames(string $body): array
    {
        $out = [];
        foreach (preg_split('/\n\n/', trim($body)) ?: [] as $frame) {
            if (preg_match('/^event: (\w+)\ndata: (.*)$/s', $frame, $m)) {
                $out[] = [$m[1], json_decode($m[2], true)];
            }
        }

        return $out;
    }

    /**
     * O Assistente pede as alterações e a resposta para nos cartões.
     *
     * @param  list<array{0: string, 1: array<string, mixed>}>  $tools
     * @return array{messageId: string, chatId: string, cards: list<array<string, mixed>>}
     */
    private function propose(ApiClient $client, array $tools, ?string $chatId = null): array
    {
        $this->llm->script = [['tools' => $tools, 'text' => 'ok']];
        $frames = self::frames((string) $client->post('/captain/chat/messages', ['content' => 'Faça isto', ...($chatId !== null ? ['chatId' => $chatId] : [])])->assertOk()->streamedContent());
        $done = array_values(array_filter($frames, static fn ($f) => $f[0] === 'done'));
        $this->assertNotSame([], $done, (string) json_encode(end($frames), JSON_UNESCAPED_UNICODE));

        return [
            'messageId' => $done[0][1]['message']['id'], 'chatId' => $done[0][1]['chat']['id'],
            'cards' => array_values(array_filter(array_map(static fn ($p) => $p['approval'] ?? null, $done[0][1]['message']['parts']))),
        ];
    }

    /** O cartão de uma alteração só. @param array<string, mixed> $input @return array{messageId: string, chatId: string, card: array<string, mixed>} */
    private function card(ApiClient $client, string $tool, array $input): array
    {
        $p = $this->propose($client, [[$tool, $input]]);
        $this->assertCount(1, $p['cards'], (string) json_encode(end($this->llm->toolResults), JSON_UNESCAPED_UNICODE));

        return $p + ['card' => $p['cards'][0]];
    }

    /** O motivo de o pedido não ter virado cartão. @param array<string, mixed> $input */
    private function refusal(ApiClient $client, string $tool, array $input): string
    {
        $p = $this->propose($client, [[$tool, $input]]);
        $this->assertSame([], $p['cards'], (string) json_encode($p['cards'], JSON_UNESCAPED_UNICODE));

        return (string) (end($this->llm->toolResults)['result']['erro'] ?? '');
    }

    /**
     * A pessoa responde aos cartões; devolve como cada um terminou.
     *
     * @param  array{messageId: string, cards: list<array<string, mixed>>}  $p
     * @return list<array<string, mixed>>
     */
    private function answer(ApiClient $client, array $p, bool $approved = true): array
    {
        $this->llm->script = [['text' => 'Pronto.']];
        $decisions = array_map(static fn ($c) => ['callId' => $c['callId'], 'approved' => $approved], $p['cards']);
        $frames = self::frames((string) $client->post("/captain/chat/messages/{$p['messageId']}/decide", ['decisions' => $decisions])->assertOk()->streamedContent());

        return array_values(array_map(static fn ($f) => $f[1]['approval'], array_filter($frames, static fn ($f) => $f[0] === 'approval')));
    }

    /** As linhas do cartão por rótulo: o valor novo, ou "antes -> depois" quando havia valor. @param array<string, mixed> $card @return array<string, ?string> */
    private static function lines(array $card): array
    {
        $out = [];
        foreach ($card['changes'] as $c) {
            $out[$c['label']] = $c['before'] !== null ? $c['before'].' -> '.$c['after'] : $c['after'];
        }

        return $out;
    }
}
