import type { PrismaService } from '../../core/prisma.service';

/**
 * Vincula as publicações não excluídas sem processo ao processo do escritório com o mesmo número CNJ (só quando há
 * exatamente um, não excluído) e põe cada publicação vinculada nos andamentos do processo dela. Roda na captura, na
 * importação e ao salvar processo com número novo, para alcançar também processos cadastrados depois da publicação.
 * A regra vive na função do banco `publication_link_matters`, a mesma que o backend (PublicationLink.php) chama.
 */
export async function linkPublicationsToMatters(prisma: PrismaService, tenantId: string): Promise<number> {
  const rows = await prisma.admin.$queryRaw<{ n: number }[]>`SELECT publication_link_matters(${tenantId}) AS n`;
  return Number(rows[0]?.n ?? 0);
}
