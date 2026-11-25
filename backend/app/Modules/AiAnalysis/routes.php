<?php

use App\Modules\AiAnalysis\AiAnalysisAdminController as A;
use App\Modules\AiAnalysis\AiAnalysisController as C;
use Illuminate\Support\Facades\Route;

// Análise com IA no escritório (docs/modulos/analise-ia.md).
Route::post('ai-analyses', [C::class, 'request']);
Route::get('ai-analyses/latest', [C::class, 'latest']);
Route::get('ai-analyses/{id}', [C::class, 'get']);
Route::put('ai-analyses/{id}/feedback', [C::class, 'feedback']);
Route::put('ai-analyses/{id}/client-text', [C::class, 'clientText']);
Route::delete('ai-analyses/{id}/publication', [C::class, 'unpublish']);
Route::post('ai-analyses/{id}/document', [C::class, 'saveDocument']);
Route::get('office/ai-analysis', [C::class, 'office']);
Route::put('office/ai-analysis', [C::class, 'saveOffice']);

// Super Admin › Integrações › IA dos escritórios.
Route::get('superadmin/ai-analysis', [A::class, 'view']);
Route::put('superadmin/ai-analysis', [A::class, 'save']);
Route::put('superadmin/integrations/ai-offices/enabled', [A::class, 'enabled']);
