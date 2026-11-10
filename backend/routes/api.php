<?php

// Rotas sob /api/v1, definidas em app/Modules/<Modulo>/routes.php.
foreach (App\Core\Modules::routeFiles() as $file) {
    require $file;
}
