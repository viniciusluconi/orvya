/** Mensagens de uma conferência (zod) por campo, com o mesmo caminho das recusas do servidor (`items.0.value`). */
export function problemsOf(result: {
  error?: { issues: { path: PropertyKey[]; message: string }[] };
}): Record<string, string> {
  const problems: Record<string, string> = {};
  for (const { path, message } of result.error?.issues ?? []) problems[path.join('.')] ??= message;
  return problems;
}
