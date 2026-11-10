import { z } from 'zod';
import { base64 } from '../http/schema';
import { table } from '../http/types';
import { connection, remoteCommand } from '../modules/terminal/terminal';

export const dispatch = table({
  // 503 CLI_NOT_CONFIGURED quando o terminal está desativado.
  '/v1/terminal/status': async () => {
    await connection();
    return { ok: true };
  },
  '/v1/terminal/exec': async ({ body }) => {
    const { command, inputBase64 } = z.object({ command: z.string().min(1).max(8192), inputBase64: base64.optional() }).parse(body);
    const output = await remoteCommand(command, inputBase64);
    return { outputBase64: output.toString('base64') };
  },
});
