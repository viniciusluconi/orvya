'use client';

/*
 * AI Elements › Code Block (registry.ai-sdk.dev/code-block.json): código com cores pelo Shiki, nos temas claro e escuro.
 * No Orvya, pelo pacote web do Shiki (as linguagens da web, JSON incluso), carregado só quando um bloco aparece.
 */
import {
  createContext,
  useContext,
  useEffect,
  useState,
  type ComponentProps,
  type HTMLAttributes,
} from 'react';
import type { ShikiTransformer } from 'shiki';
import type { BundledLanguage } from 'shiki/bundle/web';
import { Icon } from '@orvya/ui';
import { Button } from '@orvya/ui/shadcn/button';
import { cn } from '@orvya/ui/lib/utils';

type CodeBlockProps = HTMLAttributes<HTMLDivElement> & {
  code: string;
  language: BundledLanguage;
  showLineNumbers?: boolean;
};

type CodeBlockContextType = {
  code: string;
};

const CodeBlockContext = createContext<CodeBlockContextType>({
  code: '',
});

const lineNumberTransformer: ShikiTransformer = {
  name: 'line-numbers',
  line(node, line) {
    node.children.unshift({
      type: 'element',
      tagName: 'span',
      properties: {
        className: ['inline-block', 'min-w-10', 'mr-4', 'text-right', 'select-none', 'text-muted-foreground'],
      },
      children: [{ type: 'text', value: String(line) }],
    });
  },
};

export async function highlightCode(code: string, language: BundledLanguage, showLineNumbers = false) {
  const { codeToHtml } = await import('shiki/bundle/web');
  const transformers: ShikiTransformer[] = showLineNumbers ? [lineNumberTransformer] : [];

  return await Promise.all([
    codeToHtml(code, {
      lang: language,
      theme: 'one-light',
      transformers,
    }),
    codeToHtml(code, {
      lang: language,
      theme: 'one-dark-pro',
      transformers,
    }),
  ]);
}

export const CodeBlock = ({
  code,
  language,
  showLineNumbers = false,
  className,
  children,
  ...props
}: CodeBlockProps) => {
  const [html, setHtml] = useState<string>('');
  const [darkHtml, setDarkHtml] = useState<string>('');

  useEffect(() => {
    let current = true;
    highlightCode(code, language, showLineNumbers)
      .then(([light, dark]) => {
        if (!current) return;
        setHtml(light);
        setDarkHtml(dark);
      })
      // Sem as cores (pacote fora do ar), o código continua legível no <pre> de reserva.
      .catch(() => {});
    return () => {
      current = false;
    };
  }, [code, language, showLineNumbers]);

  const pane =
    'overflow-auto [&>pre]:m-0 [&>pre]:bg-background! [&>pre]:p-4 [&>pre]:text-sm [&>pre]:text-foreground! [&_code]:font-mono [&_code]:text-sm';

  return (
    <CodeBlockContext.Provider value={{ code }}>
      <div
        className={cn(
          'group relative w-full overflow-hidden rounded-md border bg-background text-foreground',
          className,
        )}
        {...props}
      >
        <div className="relative">
          {html ? (
            <>
              <div
                className={cn(pane, 'dark:hidden')}
                // O HTML vem do Shiki, que escapa o código: nenhum trecho do texto vira marcação.
                dangerouslySetInnerHTML={{ __html: html }}
              />
              <div className={cn(pane, 'hidden dark:block')} dangerouslySetInnerHTML={{ __html: darkHtml }} />
            </>
          ) : (
            <div className={pane}>
              <pre>
                <code>{code}</code>
              </pre>
            </div>
          )}
          {children && <div className="absolute top-2 right-2 flex items-center gap-2">{children}</div>}
        </div>
      </div>
    </CodeBlockContext.Provider>
  );
};

export type CodeBlockCopyButtonProps = ComponentProps<typeof Button> & {
  onCopy?: () => void;
  onError?: (error: Error) => void;
  timeout?: number;
};

export const CodeBlockCopyButton = ({
  onCopy,
  onError,
  timeout = 2000,
  children,
  className,
  ...props
}: CodeBlockCopyButtonProps) => {
  const [isCopied, setIsCopied] = useState(false);
  const { code } = useContext(CodeBlockContext);

  const copyToClipboard = async () => {
    if (typeof window === 'undefined' || !navigator?.clipboard?.writeText) {
      onError?.(new Error('Clipboard API not available'));
      return;
    }

    try {
      await navigator.clipboard.writeText(code);
      setIsCopied(true);
      onCopy?.();
      setTimeout(() => setIsCopied(false), timeout);
    } catch (error) {
      onError?.(error as Error);
    }
  };

  return (
    <Button
      className={cn('shrink-0', className)}
      onClick={() => void copyToClipboard()}
      size="icon-xs"
      variant="ghost"
      aria-label={isCopied ? 'Copiado' : 'Copiar código'}
      title={isCopied ? 'Copiado' : 'Copiar código'}
      {...props}
    >
      {children ?? <Icon name={isCopied ? 'copy-check' : 'copy'} className="size-[15px]" />}
    </Button>
  );
};
