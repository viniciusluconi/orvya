import { Table, TableCaption, TableHeader, TableHead, TableBody, TableRow, TableCell } from '@orvya/ui/shadcn/table';
import { useQuery } from '@tanstack/react-query';
import { api } from '@/lib/api';
export function AcquisitionReport() {
  const report = useQuery({ queryKey: ['sa', 'acquisition'], queryFn: () => api.get<{ acquisitionResult: string; cohorts: { day: string; started: number; completed: number; abandoned: number }[]; delivery: { eventName: string; status: string; _count: number }[] }>('/superadmin/acquisition'), staleTime: 60000 });
  return <details className="mb-4 rounded border p-3"><summary>Origem capturada pelo Orvya · aquisição e abandono</summary>
    {report.data ? <div className="space-y-3 pt-3 text-sm"><p>Resultado de aquisição nesta configuração: {report.data.acquisitionResult}. Cadastro e início de avaliação são marcos separados; não devem ser somados.</p>
      <Table><TableCaption>Coortes consentidas que iniciaram há mais de 24 horas (UTC)</TableCaption><TableHeader><TableRow><TableHead>Dia</TableHead><TableHead>Iniciaram</TableHead><TableHead>Concluíram em 24h</TableHead><TableHead>Abandonaram em 24h</TableHead></TableRow></TableHeader><TableBody>{report.data.cohorts.map(c => <TableRow key={c.day}><TableCell>{c.day.slice(0, 10)}</TableCell><TableCell>{c.started}</TableCell><TableCell>{c.completed}</TableCell><TableCell>{c.abandoned}</TableCell></TableRow>)}</TableBody></Table>
      <ul>{report.data.delivery.map(row => <li key={row.eventName + row.status}>{row.eventName} · {row.status}: {row._count}</li>)}</ul>
      <p>PENDING: registrado; RETRY: envio tentado; ACCEPTED: API aceitou; SUPPRESSED: sem consentimento; INTERNAL: somente Orvya. Aceitação pela API não confirma a exibição no Gerenciador de Eventos.</p>
    </div> : <p>{report.isError ? 'Relatório indisponível.' : 'Carregando…'}</p>}
  </details>;
}
