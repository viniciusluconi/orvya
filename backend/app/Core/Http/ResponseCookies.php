<?php

namespace App\Core\Http;

use Symfony\Component\HttpFoundation\Cookie;
use Symfony\Component\HttpFoundation\Response;

/** Cookies definidos durante a requisição, inclusive em respostas de erro. */
final class ResponseCookies
{
    /** @var list<Cookie> */
    private static array $queue = [];

    public static function queue(Cookie $cookie): void
    {
        self::$queue[] = $cookie;
    }

    public static function flush(Response $response): void
    {
        foreach (self::$queue as $cookie) {
            $response->headers->setCookie($cookie);
        }
        self::$queue = [];
    }

    public static function reset(): void
    {
        self::$queue = [];
    }
}
