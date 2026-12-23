<?php

namespace Tests\Feature;

use App\Models\LegalKnowledgeVersion;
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
}
