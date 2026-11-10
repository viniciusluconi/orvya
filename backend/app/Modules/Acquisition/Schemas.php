<?php

namespace App\Modules\Acquisition;

use App\Core\Shared\Schemas\Auth;
use App\Core\Validation\Schema;
use App\Core\Validation\Z;

/** Origem de aquisição (packages/shared/src/acquisition.ts) e corpo de complementos do cadastro. */
final class Schemas
{
    public static function consent(): Schema
    {
        return Z::object(['analytics' => Z::boolean(), 'marketing' => Z::boolean()]);
    }

    public static function planIntent(): Schema
    {
        return Z::object(['plan' => Z::string()->regex('/^[a-zA-Z0-9_-]{1,100}$/D'), 'cycle' => Z::enum(['MONTHLY', 'YEARLY'])]);
    }

    private static function campaignToken(): Schema
    {
        return Z::string()->trim()->max(100)->regex('/^[\p{L}\p{N} _.,:+\/\-]*$/uD');
    }

    public static function touch(): Schema
    {
        return Z::object([
            'utm_source' => self::campaignToken()->optional(),
            'utm_medium' => self::campaignToken()->optional(),
            'utm_campaign' => self::campaignToken()->optional(),
            'utm_content' => self::campaignToken()->optional(),
            'utm_term' => self::campaignToken()->optional(),
            'landing' => Z::string()->max(500),
            'referrer' => Z::string()->max(255)->optional(),
            'fbc' => Z::string()->max(250)->regex('/^fb\.1\.\d{10,13}\.[A-Za-z0-9_-]+$/D')->optional(),
            'fbp' => Z::string()->max(100)->regex('/^fb\.1\.\d{10,13}\.\d+$/D')->optional(),
        ]);
    }

    public static function update(): Schema
    {
        return Z::object([
            'consent' => self::consent(),
            'decided' => Z::boolean()->default(true),
            'touch' => self::touch()->optional(),
            'intent' => self::planIntent()->optional(),
        ]);
    }

    public static function stage(): Schema
    {
        return Z::object(['stage' => Z::enum(['START', 'DETAILS_VALID', 'CODE_SENT', 'CODE_RESENT', 'VERIFY_ERROR', 'SUBMIT_ERROR', 'COMPLETE'])]);
    }

    public static function complements(): Schema
    {
        return Z::object(['gender' => Auth::userGender()->optional(), 'attribution' => Auth::signupAttribution()->optional()]);
    }
}
