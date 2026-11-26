import type { HTMLAttributes, ReactNode } from "react";
import { cn } from "../../lib/utils.ts";

/** 统一卡面：surface 背景 + 描边 + 语义圆角，可选抬升阴影。 */
export function Card({
  className,
  elevation = "flat",
  ...props
}: HTMLAttributes<HTMLElement> & {
  elevation?: "flat" | "raised";
}) {
  return (
    <section
      className={cn(
        "min-w-0 rounded-card border border-line bg-surface",
        elevation === "raised" && "shadow-raised",
        className,
      )}
      {...props}
    />
  );
}

export function CardHeader({
  title,
  description,
  actions,
  className,
  children,
}: {
  title?: ReactNode;
  description?: ReactNode;
  actions?: ReactNode;
  className?: string;
  children?: ReactNode;
}) {
  return (
    <header
      className={cn(
        "flex min-h-11 flex-wrap items-center gap-2 border-b border-line-soft px-4 py-2.5",
        className,
      )}
    >
      {title ? (
        <div className="min-w-0">
          <h2 className="text-label font-semibold text-ink">{title}</h2>
          {description ? (
            <p className="mt-0.5 text-caption text-ink-3">{description}</p>
          ) : null}
        </div>
      ) : null}
      {children}
      {actions ? (
        <div className="ml-auto flex shrink-0 items-center gap-2">{actions}</div>
      ) : null}
    </header>
  );
}

export function CardBody({
  className,
  ...props
}: HTMLAttributes<HTMLDivElement>) {
  return <div className={cn("min-w-0 p-4", className)} {...props} />;
}

/** 区块小标题：11px 大写风格的次要标签。 */
export function SectionTitle({
  className,
  ...props
}: HTMLAttributes<HTMLHeadingElement>) {
  return (
    <h3
      className={cn(
        "text-micro font-medium tracking-wide text-ink-3",
        className,
      )}
      {...props}
    />
  );
}
