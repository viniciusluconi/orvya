'use client';

/*
 * AI Elements › Shimmer (registry.ai-sdk.dev/shimmer.json): o texto com o brilho que passa, para o que a IA está fazendo
 * agora ("Pensando…", a consulta em curso). Com a preferência do sistema por menos movimento, o texto fica parado.
 */
import { memo, useMemo, type CSSProperties, type ElementType, type JSX } from 'react';
import { motion, useReducedMotion } from 'motion/react';
import { cn } from '@orvya/ui/lib/utils';

export type TextShimmerProps = {
  children: string;
  as?: ElementType;
  className?: string;
  duration?: number;
  spread?: number;
};

const ShimmerComponent = ({
  children,
  as: Component = 'p',
  className,
  duration = 2,
  spread = 2,
}: TextShimmerProps) => {
  // Um componente por tipo de elemento (no registro, um novo a cada render, o que reiniciava a animação).
  const MotionComponent = useMemo(() => motion.create(Component as keyof JSX.IntrinsicElements), [Component]);

  const dynamicSpread = useMemo(() => (children?.length ?? 0) * spread, [children, spread]);
  const still = useReducedMotion();

  if (still) {
    const Still = Component;
    return <Still className={cn('m-0 inline-block text-muted-foreground', className)}>{children}</Still>;
  }

  return (
    <MotionComponent
      animate={{ backgroundPosition: '0% center' }}
      className={cn(
        'relative m-0 inline-block bg-[length:250%_100%,auto] bg-clip-text text-transparent',
        '[--bg:linear-gradient(90deg,#0000_calc(50%-var(--spread)),var(--color-background),#0000_calc(50%+var(--spread)))] [background-repeat:no-repeat,padding-box]',
        className,
      )}
      initial={{ backgroundPosition: '100% center' }}
      style={
        {
          '--spread': `${dynamicSpread}px`,
          backgroundImage:
            'var(--bg), linear-gradient(var(--color-muted-foreground), var(--color-muted-foreground))',
        } as CSSProperties
      }
      transition={{
        repeat: Number.POSITIVE_INFINITY,
        duration,
        ease: 'linear',
      }}
    >
      {children}
    </MotionComponent>
  );
};

export const Shimmer = memo(ShimmerComponent);
