<?php

use App\Core\Modules;

// Rotas sob /api/v1, definidas em app/Modules/<Modulo>/routes.php.
foreach (Modules::routeFiles() as $file) {
    require $file;
}
