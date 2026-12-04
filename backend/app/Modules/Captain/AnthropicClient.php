<?php

namespace App\Modules\Captain;

use Anthropic\Client;
use Psr\Http\Message\RequestInterface;

/**
 * Cliente do SDK da Anthropic para a credencial do Amicus: a chave de API do Console (sk-ant-api…, `x-api-key`) ou o
 * token do Claude Code (`claude setup-token`, sk-ant-oat…), que vai como `Authorization: Bearer` com o beta de OAuth
 * somado ao `anthropic-beta` de cada pedido (os Managed Agents mandam o deles; o SDK só junta o beta de OAuth
 * sozinho no caminho de `credentials`, então este cliente faz o mesmo para o `authToken`).
 */
class AnthropicClient extends Client
{
    /** Beta que a API pede junto com um token OAuth no lugar da chave de API. */
    public const OAUTH_BETA = 'oauth-2025-04-20';

    /** Token do Claude Code (`claude setup-token`): sk-ant-oat…; a chave de API do Console é sk-ant-api…. */
    public static function isClaudeCodeToken(string $credential): bool
    {
        return str_starts_with($credential, 'sk-ant-oat');
    }

    /** @param  array<string, mixed>  $requestOptions */
    public static function for(string $credential, array $requestOptions = []): Client
    {
        $options = $requestOptions !== [] ? $requestOptions : null;

        return self::isClaudeCodeToken($credential)
            ? new self(authToken: $credential, requestOptions: $options)
            : new Client(apiKey: $credential, requestOptions: $options);
    }

    protected function transformRequest(RequestInterface $request): RequestInterface
    {
        $request = parent::transformRequest($request);
        if ($this->authToken === '') {
            return $request;
        }
        $existing = $request->getHeaderLine('anthropic-beta');
        if (str_contains($existing, self::OAUTH_BETA)) {
            return $request;
        }

        return $request->withHeader('anthropic-beta', $existing === '' ? self::OAUTH_BETA : $existing.','.self::OAUTH_BETA);
    }
}
