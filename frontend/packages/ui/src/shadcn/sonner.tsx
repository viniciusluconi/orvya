import { useSyncExternalStore } from 'react'
import { CircleCheckIcon, InfoIcon, TriangleAlertIcon, CircleX, LoaderCircle, XIcon } from "@orvya/ui/icons"
import { Toaster as Sonner, type ToasterProps } from "sonner"

// O app não usa next-themes: o tema segue a classe `.dark` do documento, não a preferência do sistema operacional.
const documentTheme = (): ToasterProps["theme"] =>
  typeof document !== "undefined" && document.documentElement.classList.contains("dark") ? "dark" : "light"

function subscribeTheme(notify: () => void) {
  const observer = new MutationObserver(notify)
  observer.observe(document.documentElement, { attributes: true, attributeFilter: ["class"] })
  return () => observer.disconnect()
}

const Toaster = ({ toastOptions, ...props }: ToasterProps) => {
  const theme = useSyncExternalStore(subscribeTheme, documentTheme, documentTheme)
  return (
    <Sonner
      theme={theme}
      className="toaster group"
      icons={{
        // Status em 20 px (--icon-md), a altura da linha do texto, e cheios (pacote Solid): a forma cheia identifica o
        // tipo do aviso de relance; o fechar segue os ícones junto de texto (18 px).
        success: (
          <CircleCheckIcon filled className="size-5" />
        ),
        info: (
          <InfoIcon filled className="size-5" />
        ),
        warning: (
          <TriangleAlertIcon filled className="size-5" />
        ),
        error: (
          <CircleX filled className="size-5" />
        ),
        loading: (
          <LoaderCircle className="size-5 animate-spin" />
        ),
        close: <XIcon size="sm" />,
      }}
      style={
        {
          "--normal-bg": "var(--popover)",
          "--normal-text": "var(--popover-foreground)",
          "--normal-border": "var(--border)",
          "--border-radius": "var(--radius)",
        } as React.CSSProperties
      }
      {...props}
      toastOptions={{
        ...toastOptions,
        classNames: { toast: "cn-toast", ...toastOptions?.classNames },
      }}
    />
  )
}

export { Toaster }
