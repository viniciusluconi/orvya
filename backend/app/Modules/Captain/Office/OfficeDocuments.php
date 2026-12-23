<?php

namespace App\Modules\Captain\Office;

use App\Core\Context\Ctx;
use App\Core\Errors\AppError;
use App\Core\Errors\Errors;
use App\Core\Http\Http;
use App\Core\Services\AuditService;
use App\Core\Services\EngineClient;
use App\Core\Services\StorageService;
use App\Core\Support\Crypto;
use App\Core\Support\Js;
use App\Models\CaptainChat;
use App\Models\CaptainChatMessage;
use App\Models\Contact;
use App\Models\Document;
use App\Models\DocumentTemplate;
use App\Models\Matter;
use App\Models\Tenant;
use App\Modules\Captain\LegalBase\OfficeProfile;
use App\Modules\Documents\CleanDocument;
use App\Modules\Documents\DocumentEngine;
use App\Modules\Documents\DocumentsService;
use App\Modules\Documents\DocxValues;
use App\Modules\Documents\TemplatesService;
use App\Modules\Matters\MattersService;
use App\Modules\Tenants\PlanLimitsService;
use Illuminate\Support\Str;
use Symfony\Component\HttpFoundation\Response;
use Throwable;

/**
 * Documentos do Assistente entregues como arquivo no chat (base jurídica, Parte 11).
 *
 * - Peça redigida: a marcação da 11.3 vira o .docx no timbrado do escritório (o modelo Word de timbrado; sem ele, um
 *   timbrado com o logotipo e os dados do cadastro), pelo serviço de documentos (`/v1/documents/piece`). O PDF sai do
 *   mesmo .docx (LibreOffice), com cabeçalho e rodapé.
 * - Modelo do escritório: o modelo Word escolhido, preenchido com os dados do processo, da pessoa e do escritório, como
 *   no gerador de documentos.
 * - Os arquivos ficam cifrados no armazenamento do escritório, presos à conversa (saem com ela), e a tela os baixa por
 *   um endereço assinado para quem pediu. Só vão para os documentos do Orvya quando a pessoa pede.
 * - A peça redigida sai sempre limpa (Partes 1.2 e 11.4), salvo o modelo em branco pedido expressamente; o modelo do
 *   escritório sai como está, com aviso do que completar no Word. Metadados com o escritório como autor.
 */
final class OfficeDocuments
{
    public const FORMATS = ['PDF', 'DOCX', 'PDF_E_DOCX'];

    /** Modelos de timbrado reconhecidos pelo título, nesta ordem, quando o escritório não indicou outro. */
    private const LETTERHEAD_TITLES = ['/timbrad/u', '/\bem branco\b/u'];

    private const TEMPLATE_LIST_MAX = 80;

    public function __construct(
        private EngineClient $engineClient,
        private DocumentEngine $engine,
        private TemplatesService $templates,
        private StorageService $storage,
        private PlanLimitsService $limits,
        private AuditService $audit,
        private MattersService $matters,
    ) {}

    // ---------- Modelos do escritório ----------

    /** Modelos Word do escritório, com o que serve de timbrado marcado. @return array<string, mixed> */
    public function listTemplates(): array
    {
        $letterhead = $this->letterhead();
        $total = DocumentTemplate::query()->count();
        $rows = DocumentTemplate::query()->orderBy('position')->orderBy('title')->limit(self::TEMPLATE_LIST_MAX)->get(['id', 'title', 'storageKey']);

        return [
            'timbrado' => $letterhead !== null ? ['id' => $letterhead->id, 'titulo' => $letterhead->title] : 'o escritório não tem modelo de timbrado: o Orvya monta o timbrado com o logotipo e os dados do cadastro',
            'modelos' => $rows->map(static fn (DocumentTemplate $t) => [
                'id' => $t->id, 'titulo' => $t->title, 'tipo' => Js::truthy($t->storageKey) ? 'Word' : 'texto do editor',
                'timbrado' => $letterhead !== null && $letterhead->id === $t->id,
            ])->all(),
            'total' => $total,
            ...($total > $rows->count() ? ['observacao' => 'Mostrando '.$rows->count().' de '.$total.' modelos, na ordem da tela: se o que a pessoa pediu não estiver aqui, diga isso em vez de concluir que não existe.'] : []),
        ];
    }

    /** O texto de um modelo, para usar como base da peça. @return array<string, mixed> */
    public function templateText(string $id): array
    {
        $t = $id !== '' ? DocumentTemplate::query()->find($id) : null;
        if ($t === null) {
            return ['erro' => 'Modelo não encontrado.'];
        }
        $text = Js::truthy($t->storageKey) ? CleanDocument::docxText($this->storage->getBuffer($t->storageKey)) : CleanDocument::htmlText($t->contentHtml);
        $text = trim((string) preg_replace("/\n{3,}/", "\n\n", $text));

        return [
            'id' => $t->id, 'titulo' => $t->title,
            'texto' => mb_substr($text, 0, 30000), 'cortado' => mb_strlen($text) > 30000,
            'aviso' => 'Texto do modelo, com as variáveis ${...} do escritório. Para entregar o modelo como está, use gerar_documento com modeloId. Para adaptar, escreva a peça na marcação da Parte 11.3 com os dados reais no lugar das variáveis.',
        ];
    }

    /**
     * O modelo Word que serve de timbrado: o que tiver "timbrado" no título; sem ele, o "em branco" (a petição em branco
     * do escritório traz cabeçalho e rodapé). Sem nenhum, o timbrado é montado com o cadastro.
     */
    public function letterhead(): ?DocumentTemplate
    {
        $rows = DocumentTemplate::query()->whereNotNull('storageKey')->orderBy('position')->get(['id', 'title', 'storageKey']);
        foreach (self::LETTERHEAD_TITLES as $re) {
            foreach ($rows as $t) {
                if (preg_match($re, mb_strtolower(Str::ascii($t->title))) === 1) {
                    return $t;
                }
            }
        }

        return null;
    }

    // ---------- Geração ----------

    /**
     * Gera os arquivos pedidos e põe o cartão na resposta.
     *
     * @param  array{titulo: string, formato: string, conteudo: string, modeloId: string, valores: array<string, string>, modeloEmBranco: bool}  $in
     * @param  list<array<string, mixed>>  $proposals
     * @return array<string, mixed>
     */
    public function generate(array $in, ?Matter $matter, ?Contact $contact, array &$proposals): array
    {
        $title = trim((string) preg_replace('/\.(docx|pdf)$/iu', '', $in['titulo']));
        if ($title === '') {
            return ['erro' => 'Informe o título do documento (também o nome do arquivo).'];
        }
        $format = in_array($in['formato'], self::FORMATS, true) ? $in['formato'] : 'PDF_E_DOCX';
        $blank = $in['modeloEmBranco'];
        $warnings = [];
        $source = [];
        try {
            $fromTemplate = $in['modeloId'] !== '' && trim($in['conteudo']) === '';
            if ($fromTemplate) {
                [$docx, $source, $missing] = $this->fromTemplate($in['modeloId'], $title, $matter, $contact, $in['valores'], $blank);
            } else {
                if (trim($in['conteudo']) === '') {
                    return ['erro' => 'Escreva a peça em conteudo (marcação da Parte 11.3) ou informe o modeloId de um modelo do escritório.'];
                }
                if (! $blank) {
                    $problems = CleanDocument::problems($in['conteudo']);
                    if ($problems !== []) {
                        return [
                            'erro' => 'O documento não foi gerado: tem pendências que não podem ir para um documento pronto para protocolo. Se falta dado essencial, pergunte à pessoa no chat (até 3 perguntas) antes de gerar; se o dado é acessório, reescreva o trecho sem depender dele. Não troque o colchete por texto inventado.',
                            'pendencias' => $problems,
                        ];
                    }
                }
                [$docx, $warnings, $source] = $this->piece($in['conteudo'], $matter, $contact);
            }
            $docx = CleanDocument::cleanDocx($docx, DocumentsService::officeName());
            if ($fromTemplate) {
                foreach ($missing as $m) {
                    $warnings[] = "Sem dado, saiu em branco: {$m['label']} ({$m['group']}).";
                }
                // Modelo do escritório entregue como está: os campos que ele deixa para completar no Word não barram a
                // geração; viram aviso para a pessoa conferir.
                foreach ($blank ? [] : CleanDocument::problems(CleanDocument::docxText($docx)) as $p) {
                    $warnings[] = 'Completar no Word ('.$p['motivo'].'): '.$p['trecho'];
                }
            } elseif (! $blank) {
                CleanDocument::assertClean(CleanDocument::docxText($docx));
            }
            $name = self::fileBase($title);
            $made = [];
            if ($format !== 'DOCX') {
                $made[] = ['format' => 'PDF', 'name' => "$name.pdf", 'mime' => Http::PDF, 'bytes' => $this->engine->docxToPdf($docx)];
            }
            if ($format !== 'PDF') {
                $made[] = ['format' => 'DOCX', 'name' => "$name.docx", 'mime' => Http::DOCX, 'bytes' => $docx];
            }
        } catch (AppError $e) {
            return ['erro' => 'O documento não foi gerado: '.$e->getMessage()];
        }

        $files = [];
        foreach ($made as $f) {
            $key = $this->storage->key(Ctx::tenantId(), 'captain-chat', $f['name']);
            $this->storage->put($key, Crypto::encryptBuffer($f['bytes']));
            $files[] = ['id' => self::token($key, $f['name']), 'name' => $f['name'], 'mime' => $f['mime'], 'format' => $f['format'], 'size' => strlen($f['bytes']), 'key' => $key, 'documentId' => null];
        }
        $proposals[] = [
            'type' => 'FILE', 'title' => mb_substr($title, 0, 200), 'source' => $source,
            'matterId' => $matter?->id, 'matterTitle' => $matter?->title, 'contactId' => $contact?->id, 'contactName' => $contact?->name,
            'files' => $files,
        ];

        $out = ['ok' => 'Arquivos entregues no chat, prontos para baixar: '.implode(', ', array_column($files, 'name')).'. Não repita o texto da peça; diga em poucas linhas o que conferir (dados assumidos, prazo, anexos).'];
        $out['timbrado'] = $source['letterhead'] ?? null;
        $out['salvoNosDocumentos'] = 'não: se a pessoa pediu para salvar, use salvar_documento com o nome dos arquivos; ela também pode salvar pelo cartão';
        if ($warnings !== []) {
            $out['avisos'] = array_values(array_unique($warnings));
        }

        return $out;
    }

    /**
     * Entrega no chat um arquivo pronto (boletos e carnês das cobranças, documentos assinados no ODSign), no mesmo cartão de
     * arquivo das peças: cifrado no armazenamento do escritório, preso à conversa e baixado por endereço assinado só por
     * quem pediu. `$source` diz de onde veio, para o cartão: CHARGES (cobranças) ou SIGNATURES (assinatura digital).
     *
     * @param  list<array<string, mixed>>  $proposals
     * @return array{name: string, size: int}
     */
    public function deliver(string $title, string $fileName, string $bytes, string $mime, ?Contact $contact, array &$proposals, string $source = 'CHARGES', ?Matter $matter = null): array
    {
        $name = self::fileBase((string) preg_replace('/\.pdf$/iu', '', $fileName)).'.pdf';
        $key = $this->storage->key(Ctx::tenantId(), 'captain-chat', $name);
        $this->storage->put($key, Crypto::encryptBuffer($bytes));
        $proposals[] = [
            'type' => 'FILE', 'title' => mb_substr($title, 0, 200), 'source' => ['kind' => $source],
            'matterId' => $matter?->id, 'matterTitle' => $matter?->title, 'contactId' => $contact?->id, 'contactName' => $contact?->name,
            'files' => [['id' => self::token($key, $name), 'name' => $name, 'mime' => $mime, 'format' => 'PDF', 'size' => strlen($bytes), 'key' => $key, 'documentId' => null]],
        ];

        return ['name' => $name, 'size' => strlen($bytes)];
    }

    /**
     * A peça na marcação, no timbrado do escritório.
     *
     * @return array{0: string, 1: list<string>, 2: array<string, string|null>}
     */
    private function piece(string $markup, ?Matter $matter, ?Contact $contact): array
    {
        $office = Tenant::admin()->findOrFail(Ctx::tenantId());
        $profile = OfficeProfile::values($office);
        $legal = OfficeProfile::legalProfile($office->legalProfile);
        $letterhead = $this->letterhead();
        $values = DocxValues::docxValues(['clientId' => $contact?->id, 'matterId' => $matter?->id]);
        $logo = $this->templates->officeLogo();
        $phoneLine = implode(' · ', array_filter([$profile['escritorio.telefone_whatsapp'], $profile['escritorio.email'], $profile['escritorio.site']]));
        $body = [
            'templateBase64' => $letterhead !== null ? base64_encode($this->storage->getBuffer((string) $letterhead->storageKey)) : null,
            'values' => (object) $values,
            'logo' => $logo !== null ? ['base64' => base64_encode($logo['bytes']), 'extension' => $logo['extension']] : null,
            'markup' => $markup,
            'office' => [
                'name' => (string) $office->name,
                'city' => $profile['escritorio.cidade_das_pecas'],
                'dateLong' => TemplatesService::todayParts()['long'],
                'footer' => array_values(array_filter([$profile['escritorio.endereco_sede'], $phoneLine])),
                'signers' => $legal['signers'],
            ],
        ];
        $r = $this->engineClient->json('/v1/documents/piece', $body);
        $docx = base64_decode((string) ($r['docxBase64'] ?? ''), true);
        if ($docx === false || $docx === '') {
            throw Errors::rule('PIECE_FAILED', 'o serviço de documentos não devolveu o arquivo.');
        }
        $warnings = array_values(array_filter(is_array($r['warnings'] ?? null) ? $r['warnings'] : [], 'is_string'));
        if ($letterhead === null) {
            $warnings[] = 'O escritório não tem modelo Word de timbrado (um modelo com "Timbrado" no título): o timbrado saiu com o logotipo e os dados do cadastro.';
        }

        return [$docx, $warnings, ['kind' => 'PIECE', 'letterhead' => $letterhead?->title ?? 'Cadastro do escritório']];
    }

    /**
     * Um modelo Word do escritório, preenchido como no gerador de documentos.
     *
     * @param  array<string, string>  $custom
     * @return array{0: string, 1: array<string, string|null>, 2: list<array{name: string, group: string, label: string}>}
     */
    private function fromTemplate(string $templateId, string $title, ?Matter $matter, ?Contact $contact, array $custom, bool $blank): array
    {
        $template = DocumentTemplate::query()->find($templateId);
        if ($template === null) {
            throw Errors::notFound('modelo não encontrado.');
        }
        if (! Js::truthy($template->storageKey)) {
            throw Errors::rule('TEMPLATE_NOT_WORD', 'este modelo é do editor de texto, não Word: leia-o com ver_modelo e escreva a peça na marcação da Parte 11.3.');
        }
        $generated = $this->templates->generate([
            'templateId' => $template->id, 'title' => $title, 'format' => 'DOCX', 'customValues' => $custom,
            'matterId' => $matter?->id, 'contactId' => $contact?->id, 'responsibleId' => Ctx::userId(), 'blankTemplate' => $blank,
        ]);

        return [$generated['buffer'], ['kind' => 'TEMPLATE', 'template' => $template->title, 'letterhead' => $template->title], $generated['missing']];
    }

    // ---------- Baixar e salvar ----------

    /** Baixa um arquivo entregue no chat, só para quem o pediu. */
    public function download(string $token): Response
    {
        $f = self::untoken($token);
        try {
            $bytes = Crypto::decryptBuffer($this->storage->getBuffer($f['key']));
        } catch (Throwable) {
            throw Errors::notFound('O arquivo não está mais disponível. Peça ao Assistente para gerar de novo.');
        }

        return Http::sendFile($bytes, $f['name'], self::mime($f['name']));
    }

    /**
     * Salva nos documentos do Orvya um arquivo entregue no chat (botão do cartão), com o processo e a pessoa do cartão.
     *
     * @param  array{matterId?: string|null, contactId?: string|null, title?: string|null}  $in
     * @return array{id: string}
     */
    public function save(string $token, array $in): array
    {
        $f = self::untoken($token);
        $message = $this->messageWith($token);
        $file = null;
        foreach (is_array($message?->proposals) ? $message->proposals : [] as $p) {
            foreach (is_array($p['files'] ?? null) ? $p['files'] : [] as $candidate) {
                if (($candidate['id'] ?? null) === $token) {
                    $file = $candidate + ['title' => $p['title'] ?? null, 'matterId' => $p['matterId'] ?? null, 'contactId' => $p['contactId'] ?? null];
                }
            }
        }
        if (is_string($file['documentId'] ?? null) && Document::query()->whereNull('deletedAt')->whereKey($file['documentId'])->exists()) {
            return ['id' => $file['documentId']];
        }
        $matterId = Js::truthy($in['matterId'] ?? null) ? (string) $in['matterId'] : ($file['matterId'] ?? null);
        $contactId = Js::truthy($in['contactId'] ?? null) ? (string) $in['contactId'] : ($file['contactId'] ?? null);
        if ($matterId !== null) {
            $this->matters->getVisible($matterId);
        }
        if ($contactId !== null && ! Contact::query()->whereNull('deletedAt')->whereKey($contactId)->exists()) {
            throw Errors::field('contactId', 'Pessoa não encontrada.');
        }
        try {
            $bytes = Crypto::decryptBuffer($this->storage->getBuffer($f['key']));
        } catch (Throwable) {
            throw Errors::notFound('O arquivo não está mais disponível. Peça ao Assistente para gerar de novo.');
        }
        $title = trim((string) ($in['title'] ?? $file['title'] ?? '')) ?: (string) preg_replace('/\.(docx|pdf)$/iu', '', $f['name']);
        $id = $this->createDocument($bytes, $f['name'], self::mime($f['name']), $title, $matterId, $contactId);
        if ($message !== null) {
            $message->update(['proposals' => array_map(static function ($p) use ($token, $id) {
                if (is_array($p['files'] ?? null)) {
                    $p['files'] = array_map(static fn ($c) => ($c['id'] ?? null) === $token ? ['documentId' => $id] + $c : $c, $p['files']);
                }

                return $p;
            }, $message->proposals)]);
        }

        return ['id' => $id];
    }

    /**
     * Os cartões de uma resposta em andamento com a marca de salvo que o banco já tem.
     *
     * @param  list<array<string, mixed>>  $proposals
     * @return list<array<string, mixed>>
     */
    public static function keepSaved(array $proposals, mixed $stored): array
    {
        $saved = [];
        foreach (is_array($stored) ? $stored : [] as $p) {
            foreach (is_array($p['files'] ?? null) ? $p['files'] : [] as $f) {
                if (is_string($f['documentId'] ?? null)) {
                    $saved[$f['id'] ?? ''] = $f['documentId'];
                }
            }
        }

        return $saved === [] ? $proposals : array_map(static function (array $p) use ($saved): array {
            if (is_array($p['files'] ?? null)) {
                $p['files'] = array_map(static fn ($f) => isset($saved[$f['id'] ?? '']) ? ['documentId' => $saved[$f['id']]] + $f : $f, $p['files']);
            }

            return $p;
        }, $proposals);
    }

    /** O arquivo vira um documento do Orvya (mesmo caminho do gerador de documentos). */
    private function createDocument(string $bytes, string $name, string $mime, string $title, ?string $matterId, ?string $contactId): string
    {
        $size = strlen($bytes);
        $this->limits->reserveStorage($size);
        $key = $this->storage->key(Ctx::tenantId(), 'documents', $name);
        try {
            $this->storage->put($key, $bytes, $mime);
            $document = Document::query()->create([
                'tenantId' => Ctx::tenantId(), 'kind' => 'STANDARD', 'description' => mb_substr($title, 0, 190), 'origin' => 'CAPTAIN',
                'storageKey' => $key, 'fileName' => $name, 'mimeType' => $mime, 'sizeBytes' => $size,
                'matterId' => $matterId, 'contactId' => $contactId, 'responsibleId' => Ctx::userId(), 'createdById' => Ctx::userId(), 'shareWithClient' => false,
            ]);
        } catch (Throwable $error) {
            try {
                $this->storage->remove($key);
            } catch (Throwable) {
            }
            $this->limits->addStorage(-$size);
            throw $error;
        }
        $this->audit->log(['action' => 'document.create', 'entity' => 'Document', 'entityId' => $document->id, 'after' => ['kind' => 'STANDARD', 'origin' => 'CAPTAIN', 'fileName' => $name]]);

        return $document->id;
    }

    /** A mensagem (de uma conversa da pessoa) que entregou o arquivo; null enquanto a resposta ainda não foi gravada. */
    private function messageWith(string $token): ?CaptainChatMessage
    {
        return CaptainChatMessage::query()->where('role', 'ASSISTANT')
            ->whereIn('chatId', CaptainChat::query()->where('userId', Ctx::userId())->select('id'))
            ->whereRaw('"proposals"::text LIKE ?', ['%'.str_replace(['\\', '%', '_'], ['\\\\', '\\%', '\\_'], $token).'%'])
            ->latest('createdAt')->first();
    }

    // ---------- Cartão ----------

    /** O cartão para a tela: sem as chaves do armazenamento. @param array<string, mixed> $p */
    public static function view(array $p): array
    {
        if (($p['type'] ?? null) === 'FILE' && is_array($p['files'] ?? null)) {
            $p['files'] = array_map(static function ($f) {
                unset($f['key']);

                return $f;
            }, $p['files']);
        }

        return $p;
    }

    /** As chaves dos arquivos entregues numa lista de cartões (para apagar com a conversa). @return list<string> */
    public static function keys(mixed $proposals): array
    {
        $keys = [];
        foreach (is_array($proposals) ? $proposals : [] as $p) {
            foreach (is_array($p['files'] ?? null) ? $p['files'] : [] as $f) {
                if (is_string($f['key'] ?? null)) {
                    $keys[] = $f['key'];
                }
            }
        }

        return $keys;
    }

    // ---------- Endereço assinado ----------

    /** Nome de arquivo seguro (11.6: o mesmo nome no PDF e no DOCX). */
    private static function fileBase(string $title): string
    {
        $base = trim((string) preg_replace('/\s+/u', ' ', (string) preg_replace('/[\\\\\/:*?"<>|\x00-\x1F]+/u', ' ', $title)));

        return mb_substr($base !== '' ? $base : 'Documento', 0, 150);
    }

    private static function mime(string $name): string
    {
        return str_ends_with(strtolower($name), '.pdf') ? Http::PDF : Http::DOCX;
    }

    private static function sign(string $payload): string
    {
        return substr(hash_hmac('sha256', 'captain-file|'.$payload, (string) config('app.key')), 0, 32);
    }

    /** Endereço do arquivo: chave, nome, escritório e pessoa, assinados. */
    public static function token(string $key, string $name): string
    {
        $payload = rtrim(strtr(base64_encode((string) json_encode([$key, $name, Ctx::tenantId(), Ctx::userId()])), '+/', '-_'), '=');

        return $payload.'.'.self::sign($payload);
    }

    /** @return array{key: string, name: string} */
    private static function untoken(string $token): array
    {
        [$payload, $sig] = array_pad(explode('.', $token, 2), 2, '');
        $data = hash_equals(self::sign($payload), $sig) ? json_decode((string) base64_decode(strtr($payload, '-_', '+/'), true), true) : null;
        if (! is_array($data) || count($data) !== 4 || $data[2] !== Ctx::tenantId() || $data[3] !== Ctx::userId()
            || ! is_string($data[0]) || ! str_starts_with($data[0], 'tenants/'.Ctx::tenantId().'/captain-chat/')) {
            throw Errors::notFound('Arquivo não encontrado.');
        }

        return ['key' => $data[0], 'name' => (string) $data[1]];
    }
}
