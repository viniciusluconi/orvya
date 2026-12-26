<?php

namespace Tests\Feature;

use App\Models\AuditLog;
use App\Models\Membership;
use App\Models\OutboundMessage;
use App\Models\Tenant;
use App\Modules\SupportMcp\AtendeIdentity;
use App\Modules\SupportMcp\AtendePreviews;
use App\Modules\SupportMcp\AtendeTools;
use ReflectionClass;

/** Ferramentas do atende.orvya.net: acesso, identidade por conversa, prévia e confirmação, perfil e auditoria. */
class AtendeToolsTest extends AtendeTestCase
{
    public function test_nao_existe_sem_configuracao_e_exige_o_token(): void
    {
        $this->tool('orvya_resumo_da_conta', [], $this->conversation(), 'outro')->assertStatus(401);
        $this->tool('excluir_escritorio', [], $this->conversation())->assertStatus(404);
        // A ponte antiga, com estorno e extensão do teste, não existe mais.
        $this->call('POST', '/api/v1/atende/ferramentas/estornar_fatura', [], [], [], ['CONTENT_TYPE' => 'application/json', 'HTTP_AUTHORIZATION' => 'Bearer '.self::TOKEN], '{}')->assertStatus(404);
        config(['orvya.atende_tools_token_hash' => null]);
        $this->tool('orvya_resumo_da_conta', [], $this->conversation())->assertStatus(404);
        $this->withHeader('Authorization', 'Bearer ')->getJson('/api/atende/ferramentas')->assertStatus(404);
    }

    public function test_as_definicoes_servem_para_o_cadastro_no_painel(): void
    {
        $list = $this->withHeader('Authorization', 'Bearer '.self::TOKEN)->getJson('/api/atende/ferramentas')->assertOk()->json('ferramentas');
        $this->assertSame(AtendeTools::names(), array_column($list, 'name'));
        $this->assertSame(count($list), count(array_unique(array_column($list, 'name'))));
        foreach ($list as $tool) {
            $this->assertMatchesRegularExpression('/^orvya_[a-z_]{1,58}$/D', $tool['name']);
            $this->assertFalse($tool['parameters']['additionalProperties'], $tool['name']);
            $this->assertEmpty(array_diff($tool['parameters']['required'], array_keys((array) $tool['parameters']['properties'])), $tool['name']);
            $this->assertDoesNotMatchRegularExpression('/estorno|cortesia|extens/i', $tool['name']);
        }
    }

    public function test_toda_ferramenta_anunciada_tem_quem_a_execute(): void
    {
        $class = new ReflectionClass(AtendeTools::class);
        $handlers = array_keys($class->getConstant('HANDLERS'));
        $this->assertEqualsCanonicalizing(array_values(array_diff(AtendeTools::names(), [...AtendeTools::IDENTITY, AtendeTools::PUBLIC, AtendeTools::CONFIRM])), $handlers);
        $this->assertEmpty(array_diff($class->getConstant('IMMEDIATE'), $handlers));
    }

    public function test_sem_identificacao_so_os_planos_respondem(): void
    {
        $owner = $this->createTenantWithOwner();
        foreach (['contact', 'visitor'] as $type) {
            $this->tool('orvya_resumo_da_conta', [], $this->conversation($type, ['X-Libredesk-Contact-Email' => $owner['email'], 'X-Libredesk-Contact-Verified' => 'true']))
                ->assertOk()->assertJsonPath('ok', false)->assertJsonPath('identificacao_necessaria', true);
        }
        foreach (array_diff(AtendeTools::names(), [...AtendeTools::IDENTITY, AtendeTools::PUBLIC]) as $name) {
            $this->tool($name, [], $this->conversation())->assertOk()->assertJsonPath('identificacao_necessaria', true);
        }
        $this->assertNotEmpty($this->ok('orvya_planos_disponiveis', [], $this->conversation())['planos']);
        // Sem a conversa ou o contato do servidor do painel, nada anda; e o modelo não manda identidade por argumento.
        $this->refused('orvya_resumo_da_conta', [], array_diff_key($this->conversation(), ['X-Libredesk-Conversation-UUID' => 1]));
        $this->refused('orvya_resumo_da_conta', [], ['X-Libredesk-Contact-Type' => 'agent'] + $this->conversation());
        $this->assertStringContainsString('desconhecido', $this->refused('orvya_resumo_da_conta', ['cliente' => $owner['user']->id], $this->conversation()));
    }

    public function test_o_codigo_liga_so_esta_conversa_a_conta(): void
    {
        $owner = $this->createTenantWithOwner();
        $talk = $this->conversation();
        $this->ok('orvya_identificar_pessoa', ['email' => '  '.strtoupper($owner['email']).' '], $talk);
        $code = $this->sentCode($owner['email']);
        $this->assertStringContainsString('incorreto', $this->refused('orvya_confirmar_codigo', ['codigo' => $code === '000000' ? '111111' : '000000'], $talk));
        // O mesmo contato em outra conversa não usa o código desta.
        $other = ['X-Libredesk-Conversation-UUID' => $this->conversation()['X-Libredesk-Conversation-UUID']] + $talk;
        $this->refused('orvya_confirmar_codigo', ['codigo' => $code], $other);
        $this->assertSame($owner['email'], $this->ok('orvya_confirmar_codigo', ['codigo' => substr($code, 0, 3).' '.substr($code, 3)], $talk)['pessoa']['email']);
        $this->assertStringContainsString('pendente', $this->refused('orvya_confirmar_codigo', ['codigo' => $code], $talk));

        $summary = $this->ok('orvya_resumo_da_conta', [], $talk);
        $this->assertSame($owner['email'], $summary['pessoa']['email']);
        $this->assertSame($owner['tenant']->name, $summary['escritorio_da_conversa']['nome']);
        $this->tool('orvya_resumo_da_conta', [], $other)->assertJsonPath('identificacao_necessaria', true);
        $this->travel(AtendeIdentity::LINK_SECONDS + 60)->seconds();
        $this->tool('orvya_resumo_da_conta', [], $talk)->assertJsonPath('identificacao_necessaria', true);
    }

    public function test_esquecer_a_identidade_apaga_tambem_a_previa(): void
    {
        $owner = $this->createTenantWithOwner();
        $talk = $this->identified($owner['email']);
        $this->ok('orvya_atualizar_dados_da_conta', ['telefone' => '4530001122'], $talk);
        $this->ok('orvya_esquecer_identidade', [], $talk);
        $this->tool('orvya_confirmar', [], $this->next($talk))->assertJsonPath('identificacao_necessaria', true);
        $this->identify($talk, $owner['email']);
        $this->travel(AtendePreviews::MIN_SECONDS + 1)->seconds();
        $this->assertStringContainsString('Não há prévia', $this->refused('orvya_confirmar', [], $this->next($talk)));
    }

    public function test_email_sem_conta_ou_da_equipe_responde_igual_e_nunca_confere(): void
    {
        $expected = $this->tool('orvya_identificar_pessoa', ['email' => $this->createTenantWithOwner()['email']], $this->conversation())->assertOk()->json();
        $staff = $this->createSuperAdmin();
        foreach (['ninguem-'.self::uid().'@teste.local', $staff['email']] as $email) {
            $talk = $this->conversation();
            $this->assertSame($expected, $this->tool('orvya_identificar_pessoa', ['email' => $email], $talk)->assertOk()->json());
            $this->assertSame(0, OutboundMessage::admin()->where('to', $email)->count());
            $this->assertStringContainsString('incorreto', $this->refused('orvya_confirmar_codigo', ['codigo' => '123456'], $talk));
        }
        $this->assertStringContainsString('e-mail completo', $this->refused('orvya_identificar_pessoa', ['email' => 'sem-arroba'], $this->conversation()));
        $this->assertStringContainsString('equipe do Orvya', $this->refused('orvya_resumo_da_conta', [], $this->signedIn($staff['user']->id)));
    }

    public function test_o_codigo_cai_depois_de_tres_erros_e_o_envio_tem_limite_por_email(): void
    {
        $owner = $this->createTenantWithOwner();
        $talk = $this->conversation();
        $this->ok('orvya_identificar_pessoa', ['email' => $owner['email']], $talk);
        $code = $this->sentCode($owner['email']);
        $wrong = $code === '999999' ? '888888' : '999999';
        for ($i = 0; $i < AtendeIdentity::CODE_ATTEMPTS; $i++) {
            $this->assertStringContainsString('incorreto', $this->refused('orvya_confirmar_codigo', ['codigo' => $wrong], $talk));
        }
        $this->assertStringContainsString('cancelado', $this->refused('orvya_confirmar_codigo', ['codigo' => $code], $talk));
        $this->tool('orvya_resumo_da_conta', [], $talk)->assertJsonPath('identificacao_necessaria', true);

        $this->ok('orvya_identificar_pessoa', ['email' => $owner['email']], $this->conversation());
        $this->ok('orvya_identificar_pessoa', ['email' => $owner['email']], $this->conversation());
        $this->assertStringContainsString('Muitas tentativas', $this->refused('orvya_identificar_pessoa', ['email' => $owner['email']], $this->conversation()));
        $this->assertSame(3, OutboundMessage::admin()->where('to', $owner['email'])->where('template', 'support.verification')->count());
    }

    public function test_o_login_assinado_do_app_identifica_e_um_id_externo_qualquer_nao(): void
    {
        config(['orvya.support_libredesk' => ['url' => 'https://atende.exemplo.com', 'inbox_id' => 'caixa-1', 'secret' => 'segredo']]);
        $owner = $this->createTenantWithOwner();
        [, $payload] = explode('.', $owner['client']->get('/auth/me')->assertOk()->json('supportChat.userJwt'));
        $signed = json_decode(base64_decode(strtr($payload, '-_', '+/')), true)['external_user_id'];
        $this->assertSame($owner['email'], $this->ok('orvya_resumo_da_conta', [], $this->conversation('contact', ['X-Libredesk-Contact-External-Id' => $signed]))['pessoa']['email']);
        foreach ([[$owner['user']->id, 'contact'], [$owner['user']->id.'.'.str_repeat('0', 64), 'contact'], [$signed, 'visitor'], [$signed.'.x', 'contact']] as [$external, $type]) {
            $this->tool('orvya_resumo_da_conta', [], $this->conversation($type, ['X-Libredesk-Contact-External-Id' => $external]))->assertJsonPath('identificacao_necessaria', true);
        }
    }

    public function test_a_previa_so_executa_depois_de_outra_mensagem_e_uma_vez(): void
    {
        $owner = $this->createTenantWithOwner();
        $talk = $this->signedIn($owner['user']->id);
        $phone = static fn () => Tenant::admin()->find($owner['tenant']->id)->phone;
        $this->refused('orvya_confirmar', [], $talk);

        $preview = $this->tool('orvya_atualizar_dados_da_conta', ['telefone' => '4530001122'], $talk)->assertJsonPath('ok', true)->json();
        $this->assertSame(['de' => 'em branco', 'para' => '4530001122'], $preview['resultado']['previa']['mudancas']['telefone']);
        $this->assertStringContainsString('orvya_confirmar', $preview['orientacao']);
        $this->travel(AtendePreviews::MIN_SECONDS + 1)->seconds();
        // O assistente não confirma sozinho, na mesma mensagem nem sem a mensagem.
        $this->assertStringContainsString('ainda não respondeu', $this->refused('orvya_confirmar', [], $talk));
        $this->assertStringContainsString('ainda não respondeu', $this->refused('orvya_confirmar', [], array_diff_key($talk, ['X-Libredesk-Message-UUID' => 1])));
        // Outra conversa da mesma pessoa não alcança esta prévia.
        $this->refused('orvya_confirmar', [], $this->signedIn($owner['user']->id));
        $this->assertNull($phone());

        $this->assertTrue($this->ok('orvya_confirmar', [], $this->next($talk))['feito']);
        $this->assertSame('4530001122', $phone());
        $this->assertStringContainsString('Não há prévia', $this->refused('orvya_confirmar', [], $this->next($talk)));
    }

    public function test_a_previa_vence_e_cai_se_os_dados_mudarem(): void
    {
        $owner = $this->createTenantWithOwner();
        $talk = $this->signedIn($owner['user']->id);
        $this->ok('orvya_atualizar_dados_da_conta', ['telefone' => '4530001122'], $talk);
        $this->travel(AtendePreviews::TTL_SECONDS + 5)->seconds();
        $this->assertStringContainsString('venceu', $this->refused('orvya_confirmar', [], $this->next($talk)));

        $this->ok('orvya_atualizar_dados_da_conta', ['telefone' => '4530001122'], $talk);
        Tenant::admin()->where('id', $owner['tenant']->id)->update(['website' => 'https://outro.exemplo']);
        $this->travel(AtendePreviews::MIN_SECONDS + 1)->seconds();
        $this->assertStringContainsString('mudaram', $this->refused('orvya_confirmar', [], $this->next($talk)));
        $this->assertNull(Tenant::admin()->find($owner['tenant']->id)->phone);
    }

    public function test_quem_perdeu_o_perfil_entre_a_previa_e_a_confirmacao_nao_executa(): void
    {
        $owner = $this->createTenantWithOwner();
        $admin = $this->addMember($owner['tenant']->id, 'COORDINATOR', ['isAdmin' => true]);
        $talk = $this->signedIn($admin['user']->id);
        $this->ok('orvya_atualizar_dados_da_conta', ['telefone' => '4530001122'], $talk);
        Membership::admin()->where('userId', $admin['user']->id)->update(['isAdmin' => false]);
        $this->travel(AtendePreviews::MIN_SECONDS + 1)->seconds();
        $this->assertStringContainsString('administrador', $this->refused('orvya_confirmar', [], $this->next($talk)));
        $this->assertNull(Tenant::admin()->find($owner['tenant']->id)->phone);
    }

    public function test_plano_cobranca_e_usuarios_so_para_o_administrador(): void
    {
        $owner = $this->createTenantWithOwner();
        $member = $this->addMember($owner['tenant']->id, 'AUTONOMOUS_LAWYER');
        $talk = $this->signedIn($member['user']->id);
        $calls = ['orvya_cobrancas' => [], 'orvya_segunda_via' => ['cobranca_id' => 'x'], 'orvya_conferir_pagamento' => ['cobranca_id' => 'x'], 'orvya_alterar_plano' => ['plano' => 'BUSINESS'], 'orvya_desistir_da_mudanca' => [], 'orvya_cancelar_pedido' => [],
            'orvya_trocar_forma_de_pagamento' => ['forma_de_pagamento' => 'pix'], 'orvya_cancelar_plano' => [], 'orvya_desfazer_cancelamento' => [], 'orvya_usuarios' => [], 'orvya_gerenciar_usuario' => ['acao' => 'convidar'], 'orvya_atualizar_dados_da_conta' => ['nome' => 'Outro']];
        foreach ($calls as $name => $arguments) {
            $this->assertStringContainsString('administrador', $this->refused($name, $arguments, $talk), $name);
        }
        $summary = $this->ok('orvya_resumo_da_conta', [], $talk)['escritorio_da_conversa'];
        foreach (['limites', 'uso', 'assinatura'] as $key) {
            $this->assertArrayNotHasKey($key, $summary);
        }
    }

    public function test_gerencia_usuarios_com_previa_e_sem_convite_duplicado(): void
    {
        $owner = $this->createTenantWithOwner();
        Tenant::admin()->where('id', $owner['tenant']->id)->update(['customLimits' => json_encode(['maxUsers' => ['value' => 10]])]);
        $talk = $this->signedIn($owner['user']->id);
        $email = 'convidada-'.self::uid().'@teste.local';
        $invite = ['acao' => 'convidar', 'nome' => 'Convidada Teste', 'email' => $email, 'perfil' => 'advogado_supervisionado'];
        $this->ok('orvya_gerenciar_usuario', $invite, $talk);
        $this->assertSame(0, OutboundMessage::admin()->where('to', $email)->count());
        $done = $this->confirmed('orvya_gerenciar_usuario', $invite, $talk);
        $this->assertSame(1, OutboundMessage::admin()->where('to', $email)->count());

        // O link sai na hora, e a repetição da mesma mensagem não manda outro.
        $link = ['acao' => 'enviar_link', 'usuario_id' => $done['usuario']['id']];
        $this->ok('orvya_gerenciar_usuario', $link, $talk);
        $this->assertStringContainsString('já foi feita', $this->refused('orvya_gerenciar_usuario', $link, $talk));
        $this->assertSame(2, OutboundMessage::admin()->where('to', $email)->count());

        $member = $this->addMember($owner['tenant']->id, 'AUTONOMOUS_LAWYER');
        $id = Membership::admin()->where('userId', $member['user']->id)->value('id');
        $this->confirmed('orvya_gerenciar_usuario', ['acao' => 'mudar_perfil', 'usuario_id' => $id, 'acessa_financeiro' => 'sim'], $this->next($talk));
        $this->assertTrue(Membership::admin()->find($id)->canAccessFinancial);
        $this->confirmed('orvya_gerenciar_usuario', ['acao' => 'bloquear', 'usuario_id' => $id], $this->next($talk));
        $this->assertSame('INACTIVE', Membership::admin()->find($id)->status);
        $this->confirmed('orvya_gerenciar_usuario', ['acao' => 'desbloquear', 'usuario_id' => $id], $this->next($talk));
        $this->confirmed('orvya_gerenciar_usuario', ['acao' => 'excluir', 'usuario_id' => $id], $this->next($talk));
        $this->assertNull(Membership::admin()->find($id));

        // Usuário de outro escritório não existe aqui, e a pessoa não mexe no próprio acesso.
        $foreign = Membership::admin()->where('userId', $this->createTenantWithOwner()['user']->id)->value('id');
        $this->assertStringContainsString('não encontrado', $this->refused('orvya_gerenciar_usuario', ['acao' => 'excluir', 'usuario_id' => $foreign], $talk));
        $own = Membership::admin()->where('userId', $owner['user']->id)->value('id');
        $this->refused('orvya_gerenciar_usuario', ['acao' => 'bloquear', 'usuario_id' => $own], $talk);
    }

    public function test_a_previa_do_perfil_mostra_o_acesso_que_vai_valer(): void
    {
        $owner = $this->createTenantWithOwner();
        $talk = $this->signedIn($owner['user']->id);
        $id = Membership::admin()->where('userId', $this->addMember($owner['tenant']->id, 'AUTONOMOUS_LAWYER', ['isAdmin' => true])['user']->id)->value('id');
        $change = ['acao' => 'mudar_perfil', 'usuario_id' => $id, 'perfil' => 'colaborador'];
        // O Colaborador nunca administra o escritório: a prévia diz que a permissão sai, e é o que é gravado.
        $preview = $this->ok('orvya_gerenciar_usuario', $change, $talk)['previa'];
        $this->assertTrue($preview['de']['administrador']);
        $this->assertFalse($preview['para']['administrador']);
        $this->confirmed('orvya_gerenciar_usuario', $change, $this->next($talk));
        $this->assertFalse(Membership::admin()->findOrFail($id)->isAdmin);
        $this->assertStringContainsString('não pode ser administrador', $this->refused('orvya_gerenciar_usuario', ['acao' => 'mudar_perfil', 'usuario_id' => $id, 'administrador' => 'sim'], $this->next($talk)));
    }

    public function test_envia_o_link_de_senha_uma_vez_por_mensagem(): void
    {
        $owner = $this->createTenantWithOwner();
        $talk = $this->signedIn($owner['user']->id);
        $count = static fn () => OutboundMessage::admin()->where('to', $owner['email'])->count();
        $this->assertSame($owner['email'], $this->ok('orvya_enviar_link_de_senha', [], $talk)['enviado_para']);
        $this->refused('orvya_enviar_link_de_senha', [], $talk);
        $this->assertSame(1, $count());
    }

    public function test_a_auditoria_registra_a_chamada_sem_o_que_a_pessoa_digitou(): void
    {
        $owner = $this->createTenantWithOwner();
        $talk = $this->identified($owner['email']);
        $uuid = $talk['X-Libredesk-Conversation-UUID'];
        $this->ok('orvya_atualizar_dados_da_conta', ['telefone' => '45998765432'], $talk);
        $this->travel(AtendePreviews::MIN_SECONDS + 1)->seconds();
        $this->ok('orvya_confirmar', [], $this->next($talk));
        $this->refused('orvya_ver_processo', ['processo_id' => 'inexistente'], $talk);

        $rows = AuditLog::admin()->where('action', 'support.tool')->where('after->conversa', $uuid)->orderBy('createdAt')->get();
        $this->assertEqualsCanonicalizing(
            [['orvya_identificar_pessoa', 'feito'], ['orvya_confirmar_codigo', 'feito'], ['orvya_atualizar_dados_da_conta', 'previa'], ['orvya_atualizar_dados_da_conta', 'feito'], ['orvya_ver_processo', 'recusado']],
            $rows->map(static fn (AuditLog $r) => [$r->after['ferramenta'], $r->after['resultado']])->all(),
        );
        $done = $rows->first(static fn (AuditLog $r) => $r->after['resultado'] === 'previa');
        $this->assertSame($owner['user']->id, $done->actorId);
        $this->assertSame($owner['tenant']->id, $done->tenantId);
        $text = $rows->toJson();
        foreach ([$owner['email'], '45998765432', $this->sentCode($owner['email'])] as $typed) {
            $this->assertStringNotContainsString($typed, $text);
        }
    }

    public function test_cliente_do_portal_nao_consulta_o_escritorio(): void
    {
        $owner = $this->createTenantWithOwner();
        $portal = $this->addMember($owner['tenant']->id, 'COLLABORATOR', ['isCustomerPortal' => true]);
        $talk = $this->signedIn($portal['user']->id);
        $this->assertStringContainsString('portal', json_encode($this->ok('orvya_resumo_da_conta', [], $talk)['escritorios']));
        foreach (['orvya_buscar_processos' => ['busca' => 'a'], 'orvya_prazos' => [], 'orvya_financeiro' => []] as $name => $arguments) {
            $this->refused($name, $arguments, $talk);
        }
    }
}
