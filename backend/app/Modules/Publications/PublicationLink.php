<?php

namespace App\Modules\Publications;

use App\Core\Database\Db;

/** Vínculo automático entre publicações e processos (publication-link.ts). */
final class PublicationLink
{
    /**
     * Vincula as publicações não excluídas sem processo ao processo do escritório com o mesmo número CNJ (só quando há
     * exatamente um, não excluído) e põe cada publicação vinculada nos andamentos do processo dela. Roda na captura, na
     * importação e ao salvar processo com número novo, para alcançar também processos cadastrados depois da publicação.
     * A regra vive na função do banco `publication_link_matters`, a mesma que a captura do DJEN (serviço Node) chama.
     */
    public static function linkPublicationsToMatters(string $tenantId): int
    {
        return (int) Db::admin()->selectOne('SELECT publication_link_matters(?) AS n', [$tenantId])->n;
    }

    /** O andamento de uma publicação: criado no processo dela, ou levado junto quando ela troca de processo. */
    public static function syncMovement(string $tenantId, string $publicationId): void
    {
        Db::app()->select('SELECT publication_sync_movements(?, ?)', [$tenantId, $publicationId]);
    }

    /** Publicação excluída ("não é do escritório"): o texto é apagado, e o andamento dela também. */
    public static function removeMovement(string $tenantId, string $publicationId): void
    {
        Db::app()->table('Movement')->where('tenantId', $tenantId)->where('source', 'PUBLICATION')->where('sourceKey', "publication:$publicationId")->delete();
    }
}
