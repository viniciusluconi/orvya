import { CircleCheckIcon, InfoIcon, TriangleAlertIcon, CircleX, LoaderCircle, XIcon } from "@orvya/ui/icons"
import { Toaster as Sonner, type ToasterProps } from "sonner"

// O app não usa next-themes: o tema segue a classe `.dark` do documento, não a preferência do sistema operacional.
const documentTheme = (): ToasterProps["theme"] =>
  typeof document !== "undefined" && document.documentElement.classList.contains("dark") ? "dark" : "light"

const Toaster = ({ toastOptions, ...props }: ToasterProps) => {
  return (
    <Sonner
      theme={documentTheme()}
      className="toaster group"
      icons={{
        success: (
          <CircleCheckIcon className="size-4" />
        ),
        info: (
          <InfoIcon className="size-4" />
        ),
        warning: (
          <TriangleAlertIcon className="size-4" />
        ),
        error: (
          <CircleX className="size-4" />
        ),
        loading: (
          <LoaderCircle className="size-4 animate-spin" />
        ),
        close: <XIcon size={16} />,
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
