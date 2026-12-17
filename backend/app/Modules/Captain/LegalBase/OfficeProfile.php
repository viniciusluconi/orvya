<?php

namespace App\Modules\Captain\LegalBase;

use App\Core\Context\Ctx;
use App\Core\Shared\Validators;
use App\Core\Support\Js;
use App\Models\Tenant;
use App\Modules\Documents\TemplatesService;

/**
 * Os dados do escritório que a base jurídica usa (bloco 0.1 da base), lidos do cadastro do escritório de quem
 * pergunta. Nunca de outro escritório, nunca de exemplo: campo vazio fica vazio, e o Assistente pergunta.
 *
 * - Já existiam no Orvya: nome, CNPJ (`document`), OAB da sociedade, endereço, telefone, e-mail, site e áreas.
 * - Novos (11/12/2026): razão social, cidade das peças e `legalProfile`, com os signatários, a regra de assinatura,
 *   quem assina a carta de preposição, o preposto padrão e a conta para alvará.
 * - Cidade das peças vazia: vale a cidade do endereço da sede (dado do próprio escritório); sem ela, pergunta.
 *
 * {@see substitute()} troca `{{escritorio.campo}}`, `{{alvara_eletronico.campo}}`, `{{preposto_padrao.nome}}` e
 * `{{signatarios: ...}}` pelos dados; o que estiver vazio continua como está e entra na lista de "pergunte antes".
 */
final class OfficeProfile
{
    public const SIGNS = ['ALL', 'WHEN_INDICATED'];

    /** Regra de assinatura padrão da própria base (0.1), quando o escritório não escreveu outra. */
    public const DEFAULT_SIGNATURE_RULE = 'todos os signatários, lado a lado';

    /** Rótulo de cada campo, para o prompt e para a lista do que falta. */
    public const LABELS = [
        'escritorio.nome_de_apresentacao' => 'nome do escritório',
        'escritorio.razao_social' => 'razão social',
        'escritorio.cnpj' => 'CNPJ',
        'escritorio.registro_oab_sociedade' => 'registro da sociedade na OAB',
        'escritorio.endereco_sede' => 'endereço da sede',
        'escritorio.telefone_whatsapp' => 'telefone/WhatsApp',
        'escritorio.email' => 'e-mail',
        'escritorio.site' => 'site',
        'escritorio.cidade_das_pecas' => 'cidade das peças',
        'signatarios' => 'advogados signatários (nome e OAB)',
        'regras_de_assinatura.padrao' => 'regra de assinatura',
        'regras_de_assinatura.carta_de_preposicao' => 'quem assina a carta de preposição',
        'preposto_padrao.nome' => 'preposto padrão',
        'preposto_padrao.cpf' => 'CPF do preposto padrão',
        'alvara_eletronico.banco' => 'banco da conta para alvará',
        'alvara_eletronico.agencia' => 'agência da conta para alvará',
        'alvara_eletronico.conta' => 'conta para alvará',
        'alvara_eletronico.beneficiario' => 'beneficiário da conta para alvará',
        'alvara_eletronico.cnpj_ou_cpf' => 'CNPJ ou CPF do beneficiário do alvará',
        'areas_de_atuacao' => 'áreas de atuação',
    ];

    /**
     * O perfil jurídico gravado no escritório, sempre com todas as chaves.
     *
     * @return array{signers: list<array{name: string, oab: string, signs: string}>, signatureRule: string, proxyLetterSigner: string, defaultProxy: array{name: string, cpf: string}, payoutAccount: array{bank: string, agency: string, account: string, beneficiary: string, document: string}}
     */
    public static function legalProfile(mixed $raw): array
    {
        $p = is_array($raw) ? $raw : (is_object($raw) ? (array) json_decode((string) json_encode($raw), true) : []);
        $str = static fn (mixed $v, int $max = 200) => is_scalar($v) ? mb_substr(trim((string) $v), 0, $max) : '';
        $signers = [];
        foreach (is_array($p['signers'] ?? null) ? $p['signers'] : [] as $s) {
            if (! is_array($s) || $str($s['name'] ?? '') === '') {
                continue;
            }
            $signs = in_array($s['signs'] ?? null, self::SIGNS, true) ? $s['signs'] : 'ALL';
            $signers[] = ['name' => $str($s['name']), 'oab' => $str($s['oab'] ?? '', 60), 'signs' => $signs];
        }
        $proxy = is_array($p['defaultProxy'] ?? null) ? $p['defaultProxy'] : [];
        $account = is_array($p['payoutAccount'] ?? null) ? $p['payoutAccount'] : [];

        return [
            'signers' => array_slice($signers, 0, 10),
            'signatureRule' => $str($p['signatureRule'] ?? '', 300),
            'proxyLetterSigner' => $str($p['proxyLetterSigner'] ?? ''),
            'defaultProxy' => ['name' => $str($proxy['name'] ?? ''), 'cpf' => $str($proxy['cpf'] ?? '', 20)],
            'payoutAccount' => [
                'bank' => $str($account['bank'] ?? '', 120), 'agency' => $str($account['agency'] ?? '', 30), 'account' => $str($account['account'] ?? '', 40),
                'beneficiary' => $str($account['beneficiary'] ?? ''), 'document' => $str($account['document'] ?? '', 20),
            ],
        ];
    }

    /** @return array<string, string> campo => valor ('' quando vazio) */
    public static function values(Tenant $office): array
    {
        $p = self::legalProfile($office->legalProfile);
        $address = is_array($office->address) ? $office->address : (is_object($office->address) ? (array) $office->address : []);
        $city = trim((string) ($office->piecesCity ?? ''));
        if ($city === '') {
            $city = trim((string) ($address['city'] ?? ''));
        }
        $signers = array_map(static function (array $s) {
            $line = $s['name'].($s['oab'] !== '' ? ' — '.$s['oab'] : '');

            return $line.($s['signs'] === 'WHEN_INDICATED' ? ' (assina só quando indicado)' : ' (assina todas)');
        }, $p['signers']);
        $areas = is_array($office->practiceAreas) ? array_values(array_filter(array_map('strval', $office->practiceAreas))) : [];

        return [
            'escritorio.nome_de_apresentacao' => trim((string) $office->name),
            'escritorio.razao_social' => trim((string) ($office->legalName ?? '')),
            'escritorio.cnpj' => Js::truthy($office->document) ? Validators::formatCpfCnpj((string) $office->document) : '',
            'escritorio.registro_oab_sociedade' => trim((string) ($office->oabNumber ?? '')),
            'escritorio.endereco_sede' => TemplatesService::formatAddress($address),
            'escritorio.telefone_whatsapp' => trim((string) ($office->phone ?? '')),
            'escritorio.email' => trim((string) ($office->email ?? '')),
            'escritorio.site' => trim((string) ($office->website ?? '')),
            'escritorio.cidade_das_pecas' => $city,
            'signatarios' => implode('; ', $signers),
            'regras_de_assinatura.padrao' => $p['signatureRule'] !== '' ? $p['signatureRule'] : self::DEFAULT_SIGNATURE_RULE,
            'regras_de_assinatura.carta_de_preposicao' => $p['proxyLetterSigner'],
            'preposto_padrao.nome' => $p['defaultProxy']['name'],
            'preposto_padrao.cpf' => $p['defaultProxy']['cpf'],
            'alvara_eletronico.banco' => $p['payoutAccount']['bank'],
            'alvara_eletronico.agencia' => $p['payoutAccount']['agency'],
            'alvara_eletronico.conta' => $p['payoutAccount']['account'],
            'alvara_eletronico.beneficiario' => $p['payoutAccount']['beneficiary'],
            'alvara_eletronico.cnpj_ou_cpf' => $p['payoutAccount']['document'],
            'areas_de_atuacao' => implode(', ', $areas),
        ];
    }

    /** Os dados do escritório de quem pergunta (pelo contexto da requisição, nunca por parâmetro). */
    public static function current(): array
    {
        $office = Tenant::admin()->find(Ctx::tenantId());

        return $office instanceof Tenant ? self::values($office) : array_fill_keys(array_keys(self::LABELS), '');
    }

    /**
     * Troca os campos do escritório num texto da base. Campo vazio fica como está (o Assistente pergunta).
     *
     * @param  array<string, string>  $values
     */
    public static function substitute(string $text, array $values): string
    {
        $text = (string) preg_replace_callback('/\{\{\s*signatarios\s*:[^}]*\}\}/u', static function (array $m) use ($values) {
            return ($values['signatarios'] ?? '') !== '' ? $values['signatarios'] : $m[0];
        }, $text);

        return (string) preg_replace_callback('/\{\{\s*([a-z_]+\.[a-z_]+)\s*\}\}/u', static function (array $m) use ($values) {
            $v = $values[$m[1]] ?? '';

            return $v !== '' ? $v : $m[0];
        }, $text);
    }

    /** @param array<string, string> $values @return list<string> rótulos dos campos vazios */
    public static function missing(array $values): array
    {
        $out = [];
        foreach (self::LABELS as $key => $label) {
            if (($values[$key] ?? '') === '' && $key !== 'escritorio.site' && $key !== 'areas_de_atuacao') {
                $out[] = $label;
            }
        }

        return $out;
    }

    /**
     * O bloco 0.1 preenchido, para o prompt: o valor de cada campo e a lista do que está vazio.
     *
     * @param  array<string, string>  $values
     */
    public static function promptBlock(array $values): string
    {
        $lines = [
            '## Dados do escritório (bloco 0.1 da base jurídica, preenchido pelo Orvya)',
            'São os dados do escritório de quem pergunta, do cadastro em Configurações. Onde a base jurídica ou um modelo mostrar {{escritorio.campo}}, {{signatarios: ...}}, {{preposto_padrao.nome}}, {{alvara_eletronico.campo}} ou regras_de_assinatura, use estes valores. Nunca use dado de exemplo da base nem de outro escritório.',
        ];
        foreach (self::LABELS as $key => $label) {
            $v = $values[$key] ?? '';
            $lines[] = '- '.$key.' ('.$label.'): '.($v !== '' ? $v : '(vazio)');
        }
        $missing = self::missing($values);
        if ($missing !== []) {
            $lines[] = 'Campos vazios: '.implode(', ', $missing).'. Se a peça ou o documento precisar de algum deles, pergunte à pessoa antes de redigir (o escritório pode preenchê-los em Configurações › Escritório). Não invente e não deixe o campo em branco na peça.';
        }

        return implode("\n", $lines);
    }
}
