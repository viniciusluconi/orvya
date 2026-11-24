<?php

namespace App\Modules\Marketing;

use App\Models\MarketingConversion;
use Illuminate\Console\Command;
use Illuminate\Support\Carbon;
use Throwable;

/**
 * Situação da saída de conversões de anúncios: resumo por plataforma, últimos envios, falhas e pendências, e as ações
 * do Google Ads pela Data Manager API (rodar agora, testar ou validar sem gravar, prévia do corpo, reenviar falhas).
 * Nunca mostra segredos; o corpo do envio leva o e-mail e o celular só em SHA-256.
 *
 *   php artisan orvya:conversoes                 resumo e os últimos envios
 *   php artisan orvya:conversoes --erros         só as falhas (--pendentes: só a fila)
 *   php artisan orvya:conversoes --testar        validateOnly com um evento de exemplo por ação de conversão
 *   php artisan orvya:conversoes --validar       validateOnly com as pendentes reais (a fila não muda)
 *   php artisan orvya:conversoes --previa=<id>   corpo do envio de uma conversão, sem enviar
 *   php artisan orvya:conversoes --enviar        roda agora a rodada do cron (envio e consulta do processamento)
 *   php artisan orvya:conversoes --reenviar      falhas do Google de volta para a fila, com o mesmo order_id
 */
class ConversionsCommand extends Command
{
    protected $signature = 'orvya:conversoes
        {--erros : Só as falhas}
        {--pendentes : Só as pendências (na fila ou aguardando a confirmação do Google)}
        {--limite=20 : Quantas linhas mostrar}
        {--testar : Valida no Google (validateOnly) um evento de exemplo por ação de conversão configurada}
        {--validar : Valida no Google (validateOnly) as pendentes do Google Ads, sem gravar nem mudar a fila}
        {--previa= : Mostra o corpo do envio de uma conversão (pelo ID), sem enviar}
        {--enviar : Roda agora a rodada do Google Ads pela API (envio e consulta do processamento)}
        {--reenviar : Volta para a fila as falhas do Google Ads (mesmo order_id)}';

    protected $description = 'Mostra e opera a saída de conversões de anúncios (Google Ads, Meta e Microsoft Ads)';

    private const STATUS = [
        'PENDING' => 'na fila', 'SENT' => 'enviada', 'FAILED' => 'falhou', 'EXPIRED' => 'fora da janela', 'DISABLED' => 'destino desligado', 'EXCLUDED' => 'fora do envio',
    ];

    public function handle(ConversionsService $conversions, GoogleAdsConversions $google, ConversionSettings $settings): int
    {
        $limit = max(1, min(500, (int) $this->option('limite')));
        try {
            if ($id = $this->option('previa')) {
                return $this->preview((string) $id, $google, $settings);
            }
            if ($this->option('testar')) {
                $result = $google->test();
                $this->table(['Evento', 'Ação de conversão', 'Resultado'], array_map(static fn ($r) => [$r['event'], $r['action'], ($r['ok'] ? 'ok' : 'erro').': '.$r['message']], $result['results']));
                $this->line($result['ok'] ? 'Teste aceito em todas as ações (nada foi gravado no Google).' : 'Há ações com erro: corrija em Super Admin › Integrações › Conversões de anúncios.');

                return $result['ok'] ? self::SUCCESS : self::FAILURE;
            }
            if ($this->option('validar')) {
                $rows = MarketingConversion::admin()->where('destination', 'GOOGLE_ADS')->where('status', 'PENDING')->orderBy('occurredAt')->limit($limit)->get();
                if ($rows->isEmpty()) {
                    $this->line('Nenhuma conversão do Google Ads na fila. Use --testar para validar a configuração com um evento de exemplo.');

                    return self::SUCCESS;
                }
                $this->table(['ID', 'Resultado'], array_map(static fn ($r) => [$r['id'], ($r['ok'] ? 'ok' : 'erro').': '.$r['message']], $google->validateRows($rows)));

                return self::SUCCESS;
            }
            if ($this->option('enviar')) {
                $this->line((string) json_encode($google->run(), JSON_UNESCAPED_UNICODE));

                return self::SUCCESS;
            }
            if ($this->option('reenviar')) {
                $this->line($google->retryFailed().' falha(s) do Google Ads de volta para a fila.');

                return self::SUCCESS;
            }
        } catch (GoogleAdsException $e) {
            $this->error($e->getMessage());

            return self::FAILURE;
        }

        $summary = $conversions->summary();
        $this->line('Google Ads: '.($settings->enabled('GOOGLE_ADS') ? 'ligado' : 'desligado').', pelo '.($summary['googleMode'] === 'API' ? 'Data Manager API' : 'arquivo de importação programada')
            .($summary['googleMode'] === 'API' && $settings->googleApi() === null ? ' (configuração incompleta)' : '').'. Meta: '.($settings->enabled('META') ? 'ligada' : 'desligada').'. Microsoft Ads: '.($settings->enabled('MICROSOFT_ADS') ? 'ligada' : 'desligada').'.');
        $lines = [];
        foreach ($summary['byDestination'] as $destination => $statuses) {
            foreach ($statuses as $status => $n) {
                $lines[] = [$destination, $status === 'CONFIRMED' ? 'confirmadas pelo Google' : (self::STATUS[$status] ?? $status), $n];
            }
        }
        $this->table(['Plataforma', 'Situação (90 dias)', 'Quantidade'], $lines ?: [['—', 'nenhuma conversão', 0]]);
        $this->line("Na fila e já no horário: {$summary['dueNow']}. Falhas nos últimos 7 dias: {$summary['failedLastWeek']}.");

        $filter = $this->option('erros') ? 'errors' : ($this->option('pendentes') ? 'pending' : null);
        $rows = array_slice($conversions->recent($limit, $filter), 0, $limit);
        $date = static fn (?string $iso) => $iso ? Carbon::parse($iso)->setTimezone((string) config('orvya.commercial_timezone'))->format('d/m H:i') : '—';
        $this->table(['ID', 'Evento', 'Plataforma', 'Situação', 'Quando', 'Tentativas', 'Próxima', 'Resposta'], array_map(static fn (array $r) => [
            $r['id'], $r['event'], $r['destination'], ($r['confirmedAt'] ? 'confirmada' : (self::STATUS[$r['status']] ?? $r['status'])), $date($r['occurredAt']),
            $r['attempts'], $date($r['nextAttemptAt']), mb_substr((string) ($r['lastResponse'] ?? ''), 0, 90),
        ], $rows));

        return self::SUCCESS;
    }

    private function preview(string $id, GoogleAdsConversions $google, ConversionSettings $settings): int
    {
        $row = MarketingConversion::admin()->where('id', $id)->first();
        if (! $row || $row->destination !== 'GOOGLE_ADS') {
            $this->error('Conversão do Google Ads não encontrada.');

            return self::FAILURE;
        }
        // Sem a configuração completa, a prévia mostra a ação como "não configurada" (nada é enviado aqui).
        $view = $settings->view()['google'];
        $cfg = $settings->googleApi() ?? [
            'customerId' => $view['customerId'], 'loginCustomerId' => $view['loginCustomerId'] ?: $view['customerId'],
            'actions' => array_map(static fn ($a) => (string) ConversionSettings::actionId($a), $view['actions']) + [$row->event => 'ACAO_NAO_CONFIGURADA'],
            'userData' => $view['userData'], 'consent' => $view['consent'] ?: null,
        ];
        try {
            $body = $google->request($row, $cfg);
        } catch (Throwable $e) {
            $this->error(GoogleAdsClient::clean($e->getMessage()));

            return self::FAILURE;
        }
        $this->line('POST '.GoogleAdsClient::BASE.'/events:ingest');
        $this->line((string) json_encode($body, JSON_PRETTY_PRINT | JSON_UNESCAPED_SLASHES | JSON_UNESCAPED_UNICODE));

        return self::SUCCESS;
    }
}
