<?php

namespace Database\Seeders\Demo;

use App\Core\Shared\Validators;
use App\Core\Support\Js;
use App\Core\Support\Sanitize;
use App\Models\Contact;
use App\Models\Document;
use App\Models\DocumentTemplate;
use App\Models\Matter;
use App\Models\MatterParty;
use App\Modules\Documents\TemplatesService;
use App\Modules\Tenants\TemplatesSeed;

/** seed/demo/documents.ts: links externos e documentos padrão gerados a partir dos modelos (sem arquivos no storage). */
final class DemoDocuments
{
    private const LINKS = [
        ['https://www.cnj.jus.br/programas-e-acoes/processo-judicial-eletronico-pje/', 'Manual do PJe — acesso ao processo eletrônico'],
        ['https://www.planalto.gov.br/ccivil_03/_ato2015-2018/2015/lei/l13105.htm', 'Código de Processo Civil (Lei 13.105/2015)'],
        ['https://www.planalto.gov.br/ccivil_03/decreto-lei/del5452.htm', 'Consolidação das Leis do Trabalho (CLT)'],
        ['https://drive.example.com/pasta/provas-cliente', 'Pasta compartilhada com provas enviadas pelo cliente'],
    ];

    /** Partes clientes dos processos do seed (mesma consulta de documentos e faturamento). @return list<array{matterId: string, contactId: string}> */
    public static function clientParties(DemoContext $c): array
    {
        return $c->matterIds
            ? MatterParty::query()->whereIn('matterId', $c->matterIds)->where('isClient', true)->get(['matterId', 'contactId'])
                ->map(fn ($p) => ['matterId' => $p->matterId, 'contactId' => $p->contactId])->all()
            : [];
    }

    public static function seed(DemoContext $c): void
    {
        $users = array_column($c->users, 'id');
        $parties = self::clientParties($c);

        foreach (self::LINKS as $i => [$url, $description]) {
            $p = $parties[$i % max(1, count($parties))] ?? null;
            Document::query()->create([
                'tenantId' => $c->tenantId, 'kind' => 'LINK', 'description' => $description, 'url' => $url,
                'matterId' => $i < 2 ? null : ($p['matterId'] ?? null), 'contactId' => $i < 2 ? null : ($p['contactId'] ?? null),
                'responsibleId' => $c->pick($users), 'createdById' => $c->ownerId,
            ]);
        }

        // Escritórios novos não recebem modelos: a demonstração cria os de exemplo para gerar documentos.
        if (DocumentTemplate::query()->count() === 0) {
            DocumentTemplate::insertRows(array_map(fn ($t) => ['tenantId' => $c->tenantId, 'title' => $t['title'], 'contentHtml' => $t['html'], 'authorId' => $c->ownerId], TemplatesSeed::DOCUMENT_TEMPLATES_SEED));
        }
        $templates = DocumentTemplate::query()->orderBy('title')->get()->all();
        $today = TemplatesService::todayParts();
        $pf = array_values(array_filter($templates, fn ($t) => str_ends_with($t->title, 'PF')));
        foreach (array_slice($parties, 0, 5 * $c->scale) as $p) {
            $client = Contact::query()->where('id', $p['contactId'])->first();
            $matter = Matter::query()->where('id', $p['matterId'])->first();
            if (! $client || ! $matter) {
                continue;
            }
            $docs = is_array($client->documents) ? $client->documents : (array) ($client->documents ?? []);
            $isPj = $client->kind === 'COMPANY' || Js::truthy($docs['cnpj'] ?? null);
            $wanted = $isPj ? 'Procuração PJ' : 'Procuração PF';
            $tpl = null;
            foreach ($templates as $t) {
                if ($t->title === $wanted) {
                    $tpl = $t;
                    break;
                }
            }
            $tpl ??= $pf[0] ?? $templates[0] ?? null;
            if (! $tpl) {
                break;
            }
            $addresses = is_array($client->addresses) ? $client->addresses : [];
            $values = [
                'cliente.nome' => $client->name,
                'cliente.cpf' => Js::truthy($docs['cpf'] ?? null) ? Validators::formatCpfCnpj($docs['cpf']) : '',
                'cliente.cnpj' => Js::truthy($docs['cnpj'] ?? null) ? Validators::formatCpfCnpj($docs['cnpj']) : '',
                'cliente.endereco' => TemplatesService::formatAddress($addresses[0] ?? null),
                'cliente.nacionalidade' => $client->nationality ?? 'brasileiro(a)',
                'cliente.estado_civil' => $client->maritalStatus === 'MARRIED' ? 'casado(a)' : ($client->maritalStatus === 'SINGLE' ? 'solteiro(a)' : ''),
                'cliente.profissao' => $client->profession ?? '',
                'escritorio.nome' => $c->tenantName,
                'escritorio.documento' => '',
                'escritorio.oab' => '',
                'escritorio.endereco' => '',
                'escritorio.cidade' => 'São Paulo',
                'processo.titulo' => $matter->title,
                'processo.numero' => $matter->cnjNumber ? Validators::formatCnj($matter->cnjNumber) : '',
                'data.hoje' => $today['short'],
                'data.hoje_extenso' => $today['long'],
            ];
            $html = preg_replace_callback('/\{\{\s*([a-z_]+\.[a-z_]+)\s*\}\}/', static fn ($m) => Js::truthy($values[$m[1]] ?? null) ? $values[$m[1]] : '____________________', $tpl->contentHtml);
            Document::query()->create([
                'tenantId' => $c->tenantId, 'kind' => 'STANDARD', 'description' => "{$tpl->title} — {$client->name}", 'templateId' => $tpl->id,
                'contentHtml' => Sanitize::cleanHtml($html), 'matterId' => $matter->id, 'contactId' => $client->id,
                'responsibleId' => $matter->responsibleId, 'createdById' => $c->ownerId,
            ]);
        }
    }
}
