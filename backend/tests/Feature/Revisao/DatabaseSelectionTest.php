<?php

namespace Tests\Feature\Revisao;

use App\Core\Database\DatabaseControl;
use App\Core\Database\Db;
use App\Core\Errors\AppError;
use App\Core\Jobs\JobsService;
use Illuminate\Queue\Events\Looping;
use Illuminate\Support\Facades\Event;
use Illuminate\Support\Facades\File;
use RuntimeException;
use Tests\TestCase;

class DatabaseSelectionTest extends TestCase
{
    public function test_selecao_aplicada_aos_papeis_sem_fallback_de_owner_para_outro_banco(): void
    {
        $previous = config('orvya.database_control_dir');
        $dir = sys_get_temp_dir().'/control-'.self::uid();
        config(['orvya.database_control_dir' => $dir]);
        try {
            $connection = ['host' => 'destino.invalid', 'port' => 5432, 'database' => 'selecionado', 'sslMode' => 'require', 'appUser' => 'app', 'appPassword' => 'teste', 'adminUser' => 'admin', 'adminPassword' => 'teste'];
            DatabaseControl::update(static function (array &$s) use ($connection) {
                $s['selection'] = ['connection' => $connection, 'revision' => 'nova'];
            });
            DatabaseControl::loadSelection(); // Só examina a configuração: nenhuma conexão é aberta no destino.
            $this->assertSame('nova', DatabaseControl::revision());
            foreach (['pgsql', 'admin'] as $role) {
                $this->assertSame('selecionado', config("database.connections.$role.database"));
            }
            $this->assertNull(config('database.connections.owner'));
        } finally {
            config(['orvya.database_control_dir' => $previous]);
            DatabaseControl::loadSelection();
            File::deleteDirectory($dir);
        }
        $this->assertSame('environment', DatabaseControl::revision());
        $this->assertSame('orvya_test', config('database.connections.owner.database'));
    }

    public function test_perda_do_volume_em_processo_ativo_bloqueia_worker_e_consultas_owner(): void
    {
        $previous = config('orvya.database_control_dir');
        $dir = sys_get_temp_dir().'/control-'.self::uid();
        config(['orvya.database_control_dir' => $dir]);
        try {
            DatabaseControl::update(static fn (array &$state) => null);
            DatabaseControl::loadSelection();
            $this->assertSame('orvya_test', Db::owner()->selectOne('SELECT current_database() AS db')->db);
            $this->assertNotFalse(Event::until(new Looping('redis', JobsService::QUEUE)));
            File::deleteDirectory($dir);
            $this->assertFalse(Event::until(new Looping('redis', JobsService::QUEUE)));
            $this->expectException(AppError::class);
            $this->expectExceptionMessage('A configuração do banco está temporariamente indisponível.');
            Db::owner()->selectOne('SELECT current_database() AS db');
        } finally {
            config(['orvya.database_control_dir' => $previous]);
            DatabaseControl::loadSelection();
            File::deleteDirectory($dir);
        }
    }

    public function test_worker_nao_executa_handler_quando_o_cadastro_fica_indisponivel(): void
    {
        $dir = sys_get_temp_dir().'/control-'.self::uid();
        mkdir($dir);
        touch($dir.'/initialized');
        $previous = config('orvya.database_control_dir');
        config(['orvya.database_control_dir' => $dir]);
        $jobs = app(JobsService::class);
        $jobs->register('test.worker', fn () => $this->fail('Handler executado sem confirmar a seleção.'));
        try {
            $this->expectException(RuntimeException::class);
            $this->expectExceptionMessage('O cadastro de bancos está indisponível');
            $jobs->execute('teste', 'test.worker', [], 0, 1, []);
        } finally {
            config(['orvya.database_control_dir' => $previous]);
            File::deleteDirectory($dir);
        }
    }
}
