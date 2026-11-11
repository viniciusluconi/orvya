<?php

namespace App\Core\Http;

use Illuminate\Routing\Route;
use ReflectionClass;
use ReflectionMethod;

/** Metadados de autorização da rota: o atributo do método prevalece sobre o da classe. */
final class RouteMeta
{
    /** @var array<string, array<class-string, object>> */
    private static array $cache = [];

    /** @param array<class-string, object> $attributes */
    private function __construct(private array $attributes) {}

    public static function of(?Route $route): self
    {
        $action = $route?->getActionName() ?? '';
        if (! str_contains($action, '@')) {
            return new self([]);
        }
        if (! isset(self::$cache[$action])) {
            [$class, $method] = explode('@', $action, 2);
            $found = [];
            foreach ((new ReflectionClass($class))->getAttributes() as $a) {
                $found[$a->getName()] = $a->newInstance();
            }
            foreach ((new ReflectionMethod($class, $method))->getAttributes() as $a) {
                $found[$a->getName()] = $a->newInstance();
            }
            self::$cache[$action] = $found;
        }

        return new self(self::$cache[$action]);
    }

    /** @param class-string $attribute */
    public function has(string $attribute): bool
    {
        return isset($this->attributes[$attribute]);
    }

    /**
     * @template T of object
     *
     * @param  class-string<T>  $attribute
     * @return T|null
     */
    public function get(string $attribute): ?object
    {
        return $this->attributes[$attribute] ?? null;
    }
}
