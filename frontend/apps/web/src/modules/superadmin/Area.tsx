import { useRoutes } from 'react-router-dom';
import { SuperAdminShell } from '@/layouts/SuperAdminShell';
import { routes } from './routes';

/**
 * Console Admin inteiro, carregado sob demanda: o shell, o menu e as rotas ficam fora do pacote principal e vão para
 * `assets/sa/` no build (ver `vite.config.ts`), servidos pelo nginx só a quem é superadministrador. Assim o JavaScript
 * baixado por qualquer visitante não traz os nomes e os textos das telas internas.
 */
export default function SuperadminArea() {
  return useRoutes([{ element: <SuperAdminShell />, children: routes }]);
}
