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
        // Status com o desenho de 16 px, na caixa de 16 px do sonner (sem a margem interna das caixas de 20 px), e o fechar
        // com 12 px (desde 28/11/2026).
        success: (
          <CircleCheckIcon className="size-4!" />
        ),
        info: (
          <InfoIcon className="size-4!" />
        ),
        warning: (
          <TriangleAlertIcon className="size-4!" />
        ),
        error: (
          <CircleX className="size-4!" />
        ),
        loading: (
          <LoaderCircle className="size-4! animate-spin" />
        ),
        close: <XIcon className="size-3!" />,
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
