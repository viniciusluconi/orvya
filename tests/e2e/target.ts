const configured = process.env.E2E_BASE_URL;
if (!configured) throw new Error('Defina E2E_BASE_URL para uma instalação de demonstração isolada. Os testes E2E criam e alteram dados.');

export const BASE = new URL(configured).origin;
