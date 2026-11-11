<?php

namespace App\Core\Logging;

use Monolog\Handler\AbstractProcessingHandler;
use Monolog\Level;
use Monolog\LogRecord;
use Throwable;

/** Canal "recent" do logging.php: copia os erros para a lista curta de RecentErrors. */
class RecentErrorsHandler extends AbstractProcessingHandler
{
    public function __construct(int|string|Level $level = Level::Error, bool $bubble = true)
    {
        parent::__construct($level, $bubble);
    }

    protected function write(LogRecord $record): void
    {
        $exception = $record->context['exception'] ?? null;
        RecentErrors::record($record->level->getName(), $record->message, $exception instanceof Throwable ? $exception::class : null);
    }
}
