<?php

namespace Tests\Feature;

use App\Core\Jobs\JobsService;
use App\Models\OutboundMessage;
use App\Models\SignatureArtifact;
use App\Models\SignatureEnvelope;
use App\Models\SignatureEvidence;
use App\Models\SignatureField;
use App\Models\SignatureIdPhoto;
use App\Models\SignatureSigner;
use App\Models\Tenant;
use App\Modules\Signatures\Evidence;
use Illuminate\Http\Client\Request;
use Illuminate\Http\UploadedFile;
use Illuminate\Support\Carbon;
use Illuminate\Support\Facades\Http;
use Illuminate\Testing\TestResponse;
use Tests\TestCase;

/** apps/api/test/signatures.api.test.ts e signature-documents.api.test.ts. PAdES e análise da foto simulados; composição no engine real. */
class SignaturesTest extends TestCase
{
    private const PNG = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVQIHWP4z8DwHwAFgAI/ScLbtAAAAABJRU5ErkJggg==';

    private const SIGNED = ['cpf' => '52998224725', 'birthDate' => '1990-01-15', 'signature' => self::PNG, 'values' => [], 'consent' => true];

    private array $a;

    /** Respostas de /analyze, na ordem; vazio usa a análise padrão. */
    private array $analysis = [];

    private bool $padesUp = true;

    /** Situação do certificado informada pelo /health do PAdES. */
    private bool $certificateReady = true;

    private string $certificateNotAfter = '2099-01-01T00:00:00Z';

    protected function setUp(): void
    {
        parent::setUp();
        $this->a = $this->createTenantWithOwner();
        config(['orvya.pades.url' => 'http://pades.test']);
        $this->fakes();
    }

    private function fakes(): void
    {
        Http::fake([
            '*/v1/signatures/id-document/analyze' => fn () => Http::response(array_merge(
                ['version' => 1, 'kind' => 'CNH', 'keywords' => ['FEDERATIVA', 'HABILITACAO', 'REPUBLICA'], 'cpfs' => [], 'mrz' => false, 'score' => 3, 'face' => true, 'faceScore' => 0.99, 'rotation' => 0],
                array_shift($this->analysis) ?? [],
            )),
            'pades.test/health' => fn () => $this->padesUp
                ? Http::response(['status' => 'UP', 'certificateReady' => $this->certificateReady, 'certificateNotAfter' => $this->certificateNotAfter, 'certificateSubject' => 'CN=Teste:12345678000199, O=Orvya', 'certificateIsTest' => true, 'tsa' => false, 'dssVersion' => '6.5'])
                : Http::response(['error' => ['message' => 'fora do ar']], 503),
            'pades.test/v1/certificate' => Http::response(['error' => ['code' => 'CERT_INVALID', 'message' => 'Senha incorreta.']], 400),
            'pades.test/v1/sign' => function (Request $r) {
                $pdf = base64_decode($r['pdfBase64']);

                return Http::response(['sha256' => hash('sha256', $pdf), 'level' => $r['level'], 'requestedLevel' => $r['level'], 'degraded' => false, 'pdfBase64' => $r['pdfBase64'], 'signingTime' => 'x', 'certificateSubject' => 'CN=Teste']);
            },
            'pades.test/v1/validate' => fn (Request $r) => Http::response(['sha256' => hash('sha256', base64_decode($r['pdfBase64'])), 'indication' => 'TOTAL_PASSED', 'signatures' => [['indication' => 'TOTAL_PASSED', 'coversWholeDocument' => true]], 'errors' => []]),
        ]);
    }

    /** PDF mínimo válido, com as páginas pedidas. @param list<array{int, int}> $sizes */
    private static function pdf(array $sizes = [[595, 842]]): string
    {
        $objects = [];
        $kids = [];
        foreach ($sizes as $i => [$w, $h]) {
            $id = 3 + $i;
            $kids[] = "{$id} 0 R";
            $objects[$id] = "<< /Type /Page /Parent 2 0 R /MediaBox [0 0 {$w} {$h}] >>";
        }
        $objects[1] = '<< /Type /Catalog /Pages 2 0 R >>';
        $objects[2] = '<< /Type /Pages /Kids ['.implode(' ', $kids).'] /Count '.count($sizes).' >>';
        ksort($objects);
        $out = "%PDF-1.7\n";
        $offsets = [];
        foreach ($objects as $id => $body) {
            $offsets[$id] = strlen($out);
            $out .= "{$id} 0 obj\n{$body}\nendobj\n";
        }
        $xref = strlen($out);
        $count = count($objects) + 1;
        $out .= "xref\n0 {$count}\n0000000000 65535 f \n";
        foreach ($offsets as $o) {
            $out .= sprintf("%010d 00000 n \n", $o);
        }

        return $out."trailer\n<< /Size {$count} /Root 1 0 R >>\nstartxref\n{$xref}\n%%EOF\n";
    }

    private static function signer(string $name = 'Maria da Silva', array $extra = []): array
    {
        return ['name' => $name, 'delivery' => 'LINK', 'requireIdPhotos' => false, ...$extra];
    }

    private static function input(?array $signers = null): array
    {
        return ['expiresInDays' => 30, 'sequential' => false, 'signers' => $signers ?? [self::signer()]];
    }

    private function create(?array $data = null, ?array $owner = null): array
    {
        $r = ($owner ?? $this->a)['client']->upload('/signatures/upload', 'file', self::pdf(), 'Contrato.pdf', ['envelope' => json_encode($data ?? self::input())]);
        $this->assertSame(201, $r->getStatusCode(), $r->getContent());

        return $r->json();
    }

    private function place(array $e): array
    {
        $fields = [];
        foreach ($e['signers'] as $i => $s) {
            $fields[] = ['signerId' => $s['id'], 'type' => 'SIGNATURE', 'page' => 1, 'x' => 20, 'y' => 20 + $i * 60, 'w' => 170, 'h' => 50, 'required' => true];
        }
        $r = $this->a['client']->put("/signatures/{$e['id']}/fields", ['version' => $e['fieldsVersion'], 'fields' => $fields]);
        $this->assertSame(200, $r->getStatusCode(), $r->getContent());

        return $r->json();
    }

    private function token(array $e, int $index = 0): string
    {
        $r = $this->a['client']->post("/signatures/{$e['id']}/signers/{$e['signers'][$index]['id']}/link");
        $this->assertSame(200, $r->getStatusCode(), $r->getContent());
        $parts = explode('/', $r->json('link'));

        return end($parts);
    }

    private function sent(?array $data = null): array
    {
        $e = $this->place($this->create($data));
        $this->assertSame(201, $this->a['client']->post("/signatures/{$e['id']}/send")->getStatusCode());

        return $e;
    }

    private function pub(string $method, string $path, mixed $body = null, array $cookies = [], bool $csrf = true): TestResponse
    {
        $server = ['HTTP_ACCEPT' => 'application/json'];
        $cookies['orvya_csrf'] = 'teste-csrf-token';
        if ($csrf) {
            $server['HTTP_X_CSRF_TOKEN'] = 'teste-csrf-token';
        }
        $content = null;
        if ($body !== null) {
            $server['CONTENT_TYPE'] = 'application/json';
            $content = json_encode($body === [] ? new \stdClass : $body);
        }
        parse_str((string) parse_url($path, PHP_URL_QUERY), $query);

        return $this->call($method, '/api/v1/public/signatures/'.$path, $method === 'GET' ? $query : [], $cookies, [], $server, $content);
    }

    private function act(string $token, string $action, array $body = [], array $cookies = []): TestResponse
    {
        // `values` é um objeto (record) no contrato: o navegador envia `{}`, e o `[]` do PHP chegaria como lista (REV-016).
        if (($body['values'] ?? null) === []) {
            $body['values'] = new \stdClass;
        }

        return $this->pub('POST', "{$token}/{$action}", $body, $cookies);
    }

    private function seal(string $id): void
    {
        app(JobsService::class)->runNow('signature.seal', ['tenantId' => $this->a['tenant']->id, 'envelopeId' => $id]);
    }

    private function latestCode(string $to): string
    {
        $out = OutboundMessage::admin()->where(['tenantId' => $this->a['tenant']->id, 'template' => 'signature.code', 'to' => $to])->orderByDesc('createdAt')->firstOrFail();
        preg_match('/<strong>([A-Z2-9]{6})<\/strong>/', $out->payload['html'], $m);

        return $m[1];
    }

    private function proofFrom(TestResponse $r): array
    {
        foreach ($r->baseResponse->headers->getCookies() as $cookie) {
            if ($cookie->getName() === 'orvya_signature_email') {
                return ['orvya_signature_email' => $cookie->getValue(), '_cookie' => $cookie];
            }
        }
        $this->fail('Cookie de prova ausente: '.$r->getContent());
    }

    public function test_titulo_vem_do_arquivo_ao_criar_editar_e_enviar(): void
    {
        $uploaded = $this->a['client']->upload('/signatures/upload', 'file', self::pdf(), 'Contrato.revisao-2.PDF', ['envelope' => json_encode([...self::input(), 'title' => 'Título personalizado'])]);
        $this->assertSame(201, $uploaded->getStatusCode(), $uploaded->getContent());
        $this->assertSame('Contrato.revisao-2', $uploaded->json('title'));
        $created = $this->a['client']->post('/signatures', [...self::input(), 'documentId' => $uploaded->json('documentId'), 'title' => 'Outro']);
        $this->assertSame(201, $created->getStatusCode(), $created->getContent());
        $updated = $this->a['client']->put('/signatures/'.$created->json('id'), [...self::input(), 'title' => 'Renomeado']);
        $this->assertSame(200, $updated->getStatusCode(), $updated->getContent());
        $this->assertSame('Contrato.revisao-2', $updated->json('title'));
        $this->place($updated->json());
        SignatureEnvelope::admin()->where('id', $created->json('id'))->update(['title' => 'Título antigo']);
        $sent = $this->a['client']->post('/signatures/'.$created->json('id').'/send');
        $this->assertSame(201, $sent->getStatusCode(), $sent->getContent());
        $this->assertSame('Contrato.revisao-2', $sent->json('title'));
        $this->assertNotNull($sent->json('sentAt'));
        $this->assertMatchesRegularExpression('/\.\d{3}Z$/D', $sent->json('sentAt'));
    }

    public function test_isola_escritorios_oculta_tokens_e_impede_outro_membro(): void
    {
        $b = $this->createTenantWithOwner();
        $e = $this->create();
        $this->assertArrayNotHasKey('tokenHash', $e['signers'][0]);
        $this->assertArrayNotHasKey('tokenEnc', $e['signers'][0]);
        $this->assertSame(404, $b['client']->get("/signatures/{$e['id']}")->getStatusCode());
        $this->assertSame(404, $b['client']->post("/signatures/{$e['id']}/send")->getStatusCode());
        $this->assertSame(404, $b['client']->get("/signatures/{$e['id']}/pdf")->getStatusCode());
        $member = $this->addMember($this->a['tenant']->id, 'COLLABORATOR');
        $this->assertSame(403, $member['client']->post("/signatures/{$e['id']}/send")->getStatusCode());
    }

    public function test_limites_dos_campos_trava_otimista_e_gatilho_de_campos(): void
    {
        $e = $this->create();
        $invalid = $this->a['client']->put("/signatures/{$e['id']}/fields", ['version' => 0, 'fields' => [['signerId' => $e['signers'][0]['id'], 'type' => 'SIGNATURE', 'page' => 1, 'x' => 590, 'y' => 20, 'w' => 170, 'h' => 50]]]);
        $this->assertSame(422, $invalid->getStatusCode());
        $this->place($e);
        $this->assertSame(409, $this->a['client']->put("/signatures/{$e['id']}/fields", ['version' => 0, 'fields' => []])->getStatusCode());
        $this->assertSame(201, $this->a['client']->post("/signatures/{$e['id']}/send")->getStatusCode());
        $field = SignatureField::admin()->where('envelopeId', $e['id'])->firstOrFail();
        try {
            $field->update(['x' => 100]);
            $this->fail('O gatilho deveria recusar.');
        } catch (\Illuminate\Database\QueryException $ex) {
            $this->assertStringContainsString('frozen', $ex->getMessage());
        }
        $this->assertSame(409, $this->a['client']->put("/signatures/{$e['id']}/fields", ['version' => 1, 'fields' => []])->getStatusCode());
        $t = $this->token($e);
        $this->assertSame(403, $this->pub('POST', "{$t}/sign", self::SIGNED, [], false)->getStatusCode());
    }

    public function test_cota_de_envios_nao_debita_rascunhos(): void
    {
        Tenant::admin()->findOrFail($this->a['tenant']->id)->update(['customLimits' => ['maxSignatureSends' => ['value' => 1]]]);
        $first = $this->place($this->create());
        $second = $this->place($this->create());
        $this->assertSame(0, SignatureEnvelope::admin()->where('tenantId', $this->a['tenant']->id)->whereNotNull('quotaConsumedAt')->count());
        $this->assertSame(201, $this->a['client']->post("/signatures/{$first['id']}/send")->getStatusCode());
        $this->assertSame(402, $this->a['client']->post("/signatures/{$second['id']}/send")->getStatusCode());
        $this->assertSame(1, SignatureEnvelope::admin()->where('tenantId', $this->a['tenant']->id)->whereNotNull('quotaConsumedAt')->count());
    }

    public function test_impede_referencias_cruzadas_e_exclui_rascunho_com_evidencias(): void
    {
        $e = $this->create();
        $other = $this->create();
        try {
            SignatureField::admin()->create(['tenantId' => $this->a['tenant']->id, 'envelopeId' => $other['id'], 'signerId' => $e['signers'][0]['id'], 'type' => 'SIGNATURE', 'page' => 1, 'x' => 10, 'y' => 10, 'w' => 170, 'h' => 50]);
            $this->fail('FK composta deveria recusar.');
        } catch (\Illuminate\Database\QueryException) {
            $this->addToAssertionCount(1);
        }
        $this->assertGreaterThan(0, SignatureEvidence::admin()->where('envelopeId', $e['id'])->count());
        $this->assertSame(200, $this->a['client']->del("/signatures/{$e['id']}")->getStatusCode());
        $this->assertSame(404, $this->a['client']->get("/signatures/{$e['id']}")->getStatusCode());
        $this->assertSame(0, SignatureEvidence::admin()->where('envelopeId', $e['id'])->count());
    }

    public function test_bloqueia_imagens_e_dados_pessoais_invalidos(): void
    {
        $e = $this->create();
        $this->assertSame(201, $this->a['client']->post("/signatures/{$e['id']}/send")->getStatusCode());
        $t = $this->token($e);
        $this->assertSame(422, $this->act($t, 'sign', [...self::SIGNED, 'signature' => 'data:image/png;base64,aGVsbG8='])->getStatusCode());
        $this->assertSame(422, $this->act($t, 'sign', [...self::SIGNED, 'cpf' => '11111111111'])->getStatusCode());
        $this->assertSame(422, $this->act($t, 'sign', [...self::SIGNED, 'birthDate' => '2999-01-01'])->getStatusCode());
        $body = self::SIGNED;
        unset($body['signature']);
        $missing = $this->act($t, 'sign', $body);
        $this->assertSame(422, $missing->getStatusCode());
        $this->assertSame('signature', $missing->json('error.details.fieldErrors.0.path'));
    }

    public function test_nao_exclui_documento_de_origem_em_andamento(): void
    {
        $e = $this->place($this->create());
        $this->assertSame(409, $this->a['client']->del("/documents/{$e['documentId']}")->getStatusCode());
        $this->assertSame(201, $this->a['client']->post("/signatures/{$e['id']}/send")->getStatusCode());
        $blocked = $this->a['client']->del("/documents/{$e['documentId']}");
        $this->assertSame('DOCUMENT_IN_SIGNATURE', $blocked->json('error.code'));
        $this->assertSame(201, $this->a['client']->post("/signatures/{$e['id']}/cancel", ['reason' => 'Documento substituído'])->getStatusCode());
        $this->assertSame(204, $this->a['client']->del("/documents/{$e['documentId']}")->getStatusCode());
    }

    public function test_revela_link_so_por_post_e_registra_na_cadeia(): void
    {
        $e = $this->sent(self::input([self::signer(), self::signer('João da Silva', ['delivery' => 'EMAIL', 'email' => 'joao.link@example.test'])]));
        [$byLink, $byEmail] = $e['signers'];
        $this->assertSame(404, $this->a['client']->get("/signatures/{$e['id']}/signers/{$byLink['id']}/link")->getStatusCode());
        $revealed = $this->a['client']->post("/signatures/{$e['id']}/signers/{$byLink['id']}/link");
        $this->assertSame(200, $revealed->getStatusCode());
        $this->assertStringContainsString('/assinar/', $revealed->json('link'));
        $evidence = SignatureEvidence::admin()->where(['envelopeId' => $e['id'], 'type' => 'LINK_REVEALED'])->firstOrFail();
        $this->assertSame('office:'.$this->a['user']->id, $evidence->actor);
        $this->assertTrue($this->a['client']->get("/signatures/{$e['id']}")->json('chainIntact'));
        $email = $this->a['client']->post("/signatures/{$e['id']}/signers/{$byEmail['id']}/link");
        $this->assertSame('SIGNATURE_LINK_EMAIL', $email->json('error.code'));
        $resent = $this->a['client']->post("/signatures/{$e['id']}/signers/{$byEmail['id']}/resend");
        $this->assertSame(201, $resent->getStatusCode(), $resent->getContent());
        $this->assertSame(['ok' => true], $resent->json());
    }

    public function test_grupos_sequenciais_e_cancelamento_invalida_links(): void
    {
        $e = $this->sent([...self::input([self::signer('Maria da Silva', ['group' => 1]), self::signer('João da Silva', ['group' => 2])]), 'sequential' => true]);
        $this->assertSame(422, $this->a['client']->post("/signatures/{$e['id']}/signers/{$e['signers'][1]['id']}/link")->getStatusCode());
        $first = $this->token($e);
        $r = $this->act($first, 'sign', self::SIGNED);
        $this->assertSame(201, $r->getStatusCode(), $r->getContent());
        $second = $this->token($e, 1);
        $this->assertSame(201, $this->a['client']->post("/signatures/{$e['id']}/cancel", ['reason' => 'Documento substituído'])->getStatusCode());
        $this->assertSame(409, $this->act($second, 'sign', self::SIGNED)->getStatusCode());
        $this->assertSame(422, $this->pub('GET', "{$second}/document")->getStatusCode());
    }

    public function test_codigo_por_email_tentativas_e_fotos(): void
    {
        $email = 'maria-'.self::uid().'@teste.local';
        $e = $this->create(self::input([self::signer('Maria da Silva', ['requireEmailCode' => true, 'requireIdPhotos' => true, 'email' => $email])]));
        $this->a['client']->post("/signatures/{$e['id']}/send");
        $t = $this->token($e);
        $this->assertSame(422, $this->act($t, 'sign', self::SIGNED)->getStatusCode());
        $this->assertSame(201, $this->act($t, 'code')->getStatusCode());
        $this->assertSame(422, $this->act($t, 'code', ['code' => 'ZZZZZZ'])->getStatusCode());
        $this->assertSame(1, SignatureSigner::admin()->findOrFail($e['signers'][0]['id'])->codeAttempts);
        $verified = $this->act($t, 'code', ['code' => $this->latestCode($email)]);
        $this->assertSame(201, $verified->getStatusCode(), $verified->getContent());
        $proof = $this->proofFrom($verified);
        $cookie = $proof['_cookie'];
        unset($proof['_cookie']);
        $this->assertSame("/api/v1/public/signatures/{$t}", $cookie->getPath());
        $this->assertTrue($cookie->isHttpOnly());
        $this->assertSame('lax', $cookie->getSameSite());
        $this->assertSame(['ok' => true, 'verified' => true], $verified->json());

        $this->assertSame('SIGNATURE_PHOTOS', $this->act($t, 'sign', self::SIGNED, $proof)->json('error.code'));
        $this->analysis = [['kind' => null, 'keywords' => [], 'score' => 0], ['face' => false]];
        $this->assertSame('ID_PHOTO_REJECTED', $this->act($t, 'id-photos', ['side' => 'FRONT', 'image' => self::PNG], $proof)->json('error.code'));
        $this->assertSame('ID_PHOTO_REJECTED', $this->act($t, 'id-photos', ['side' => 'FRONT', 'image' => self::PNG], $proof)->json('error.code'));
        $this->assertSame(0, SignatureIdPhoto::admin()->where('signerId', $e['signers'][0]['id'])->count());
        $this->analysis = [['cpfs' => ['11144477735']], ['kind' => null, 'keywords' => ['OBSERVACOES', 'PORTADOR', 'NACIONAL'], 'score' => 2, 'face' => false]];
        foreach (['FRONT', 'BACK'] as $side) {
            $r = $this->act($t, 'id-photos', ['side' => $side, 'image' => self::PNG], $proof);
            $this->assertSame(201, $r->getStatusCode(), $r->getContent());
        }
        // Sem a prova no navegador, nada avança.
        $denied = $this->act($t, 'sign', self::SIGNED);
        $this->assertSame('SIGNATURE_CODE_REQUIRED', $denied->json('error.code'));
        $this->assertFalse($this->pub('GET', $t)->json('codeVerified'));
        $this->assertTrue($this->pub('GET', $t, null, $proof)->json('codeVerified'));
        $mismatch = $this->act($t, 'sign', self::SIGNED, $proof);
        $this->assertSame('cpf', $mismatch->json('error.details.fieldErrors.0.path'));
        // Novo código invalida a prova anterior.
        SignatureSigner::admin()->findOrFail($e['signers'][0]['id'])->update(['codeSentAt' => Carbon::now()->subSeconds(61)]);
        $this->assertSame(201, $this->act($t, 'code', [], $proof)->getStatusCode());
        $this->assertSame('SIGNATURE_CODE_REQUIRED', $this->act($t, 'sign', self::SIGNED, $proof)->json('error.code'));
        $again = $this->proofFrom($this->act($t, 'code', ['code' => $this->latestCode($email)]));
        unset($again['_cookie']);
        $body = [...self::SIGNED, 'cpf' => '11144477735'];
        unset($body['signature']);
        $r = $this->act($t, 'sign', $body, $again);
        $this->assertSame(201, $r->getStatusCode(), $r->getContent());
        $this->assertNull(SignatureSigner::admin()->findOrFail($e['signers'][0]['id'])->signatureImage);
        $this->assertSame(409, $this->act($t, 'sign', $body, $again)->getStatusCode());
    }

    public function test_recusa_expiracao_e_evidencia_imutavel(): void
    {
        $e = $this->sent();
        $t = $this->token($e);
        $this->assertSame(201, $this->act($t, 'refuse', ['reason' => 'O conteúdo está incorreto'])->getStatusCode());
        $this->assertSame(409, $this->act($t, 'sign', self::SIGNED)->getStatusCode());
        $events = SignatureEvidence::admin()->where('envelopeId', $e['id'])->orderBy('seq')->get();
        $this->assertNull(Evidence::verifyChain($e['id'], $events));
        try {
            $events[0]->update(['text' => 'Alterado']);
            $this->fail('O gatilho deveria recusar.');
        } catch (\Illuminate\Database\QueryException $ex) {
            $this->assertStringContainsString('immutable', $ex->getMessage());
        }
        $expired = $this->sent();
        $et = $this->token($expired);
        $past = Evidence::dbTime(Evidence::nowMs()->subSecond());
        SignatureEnvelope::admin()->where('id', $expired['id'])->update(['expiresAt' => $past]);
        SignatureSigner::admin()->where('envelopeId', $expired['id'])->update(['tokenExpiresAt' => $past]);
        $this->assertSame(422, $this->act($et, 'sign', self::SIGNED)->getStatusCode());
        app(JobsService::class)->runNow('signature.maintenance');
        $this->assertSame('EXPIRED', $this->a['client']->get("/signatures/{$expired['id']}")->json('status'));
    }

    public function test_formato_do_hash_e_identico_ao_original(): void
    {
        $e = $this->create();
        $row = SignatureEvidence::admin()->where(['envelopeId' => $e['id'], 'seq' => 1])->firstOrFail();
        $this->assertSame(hash('sha256', 'genesis:'.$e['id']), $row->prevHash);
        // JSON canônica escrita à mão: chaves em ordem, sem espaços, data ISO com milissegundos.
        $payload = (array) $row->payload;
        ksort($payload);
        $canonical = '{"actor":"office:'.$this->a['user']->id.'","envelopeId":"'.$e['id'].'","occurredAt":"'.Evidence::iso($row->occurredAt).'","payload":'.json_encode($payload, JSON_UNESCAPED_SLASHES | JSON_UNESCAPED_UNICODE).',"prevHash":"'.$row->prevHash.'","seq":1,"type":"CREATED"}';
        $this->assertSame(hash('sha256', $canonical), $row->hash);
    }

    public function test_nao_publica_sem_selo_e_recupera_falha_definitiva(): void
    {
        $e = $this->sent();
        $t = $this->token($e);
        $this->assertSame(201, $this->act($t, 'sign', self::SIGNED)->getStatusCode());
        $this->padesUp = false;
        SignatureEnvelope::admin()->where('id', $e['id'])->update(['attempts' => 7, 'nextAttemptAt' => Evidence::dbTime(Evidence::nowMs()->subSecond())]);
        $this->seal($e['id']);
        $failed = $this->a['client']->get("/signatures/{$e['id']}")->json();
        $this->assertSame('FAILED', $failed['sealStatus']);
        $this->assertNotEmpty($failed['lastError']);
        $this->assertTrue($failed['chainIntact']);
        $this->assertSame(404, $this->a['client']->get("/signatures/{$e['id']}/files/FINAL")->getStatusCode());
        $this->assertSame(404, $this->pub('GET', "{$t}/final")->getStatusCode());
        $this->padesUp = true;
        $this->assertSame(201, $this->a['client']->post("/signatures/{$e['id']}/retry")->getStatusCode());
        $this->seal($e['id']);
        $ready = $this->a['client']->get("/signatures/{$e['id']}")->json();
        $this->assertSame('READY', $ready['sealStatus'], (string) $ready['lastError']);
    }

    /** seal.service: sem certificado instalado, ou com ele vencido, o selo não é aplicado nem publicado e volta a ser tentado. */
    public function test_selo_aguarda_certificado_pronto_e_valido(): void
    {
        $e = $this->sent();
        $t = $this->token($e);
        $this->assertSame(201, $this->act($t, 'sign', self::SIGNED)->getStatusCode());
        $due = static fn () => SignatureEnvelope::admin()->where('id', $e['id'])->update(['nextAttemptAt' => Evidence::dbTime(Evidence::nowMs()->subSecond())]);

        foreach ([[false, '2099-01-01T00:00:00Z', 'Instale o certificado do selo'], [true, '2020-01-01T00:00:00Z', 'O certificado do selo expirou.']] as [$ready, $notAfter, $message]) {
            [$this->certificateReady, $this->certificateNotAfter] = [$ready, $notAfter];
            $due();
            $this->seal($e['id']);
            $pending = $this->a['client']->get("/signatures/{$e['id']}")->json();
            $this->assertNotSame('READY', $pending['sealStatus'], $message);
            $this->assertStringContainsString($message, (string) $pending['lastError']);
            $this->assertSame(404, $this->a['client']->get("/signatures/{$e['id']}/files/FINAL")->getStatusCode());
            $this->assertSame(404, $this->pub('GET', "{$t}/final")->getStatusCode());
        }
        $this->assertGreaterThanOrEqual(2, SignatureEnvelope::admin()->find($e['id'])->attempts);

        [$this->certificateReady, $this->certificateNotAfter] = [true, '2099-01-01T00:00:00Z'];
        $due();
        $this->seal($e['id']);
        $ready = $this->a['client']->get("/signatures/{$e['id']}")->json();
        $this->assertSame('READY', $ready['sealStatus'], (string) $ready['lastError']);
        $this->assertSame(200, $this->a['client']->get("/signatures/{$e['id']}/files/FINAL")->getStatusCode());
    }

    public function test_sela_e_verifica_publicamente_com_localizacao(): void
    {
        $e = $this->sent();
        $t = $this->token($e);
        $r = $this->act($t, 'sign', [...self::SIGNED, 'location' => ['status' => 'GRANTED', 'latitude' => -23.5505199321234, 'longitude' => -46.6333094123456, 'accuracy' => 12.5]]);
        $this->assertSame(201, $r->getStatusCode(), $r->getContent());
        $this->seal($e['id']);
        $detail = $this->a['client']->get("/signatures/{$e['id']}")->json();
        $this->assertSame('READY', $detail['sealStatus'], (string) $detail['lastError']);
        $this->assertTrue($detail['sealInfo']['isTest']);
        $this->assertSame('Teste', $detail['sealInfo']['holder']);
        $this->assertTrue($detail['chainIntact']);
        $final = $this->a['client']->get("/signatures/{$e['id']}/files/FINAL");
        $this->assertSame(200, $final->getStatusCode());
        $this->assertSame('sandbox', $final->headers->get('Content-Security-Policy'));
        $bytes = $final->getContent();
        $verification = $this->pub('POST', 'verify', ['code' => $e['publicCode'], 'sha256' => hash('sha256', $bytes)]);
        $this->assertSame(201, $verification->getStatusCode(), $verification->getContent());
        $this->assertTrue($verification->json('fileMatches'));
        $this->assertTrue($verification->json('chainIntact'));
        $this->assertSame('Maria S.', $verification->json('signers.0.name'));
        $this->assertNotSame(self::SIGNED['cpf'], $verification->json('signers.0.cpf'));
        $this->assertStringNotContainsString('signedIp', $verification->getContent());
        $this->assertFalse($this->pub('POST', 'verify', ['code' => $e['publicCode'], 'sha256' => str_repeat('a', 64)])->json('fileMatches'));
        $replacement = $this->a['client']->upload("/documents/{$detail['signedDocumentId']}/file", 'file', self::pdf(), 'Substituto.pdf', ['description' => 'Tentativa']);
        $this->assertSame('SIGNED_DOCUMENT_IMMUTABLE', $replacement->json('error.code'));
        $this->assertSame($bytes, $this->pub('GET', "{$t}/final")->getContent());
        $this->assertSame(200, $this->a['client']->get("/signatures/{$e['id']}/files/REPORT")->getStatusCode());
        $colleague = $this->addMember($this->a['tenant']->id, 'COLLABORATOR');
        $this->assertSame(403, $colleague['client']->get("/signatures/{$e['id']}/files/REPORT")->getStatusCode());
        $this->assertSame(200, $colleague['client']->get("/signatures/{$e['id']}/files/FINAL")->getStatusCode());
        $this->assertNull(SignatureEnvelope::admin()->findOrFail($e['id'])->finalNoticeDueAt);
        $this->assertSame(200, $this->a['client']->del("/signatures/{$e['id']}")->getStatusCode());
        $this->assertSame(201, $this->pub('POST', 'verify', ['code' => $e['publicCode']])->getStatusCode());
    }

    public function test_lease_impede_selo_duplicado_e_manutencao_retoma(): void
    {
        $e = $this->sent();
        $t = $this->token($e);
        $this->assertSame(201, $this->act($t, 'sign', self::SIGNED)->getStatusCode());
        // Simula a queda depois de assumir o selo: tentativa consumida e lease no futuro.
        SignatureEnvelope::admin()->where('id', $e['id'])->update(['attempts' => 1, 'nextAttemptAt' => Evidence::dbTime(Evidence::nowMs()->addMinutes(14))]);
        $jobs = app(JobsService::class);
        $jobs->runNow('signature.maintenance');
        $this->assertSame(1, SignatureEnvelope::admin()->findOrFail($e['id'])->attempts);
        $this->assertSame(404, $this->a['client']->get("/signatures/{$e['id']}/files/FINAL")->getStatusCode());
        SignatureEnvelope::admin()->where('id', $e['id'])->update(['nextAttemptAt' => Evidence::dbTime(Evidence::nowMs()->subSecond())]);
        $jobs->runNow('signature.maintenance');
        $jobs->runNow('signature.maintenance');
        $ready = SignatureEnvelope::admin()->findOrFail($e['id']);
        $this->assertSame('READY', $ready->sealStatus, (string) $ready->lastError);
        $this->assertSame(2, $ready->attempts);
        $this->assertNull($ready->nextAttemptAt);
        $this->assertSame(1, SignatureArtifact::admin()->where(['envelopeId' => $e['id'], 'kind' => 'FINAL'])->count());
        $this->assertSame(1, SignatureArtifact::admin()->where(['envelopeId' => $e['id'], 'kind' => 'REPORT'])->count());
        $this->assertSame(1, SignatureEvidence::admin()->where(['envelopeId' => $e['id'], 'type' => 'SEALED'])->count());
    }

    /** @param list<array{string, string}> $files */
    private function uploadMany(array $files, array $data, array $headers = []): TestResponse
    {
        $uploaded = [];
        foreach ($files as [$bytes, $name]) {
            $tmp = tempnam(sys_get_temp_dir(), 'up');
            file_put_contents($tmp, $bytes);
            $uploaded[] = new UploadedFile($tmp, $name, null, null, true);
        }
        $server = ['HTTP_ACCEPT' => 'application/json', 'HTTP_X_CSRF_TOKEN' => 'teste-csrf-token', 'CONTENT_TYPE' => 'multipart/form-data; boundary=x'];
        foreach ($headers as $k => $v) {
            $server['HTTP_'.strtoupper(str_replace('-', '_', $k))] = $v;
        }
        $token = \App\Core\Support\Crypto::token(32);
        \App\Models\Session::admin()->create(['id' => \App\Core\Support\Crypto::sha256($token), 'kind' => 'APP', 'userId' => $this->a['user']->id, 'tenantId' => $this->a['tenant']->id, 'expiresAt' => Carbon::now()->addHours(12), 'absoluteExpiresAt' => Carbon::now()->addDay()]);

        return $this->call('POST', '/api/v1/signatures/upload', ['envelope' => json_encode($data)], ['orvya_sid' => $token, 'orvya_csrf' => 'teste-csrf-token'], ['files' => $uploaded], $server);
    }

    private function orvyaDocument(string $bytes, string $name): string
    {
        $r = $this->a['client']->upload('/documents', 'files', $bytes, $name, ['description' => $name]);
        $this->assertSame(201, $r->getStatusCode(), $r->getContent());

        return $r->json('0.id');
    }

    private function engine(string $path, array $payload): array
    {
        return app(\App\Core\Services\EngineClient::class)->json($path, $payload);
    }

    public function test_varios_documentos_geram_uma_via_por_documento(): void
    {
        $two = self::pdf([[595, 842], [595, 842]]);
        $one = self::pdf([[842, 595]]);
        $three = self::pdf([[400, 500], [400, 500], [400, 500]]);
        $documentId = $this->orvyaDocument($three, 'Anexo.pdf');
        $created = $this->uploadMany([[$two, 'Contrato.pdf'], [$one, 'Procuracao.pdf']], [...self::input(), 'sources' => [['upload' => 1], ['documentId' => $documentId], ['upload' => 0]]]);
        $this->assertSame(201, $created->getStatusCode(), $created->getContent());
        $e = $created->json();
        $this->assertSame('Procuracao', $e['title']);
        $this->assertSame([['Procuracao', 1], ['Anexo', 3], ['Contrato', 2]], array_map(static fn ($d) => [$d['title'], $d['pages']], $e['documents']));
        $this->assertCount(3, array_unique(array_column($e['documents'], 'publicCode')));
        $this->assertCount(6, $e['pages']);
        $this->assertCount(1, array_filter($e['artifacts'], static fn ($a) => $a['kind'] === 'COMBINED'));
        $place = $this->a['client']->put("/signatures/{$e['id']}/fields", ['version' => $e['fieldsVersion'], 'fields' => array_map(static fn ($page) => ['signerId' => $e['signers'][0]['id'], 'type' => 'SIGNATURE', 'page' => $page, 'x' => 10, 'y' => 10, 'w' => 100, 'h' => 40, 'required' => true], [1, 4, 6])]);
        $this->assertSame(200, $place->getStatusCode(), $place->getContent());
        $this->assertSame(201, $this->a['client']->post("/signatures/{$e['id']}/send")->getStatusCode());
        $t = $this->token($e);
        $state = $this->pub('GET', $t);
        $this->assertSame('Procuracao', $state->json('title'));
        $this->assertSame([], $state->json('documents'));
        $this->assertStringNotContainsString('Contrato', $state->getContent());
        $reading = $this->pub('GET', "{$t}/document");
        $this->assertSame(200, $reading->getStatusCode());
        $pages = $this->engine('/v1/signatures/pages', ['pdfBase64' => base64_encode($reading->getContent())])['pages'];
        $this->assertCount(6, $pages);
        $done = $this->act($t, 'sign', self::SIGNED);
        $this->assertSame(201, $done->getStatusCode(), $done->getContent());
        $this->assertSame(409, $this->act($t, 'sign', self::SIGNED)->getStatusCode());
        $this->seal($e['id']);
        $detail = $this->a['client']->get("/signatures/{$e['id']}")->json();
        $this->assertSame('READY', $detail['sealStatus'], (string) $detail['lastError']);
        $finals = array_values(array_filter($detail['artifacts'], static fn ($a) => $a['kind'] === 'FINAL'));
        $positions = array_column($finals, 'position');
        sort($positions);
        $this->assertSame([0, 1, 2], $positions);
        $this->assertSame($detail['documents'][0]['signedDocumentId'], $detail['signedDocumentId']);
        $after = $this->pub('GET', $t);
        $this->assertSame(['Procuracao', 'Anexo', 'Contrato'], array_column($after->json('documents'), 'title'));
        foreach ([[0, 842], [1, 400], [2, 595]] as [$position, $width]) {
            $final = $this->pub('GET', "{$t}/final?position={$position}");
            $this->assertSame(200, $final->getStatusCode(), $final->getContent());
            $this->assertStringContainsString(rawurlencode($detail['documents'][$position]['title'].'-assinado.pdf'), (string) $final->headers->get('Content-Disposition'));
            $count = $this->engine('/v1/signatures/pages', ['pdfBase64' => base64_encode($final->getContent())])['pages'];
            $this->assertGreaterThan($detail['documents'][$position]['pages'], count($count));
            $this->assertEquals($width, $count[0]['w']);
            $hash = hash('sha256', $final->getContent());
            $byFile = $this->pub('POST', 'verify', ['sha256' => $hash]);
            $this->assertSame($detail['documents'][$position]['title'], $byFile->json('title'));
        }
        $this->assertSame(404, $this->pub('GET', "{$t}/final?position=3")->getStatusCode());
        $this->assertSame(422, $this->a['client']->post('/signatures', [...self::input()])->getStatusCode());
    }

    public function test_limita_documentos_repetidos_e_idempotencia(): void
    {
        $one = self::pdf();
        $ids = [];
        for ($i = 0; $i <= 5; $i++) {
            $ids[] = $this->orvyaDocument($one, "Documento {$i}.pdf");
        }
        $tooMany = $this->a['client']->post('/signatures', [...self::input(), 'documentIds' => $ids]);
        $this->assertSame(422, $tooMany->getStatusCode());
        $this->assertStringContainsString('no máximo 5 documentos', $tooMany->getContent());
        $this->assertSame(422, $this->a['client']->post('/signatures', [...self::input(), 'documentIds' => [$ids[0], $ids[0]]])->getStatusCode());
        $this->assertGreaterThanOrEqual(400, $this->uploadMany(array_fill(0, 6, [$one, 'Arquivo.pdf']), self::input())->getStatusCode());
        $ok = $this->a['client']->post('/signatures', [...self::input(), 'documentIds' => array_slice($ids, 0, 5)]);
        $this->assertSame(201, $ok->getStatusCode(), $ok->getContent());
        $this->assertCount(5, $ok->json('documents'));

        $key = '6f1a2b3c-4d5e-4f60-8a7b-'.bin2hex(random_bytes(6));
        $name = 'Repetido '.self::uid();
        $files = [[$one, "{$name} A.pdf"], [self::pdf([[595, 842], [595, 842]]), "{$name} B.pdf"]];
        $first = $this->uploadMany($files, self::input(), ['Idempotency-Key' => $key]);
        $this->assertSame(201, $first->getStatusCode(), $first->getContent());
        $second = $this->uploadMany($files, self::input(), ['Idempotency-Key' => $key]);
        $this->assertSame($first->json('id'), $second->json('id'));
        $count = \App\Models\Document::admin()->where('tenantId', $this->a['tenant']->id)->whereNull('deletedAt')->where('fileName', 'like', "{$name}%")->count();
        $this->assertSame(2, $count);
    }

    public function test_solta_arquivos_quando_envelope_falha(): void
    {
        $name = 'Falha'.self::uid();
        $r = $this->uploadMany([[self::pdf(), "{$name}A.pdf"], ['não é um pdf', "{$name}B.pdf"]], self::input());
        $this->assertSame(422, $r->getStatusCode(), $r->getContent());
        $this->assertSame(0, \App\Models\Document::admin()->where('tenantId', $this->a['tenant']->id)->whereNull('deletedAt')->where('fileName', 'like', "{$name}%")->count());
    }

    public function test_quem_nao_ve_um_documento_nao_ve_o_envelope(): void
    {
        $member = $this->addMember($this->a['tenant']->id, 'SUPERVISED_LAWYER');
        $open = $this->orvyaDocument(self::pdf(), 'Publico.pdf');
        $hidden = $this->orvyaDocument(self::pdf(), 'Sigiloso.pdf');
        $matter = \App\Models\Matter::admin()->create(['tenantId' => $this->a['tenant']->id, 'type' => 'CASE', 'title' => 'Processo sigiloso', 'visibility' => 'PRIVATE', 'responsibleId' => $this->a['user']->id, 'createdById' => $this->a['user']->id]);
        \App\Models\Document::admin()->findOrFail($hidden)->update(['matterId' => $matter->id]);
        $e = $this->a['client']->post('/signatures', [...self::input(), 'documentIds' => [$open, $hidden]]);
        $this->assertSame(201, $e->getStatusCode(), $e->getContent());
        $this->assertSame(404, $member['client']->get('/signatures/'.$e->json('id'))->getStatusCode());
        $this->assertSame([], $member['client']->get("/signatures?matterId={$matter->id}")->json('items'));
        $this->assertSame(422, $member['client']->post('/signatures', [...self::input(), 'documentIds' => [$open, $hidden]])->getStatusCode());
        $listed = $this->a['client']->get("/signatures?documentId={$hidden}");
        $this->assertContains($e->json('id'), array_column($listed->json('items'), 'id'));
    }

    public function test_convite_automatico_sai_uma_vez_e_foto_so_para_quem_administra(): void
    {
        $email = 'convite-'.self::uid().'@teste.local';
        $e = $this->sent(self::input([self::signer('Ana Lima', ['delivery' => 'EMAIL', 'email' => $email, 'requireIdPhotos' => true])]));
        $signerId = $e['signers'][0]['id'];
        $jobs = app(JobsService::class);
        $jobs->runNow('signature.invite', ['tenantId' => $this->a['tenant']->id, 'signerId' => $signerId]);
        $jobs->runNow('signature.invite', ['tenantId' => $this->a['tenant']->id, 'signerId' => $signerId]);
        $sentInvites = OutboundMessage::admin()->where(['template' => 'signature.invite', 'to' => $email])->get();
        $this->assertCount(1, $sentInvites);
        $this->assertStringContainsString('/assinar/', $sentInvites[0]->payload['html']);
        $this->assertNotNull(SignatureSigner::admin()->findOrFail($signerId)->lastInviteAt);
        preg_match('#/assinar/([A-Za-z0-9_-]+)#', $sentInvites[0]->payload['html'], $m);
        $photo = $this->act($m[1], 'id-photos', ['side' => 'FRONT', 'image' => self::PNG]);
        $this->assertSame(201, $photo->getStatusCode(), $photo->getContent());
        $this->assertSame('CNH', $this->pub('GET', $m[1])->json('idPhotos.0.kind'));
        $download = $this->a['client']->get("/signatures/{$e['id']}/signers/{$signerId}/id-photos/FRONT");
        $this->assertSame(200, $download->getStatusCode());
        $this->assertSame('image/png', $download->headers->get('Content-Type'));
        $this->assertSame(404, $this->a['client']->get("/signatures/{$e['id']}/signers/{$signerId}/id-photos/LADO")->getStatusCode());
        $colleague = $this->addMember($this->a['tenant']->id, 'COLLABORATOR');
        $this->assertSame(403, $colleague['client']->get("/signatures/{$e['id']}/signers/{$signerId}/id-photos/FRONT")->getStatusCode());
    }

    public function test_lote_e_certificado_da_plataforma(): void
    {
        $e = $this->create();
        $batch = $this->a['client']->post('/signatures/batch', ['ids' => [$e['id'], 'c'.str_repeat('z', 24)], 'action' => 'CANCEL', 'reason' => 'Motivo válido']);
        $this->assertSame(201, $batch->getStatusCode(), $batch->getContent());
        $this->assertSame(1, $batch->json('succeeded'));
        $this->assertCount(1, $batch->json('failed'));
        $sa = $this->createSuperAdmin();
        $status = $sa['client']->get('/platform/signature-certificate');
        $this->assertSame(200, $status->getStatusCode(), $status->getContent());
        $this->assertTrue($status->json('connected'));
        $this->assertSame(404, $this->a['client']->get('/platform/signature-certificate')->getStatusCode());
        config(['orvya.pades.admin_token' => null]);
        $noToken = $sa['client']->post('/platform/signature-certificate', ['certificate' => base64_encode('pfx'), 'password' => 'segredo']);
        $this->assertSame('CERTIFICATE_MANAGEMENT_UNAVAILABLE', $noToken->json('error.code'), $noToken->getContent());
        config(['orvya.pades.admin_token' => 'admin-teste']);
        $rejected = $sa['client']->post('/platform/signature-certificate', ['certificate' => base64_encode('pfx'), 'password' => 'errada']);
        $this->assertSame('CERT_INVALID', $rejected->json('error.code'), $rejected->getContent());
        Http::assertSent(static fn (Request $r) => str_ends_with($r->url(), '/v1/certificate') && $r->hasHeader('X-Pades-Admin-Token', 'admin-teste') && $r['pfxBase64'] === base64_encode('pfx'));
        $this->assertSame(422, $sa['client']->post('/platform/signature-certificate', ['certificate' => '***', 'password' => 'x'])->getStatusCode());
    }
}
