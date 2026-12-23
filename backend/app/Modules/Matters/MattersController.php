<?php

namespace App\Modules\Matters;

use App\Core\Errors\Errors;
use App\Core\Http\Attributes\AllowImpersonationWrite;
use App\Core\Http\Attributes\AllowReadOnly;
use App\Core\Http\Attributes\HttpCode;
use App\Core\Http\Attributes\RequireOffice;
use App\Core\Http\Controller;
use App\Core\Http\Http;
use App\Core\Services\AuditService;
use App\Core\Shared\Schemas\Common;
use App\Core\Support\SheetTemplate;
use App\Core\Validation\Schema;
use App\Models\Matter;
use App\Modules\Contacts\ContactsController;
use Illuminate\Http\Request;
use stdClass;

/** Processos e casos (matters.controller.ts). */
class MattersController extends Controller
{
    public function __construct(
        private MattersService $svc,
        private MatterOverviewService $overviewSvc,
        private MatterImport $importer,
    ) {}

    private static function zb(Schema $schema): mixed
    {
        return MattersUtil::zb($schema, Controller::rawBody(request()));
    }

    /** @return array<string, string> */
    private static function flatQuery(): array
    {
        return (array) MattersUtil::zb(Common::flatQuerySchema(), request()->query->all());
    }

    /** `?filters=<json>` (mesmo formato do corpo de POST /matters/search) para exportação e impressão. */
    private static function parseFilters(?string $raw): array
    {
        $value = [];
        if ($raw !== null && $raw !== '') {
            // Só objeto JSON é aceito; array, texto, número e null reprovam em `matterFiltersSchema`.
            $object = json_decode($raw, false, 512, JSON_BIGINT_AS_STRING);
            if (json_last_error() !== JSON_ERROR_NONE || ! $object instanceof stdClass) {
                throw Errors::field('filters', 'Filtros inválidos');
            }
            $value = json_decode($raw, true, 512, JSON_BIGINT_AS_STRING);
        }
        $result = Schemas::matterFilters()->safeParse($value);
        if (! $result['success']) {
            throw Errors::field('filters', 'Filtros inválidos');
        }

        return $result['data'];
    }

    /** Leitura: vai por POST porque os filtros vão no corpo. Por isso abre também no modo somente leitura. */
    #[AllowReadOnly]
    #[AllowImpersonationWrite]
    #[HttpCode(200)]
    public function search()
    {
        return $this->svc->search(self::zb(Schemas::matterSearch()));
    }

    public function export()
    {
        $q = self::flatQuery();

        return Http::sendFile($this->overviewSvc->exportXlsx(self::parseFilters($q['filters'] ?? null), $q['sort'] ?? null), 'processos-'.Http::stamp().'.xlsx', Http::XLSX);
    }

    public function print()
    {
        $q = self::flatQuery();
        $kind = isset($q['kind']) && in_array($q['kind'], ['FICHA', 'LISTA', 'RESUMO'], true) ? $q['kind'] : 'LISTA';
        ['buf' => $buf, 'name' => $name] = $this->overviewSvc->print($kind, self::parseFilters($q['filters'] ?? null), $q['sort'] ?? null);

        return Http::sendFile($buf, $name, Http::PDF);
    }

    #[HttpCode(202)]
    public function bulk()
    {
        return $this->svc->enqueueBulk(self::zb(Schemas::matterBulk()));
    }

    public function create()
    {
        return $this->svc->create(self::zb(Schemas::matter()));
    }

    /** Importação de processos por planilha de números CNJ (e cliente). */
    #[HttpCode(200)]
    #[RequireOffice('records.create')]
    public function import()
    {
        $file = $this->uploaded('file', 5 * 1024 * 1024);
        $mapping = ContactsController::mapping();

        // Processos e clientes cadastrados pela planilha entram no histórico com a origem "importação".
        return AuditService::as('IMPORT', fn () => $this->importer->import($file, $mapping));
    }

    #[HttpCode(200)]
    #[RequireOffice('records.create')]
    public function importPreview()
    {
        return $this->importer->preview($this->uploaded('file', 5 * 1024 * 1024));
    }

    public function importTemplate()
    {
        $format = request()->query('format') === 'csv' ? 'csv' : 'xlsx';
        $file = SheetTemplate::build($format, ['numero_cnj', 'cliente', 'cpf_cnpj'], [
            ['1000589-21.2026.8.26.0100', 'Maria da Silva', '529.982.247-25'],
            ['0001234-56.2025.5.02.0001', '', ''],
        ]);

        return Http::sendFile($file, "modelo-processos.$format", $format === 'csv' ? Http::CSV : Http::XLSX);
    }

    #[HttpCode(200)]
    #[RequireOffice('records.create')]
    public function lookup()
    {
        return $this->svc->lookup(self::zb(Schemas::matterLookup()));
    }

    public function get(string $id)
    {
        return $this->svc->get($id);
    }

    /** Linha que se expande na lista: próximos prazos e audiências, cobranças em aberto e partes. */
    public function peek(string $id)
    {
        return app(RecordPeek::class)->matter($id);
    }

    public function update(Request $request, string $id)
    {
        $teamless = Matter::query()->where('id', $id)->where('visibility', 'TEAM')->whereNull('teamId')->exists();

        return $this->svc->update($id, self::zb(Schemas::matter(MatterParties::stored($id), $teamless)), MattersUtil::parseIfMatch($request->header('if-match')));
    }

    #[HttpCode(204)]
    public function remove(string $id)
    {
        $this->svc->remove($id);
    }

    #[HttpCode(200)]
    public function close(string $id)
    {
        return $this->svc->setStatus($id, 'CLOSED');
    }

    #[HttpCode(200)]
    public function reopen(string $id)
    {
        return $this->svc->setStatus($id, 'ACTIVE');
    }

    public function important(string $id)
    {
        return $this->svc->setImportant($id, self::zb(Schemas::matterImportant())['important']);
    }

    public function banner(string $id)
    {
        return $this->svc->setHonoraryBanner($id, self::zb(Schemas::matterHonoraryBanner())['dismissed']);
    }

    public function overview(string $id)
    {
        return $this->overviewSvc->overview($id);
    }

    public function report(string $id)
    {
        ['buf' => $buf, 'name' => $name] = $this->overviewSvc->report($id);

        return Http::sendFile($buf, $name, Http::PDF);
    }

    // ------------------------------------------------ partes

    public function exportParties(string $id)
    {
        ['buf' => $buf, 'name' => $name] = $this->overviewSvc->exportParties($id);

        return Http::sendFile($buf, $name, Http::XLSX);
    }

    public function parties(string $id)
    {
        return $this->svc->listParties($id);
    }

    public function addParty(string $id)
    {
        return $this->svc->addParty($id, self::zb(Schemas::matterPartyUpsert()));
    }

    public function updateParty(string $id, string $partyId)
    {
        return $this->svc->updateParty($id, $partyId, self::zb(Schemas::matterPartyUpsert()));
    }

    public function removeParty(string $id, string $partyId)
    {
        return $this->svc->removeParty($id, $partyId);
    }

    // ------------------------------------------------ instâncias / tribunal

    public function instances(string $id)
    {
        return $this->svc->listInstances($id);
    }

    public function addInstance(string $id)
    {
        return $this->svc->addInstance($id, self::zb(Schemas::matterInstance()));
    }

    #[HttpCode(200)]
    public function monitorInstance(string $id, string $instanceId)
    {
        return $this->svc->monitorInstance($id, $instanceId, true);
    }

    public function monitorInstanceOff(string $id, string $instanceId)
    {
        return $this->svc->monitorInstance($id, $instanceId, false);
    }

    public function currentInstance(string $id)
    {
        return $this->svc->setCurrentInstance($id, self::zb(Schemas::matterCurrentInstance())['instance']);
    }

    #[HttpCode(200)]
    public function link(string $id)
    {
        return $this->svc->linkCourt($id);
    }

    #[HttpCode(202)]
    public function sync(string $id)
    {
        return $this->svc->syncCourt($id);
    }

    public function unlink(string $id)
    {
        return $this->svc->unlinkCourt($id);
    }

    // ------------------------------------------------ apensos

    #[HttpCode(200)]
    public function attach(string $id)
    {
        return $this->svc->attach($id, self::zb(Schemas::matterAttach())['childId']);
    }

    #[HttpCode(200)]
    public function attachTo(string $id)
    {
        $this->svc->attach(self::zb(Schemas::matterAttachTo())['parentId'], $id);

        return $this->svc->get($id);
    }

    public function detach(string $id)
    {
        return $this->svc->detach($id);
    }
}
