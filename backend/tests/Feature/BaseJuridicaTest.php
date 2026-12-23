<?php

namespace Tests\Feature;

use App\Core\Services\SettingsService;
use App\Models\LegalKnowledgeSection;
use App\Models\LegalKnowledgeVersion;
use App\Modules\Captain\LegalBase\LegalBaseService;
use App\Modules\Captain\Office\OfficePolicy;
use Tests\TestCase;

/**
 * Super Admin › Assistente › Base jurídica: a versão enviada é guardada sem valer, só vale depois de ativada e a
 * anterior volta com um clique. A base é comum a todos os escritórios: cada teste devolve a versão ativa e apaga a que enviou.
 */
class BaseJuridicaTest extends TestCase
{
    private const URL = '/superadmin/captain/legal-base';

    private ?string $activeId = null;

    private ?string $uploadedId = null;

    protected function setUp(): void
    {
        parent::setUp();
        $this->activeId = LegalKnowledgeVersion::admin()->where('isActive', true)->value('id');
    }

    protected function tearDown(): void
    {
        if ($this->uploadedId !== null) {
            LegalKnowledgeVersion::admin()->where('id', $this->uploadedId)->delete();
        }
        LegalKnowledgeVersion::admin()->where('id', $this->activeId)->update(['isActive' => true]);
        app(SettingsService::class)->remove(OfficePolicy::KEY);
        parent::tearDown();
    }

    public function test_versao_enviada_fica_guardada_sem_valer(): void
    {
        $sa = $this->createSuperAdmin()['client'];
        $file = "# BASE DE TESTE\n\n| Versão | 9.0, de 23/12/2026 |\n\n# PARTE 0 — CONFIGURAÇÃO\n\n## 0.1. Dados\n\nTexto ".self::uid()
            ."\n\n# PARTE 1 — REGRAS\n\n## 1.1. Regra\n\nTexto\n\n## 1.2. Regra\n\nTexto\n\n# PARTE 2 — MÉTODO\n\n## 2.1. Passo\n\nTexto\n";
        $last = (int) LegalKnowledgeVersion::admin()->max('version');
        $sent = $sa->upload(self::URL.'/versions', 'file', $file, 'base-de-teste.md')->assertSuccessful();
        $this->uploadedId = $sent->json('version.id');

        $sent->assertJsonPath('version.version', $last + 1)->assertJsonPath('version.isActive', false)->assertJsonPath('version.label', '9.0')->assertJsonPath('version.sectionCount', 5);
        $this->assertSame($this->activeId, LegalKnowledgeVersion::admin()->where('isActive', true)->value('id'));
        $sa->upload(self::URL.'/versions', 'file', $file, 'base-de-teste.md')->assertStatus(422)->assertJsonPath('error.code', 'LEGAL_BASE_DUPLICATE');
    }

    public function test_versao_2_entra_sem_ativar_e_os_trechos_de_prazo_cabem_com_os_orcamentos_indicados(): void
    {
        $sa = $this->createSuperAdmin()['client'];
        $file = (string) file_get_contents(resource_path('captain/base-juridica-v2.md'));
        $sa->upload(self::URL.'/preview', 'file', $file, 'base-juridica-v2.md')->assertSuccessful()
            ->assertJsonPath('label', '2.0')->assertJsonPath('baseDate', '2026-12-23')->assertJsonPath('sectionCount', 139)->assertJsonPath('warnings', []);
        $sent = $sa->upload(self::URL.'/versions', 'file', $file, 'base-juridica-v2.md')->assertSuccessful()->assertJsonPath('version.isActive', false);
        $this->uploadedId = $sent->json('version.id');

        // A versão 1 continua em uso, e os trechos gravados são os mesmos, na mesma ordem.
        $this->assertSame($this->activeId, LegalKnowledgeVersion::admin()->where('isActive', true)->value('id'));
        $numbers = static fn (?string $id) => LegalKnowledgeSection::admin()->where('versionId', $id)->orderBy('position')->pluck('number')->all();
        $this->assertSame($numbers($this->activeId), $numbers($this->uploadedId));

        // Com os orçamentos padrão, a tela diz antes de ativar o que cada uso deixaria de levar e quanto resolveria.
        $view = static fn () => collect($sa->get(self::URL)->assertOk()->json('versions'))->keyBy('id');
        $left = collect($view()[$this->uploadedId]['leftOut'])->keyBy('use');
        $this->assertSame([], $view()[$this->activeId]['leftOut']);
        $this->assertEqualsCanonicalizing(['Triagem de publicações (automática e pelo botão)', 'Conversa: Calcular prazo', 'Conversa: Triagem de publicações'], $left->keys()->all());
        $triage = $left['Triagem de publicações (automática e pelo botão)'];
        $this->assertSame(['triageBudget', 2000, 4441], [$triage['setting'], $triage['budget'], $triage['needed']]);
        $this->assertStringStartsWith('4.1 ', $triage['sections'][0]);
        $this->assertSame(['budget', 6000, 7241], [$left['Conversa: Triagem de publicações']['setting'], $left['Conversa: Triagem de publicações']['budget'], $left['Conversa: Triagem de publicações']['needed']]);

        // Com os orçamentos de docs/captain-base-juridica.md, as seções fixadas da triagem e das publicações entram todas.
        $sa->post(self::URL.'/versions/'.$this->uploadedId.'/activate')->assertSuccessful();
        $sa->put(self::URL.'/settings', ['budget' => 8000, 'triageBudget' => 5000])->assertOk();
        $this->assertSame([], $view()[$this->uploadedId]['leftOut']);
        $legal = app()->make(LegalBaseService::class);
        $this->assertSame($this->uploadedId, $legal->active()?->id);
        $found = static fn (string $mode, array $pins) => array_column($legal->search('', $legal->budgetFor($mode)['budget'], $pins), 'number');
        $this->assertSame(['4.1'], $found(LegalBaseService::TRIAGE, ['4.1']));
        $this->assertSame(['4.1', '4.2', '4.4'], $found(LegalBaseService::STANDARD, ['4.1', '4.2', '4.4']));
        $this->assertSame(['4.1', '4.2', '2.10'], $found(LegalBaseService::STANDARD, ['4.1', '4.2', '2.10']));

        $sa->post(self::URL.'/rollback')->assertSuccessful();
        $this->assertSame($this->activeId, LegalKnowledgeVersion::admin()->where('isActive', true)->value('id'));
    }
}
