<?php

namespace App\Modules\WhatsApp;

use App\Core\Validation\Schema;
use App\Core\Validation\Z;

/** Validação da integração WhatsApp (Super Admin › Integrações › WhatsApp). */
final class Schemas
{
    private static function id(string $label): Schema
    {
        return Z::string()->trim()->max(40)->regex('/^\d*$/D', "Use só os números do {$label}.")->optional()->nullable();
    }

    public static function credentials(): Schema
    {
        return Z::object([
            'token' => Z::string()->trim()->max(1000)->optional()->nullable()->transform(static fn ($v) => is_string($v) ? (string) preg_replace('/\s+/u', '', $v) : $v),
            'wabaId' => self::id('ID da conta WhatsApp Business'),
            'phoneNumberId' => self::id('ID do número'),
            'appId' => self::id('ID do app'),
            'appSecret' => Z::string()->trim()->max(200)->optional()->nullable(),
            'apiVersion' => Z::string()->trim()->regex('/^(v\d{2,3}\.0)?$/D', 'Use o formato v27.0.')->optional()->nullable(),
        ]);
    }

    public static function enabled(): Schema
    {
        return Z::object(['enabled' => Z::boolean('Informe se a integração fica ligada.')]);
    }

    public static function webhook(): Schema
    {
        return Z::object(['mode' => Z::enum(WhatsAppIntegrationService::WEBHOOK_MODES, 'Escolha onde configurar o webhook.')->default('waba')]);
    }

    public static function register(): Schema
    {
        return Z::object(['pin' => Z::string('Informe o PIN.')->trim()->regex('/^\d{6}$/D', 'O PIN tem 6 dígitos.')]);
    }

    /** Recomendados escolhidos na tela (sem a lista: todos os que faltam). */
    public static function recommended(): Schema
    {
        return Z::object(['names' => Z::array(Z::enum(array_keys(WhatsAppTemplatesService::RECOMMENDED), 'Modelo recomendado desconhecido.'))->max(50)->optional()->nullable()]);
    }

    /** Formulário do editor de modelos (as regras da Meta ficam em TemplateBuilder::problems). */
    public static function template(bool $editing = false): Schema
    {
        $required = static fn (Schema $s) => $editing ? $s->optional() : $s;

        return Z::object([
            'name' => $required(Z::string('Informe o nome.')->trim()->min(1, 'Informe o nome.')->max(512)->regex('/^[a-z0-9_]+$/D', 'Use só letras minúsculas, números e _ (ex.: retomar_atendimento).')),
            'language' => $required(Z::enum(array_keys(TemplateBuilder::LANGUAGES), 'Escolha o idioma.')),
            'category' => $required(Z::enum(TemplateBuilder::CATEGORIES, 'Escolha Utilidade, Marketing ou Autenticação.')),
            'header' => Z::string()->trim()->max(60, 'O cabeçalho aceita até 60 caracteres.')->optional()->nullable(),
            'body' => Z::string()->trim()->max(1024, 'O texto aceita até 1.024 caracteres.')->optional()->nullable(),
            'footer' => Z::string()->trim()->max(60, 'O rodapé aceita até 60 caracteres.')->optional()->nullable(),
            'buttons' => Z::array(Z::object([
                'type' => Z::enum(TemplateBuilder::BUTTON_TYPES, 'Escolha o tipo do botão.'),
                'text' => Z::string('Escreva o texto do botão.')->trim()->min(1, 'Escreva o texto do botão.')->max(25, 'O texto do botão aceita até 25 caracteres.'),
                'url' => Z::string()->trim()->max(2000)->optional()->nullable(),
            ]))->max(3, 'Use no máximo 3 botões.')->default([]),
            'securityRecommendation' => Z::boolean()->optional(),
            'codeExpirationMinutes' => Z::coerceNumber()->int()->min(1)->max(90)->optional()->nullable(),
            'buttonText' => Z::string()->trim()->max(25)->optional()->nullable(),
        ]);
    }
}
