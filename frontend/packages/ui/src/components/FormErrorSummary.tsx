import { useId, useLayoutEffect, useRef, useState } from 'react';
import { CircleAlertIcon } from '@orvya/ui/icons';
import { Alert, AlertDescription, AlertTitle } from '@orvya/ui/shadcn/alert';

/** Resumo baseado nos controles inválidos reais, incluindo campos fora do RHF. */
export function FormErrorSummary({ errors }: { errors: object }) {
  const root = useRef<HTMLDivElement>(null);
  const id = useId();
  const [fields, setFields] = useState<{ id: string; label: string; element: HTMLElement }[]>([]);
  const invalid = Object.keys(errors).length > 0;
  useLayoutEffect(() => {
    if (!invalid) {
      setFields([]);
      return;
    }
    const scope = root.current?.closest('form, [data-overlay-layer]') ?? root.current?.parentElement;
    const controls = Array.from(scope?.querySelectorAll<HTMLElement>('[aria-invalid="true"]') ?? []).filter(
      (element) => !element.closest('[hidden], [aria-hidden="true"]'),
    );
    setFields(
      controls.map((element, index) => {
        if (!element.id) element.id = `${id}-field-${index}`;
        const labelledBy = element
          .getAttribute('aria-labelledby')
          ?.split(' ')
          .map((key) => document.getElementById(key)?.textContent)
          .filter(Boolean)
          .join(' ');
        const nativeLabel =
          'labels' in element
            ? Array.from((element as HTMLInputElement).labels ?? [])
                .map((label) => label.textContent)
                .join(' ')
            : '';
        return {
          id: element.id,
          element,
          label: (element.getAttribute('aria-label') || labelledBy || nativeLabel || `Campo ${index + 1}`)
            .replace(/\s*\*\s*$/, '')
            .trim(),
        };
      }),
    );
  }, [errors, invalid, id]);
  return (
    <div ref={root}>
      {invalid && fields.length > 0 && (
        <Alert variant="destructive" className="mb-4">
          <CircleAlertIcon />
          <AlertTitle>Revise os campos indicados</AlertTitle>
          <AlertDescription>
            <ul className="m-0 list-disc pl-4">
              {fields.map((field) => (
                <li key={field.id}>
                  <a
                    data-slot="link"
                    className="text-destructive underline underline-offset-4 hover:no-underline"
                    href={`#${field.id}`}
                    onClick={(event) => {
                      event.preventDefault();
                      field.element.focus();
                      field.element.scrollIntoView?.({ block: 'center' });
                    }}
                  >
                    {field.label}
                  </a>
                </li>
              ))}
            </ul>
          </AlertDescription>
        </Alert>
      )}
    </div>
  );
}
