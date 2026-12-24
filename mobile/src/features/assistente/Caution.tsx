import { Text, type TextProps } from '@/components/Text';

/** No fim da conversa, e não colado na caixa, que fica só com o que a pessoa escreve. */
export const Caution = (props: Pick<TextProps, 'align'>) => (
  <Text variant="small" tone="muted" {...props}>
    O Assistente pode cometer erros. Confira prazos e informações importantes.
  </Text>
);
