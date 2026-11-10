<?php

namespace App\Modules\Publications;

use Illuminate\Support\ServiceProvider;

/** Publicações: o provedor é o token `PUBLICATION_PROVIDER` do original, sempre o real (só nome e captura automática são lidos aqui). */
class PublicationsModule extends ServiceProvider
{
    public function register(): void
    {
        $this->app->bind(PublicationProvider::class, EnginePublicationProvider::class);
    }
}
