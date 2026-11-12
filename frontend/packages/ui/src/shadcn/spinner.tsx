import { LoaderCircle } from "@orvya/ui/icons"
import { cn } from "cn"

// Sem tamanho próprio: segue o contexto como os demais ícones (o do botão, no lugar do ícone dele) ou fica em 18 px.
function Spinner({ className, ...props }: React.ComponentProps<typeof LoaderCircle>) {
  return (
    <LoaderCircle data-slot="spinner" role="status" aria-label="Loading" className={cn("animate-spin", className)} {...props} />
  )
}

export { Spinner }
