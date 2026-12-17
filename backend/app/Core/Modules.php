<?php

namespace App\Core;

/** Módulos da aplicação, na ordem de registro das rotas da API original. */
final class Modules
{
    public const ALL = [
        'Reports', 'Calculations', 'Tenants', 'Health', 'Install', 'Auth', 'Office', 'Me', 'Contacts', 'Search',
        'Matters', 'Consultations', 'Tags', 'SavedViews', 'History', 'Trash', 'Messages', 'Comments', 'Activities', 'Workflows', 'Alerts', 'Ical', 'Workspace', 'Documents', 'Billing',
        'Financial', 'Superadmin', 'Plans', 'Coupons', 'Subscription', 'Asaas', 'Efi', 'Charges', 'Publications', 'Monitors',
        'SearchApi', 'Dashboards', 'Portal', 'Repository', 'Odsign', 'Email', 'Marketing', 'PublicTools',
        'PublicSite', 'Rgps', 'Captain', 'SupportMcp', 'DocEditor',
    ];

    /** @return list<string> */
    public static function routeFiles(): array
    {
        return array_values(array_filter(array_map(static fn ($m) => app_path("Modules/$m/routes.php"), self::ALL), 'is_file'));
    }

    /** @return list<class-string> */
    public static function providers(): array
    {
        return array_values(array_filter(array_map(static fn ($m) => "App\\Modules\\$m\\{$m}Module", self::ALL), 'class_exists'));
    }
}
