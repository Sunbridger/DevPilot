import { cva, type VariantProps } from "class-variance-authority";
import { forwardRef } from "react";
import type { ButtonHTMLAttributes } from "react";
import { cn } from "../../lib/utils.ts";

const button = cva(
  "inline-flex items-center justify-center gap-1.5 rounded-md font-medium transition-colors disabled:pointer-events-none disabled:opacity-40 whitespace-nowrap",
  {
    variants: {
      variant: {
        primary:
          "bg-primary text-primary-foreground hover:opacity-90 disabled:bg-surface-selected disabled:text-ink-3 disabled:opacity-100",
        secondary:
          "border border-line bg-surface text-ink hover:bg-surface-hover",
        ghost: "text-ink-2 hover:bg-surface-hover hover:text-ink",
        subtle: "bg-surface-selected text-ink hover:bg-surface-hover",
        danger:
          "bg-danger text-white hover:opacity-90 disabled:bg-surface-selected disabled:text-ink-3 disabled:opacity-100",
        "danger-ghost": "text-danger-ink hover:bg-danger-soft",
      },
      size: {
        xs: "h-6 px-2 text-micro",
        sm: "h-7 px-2.5 text-caption",
        md: "h-8 px-3 text-label",
        lg: "h-9 px-4 text-body",
        icon: "size-7",
        "icon-sm": "size-6",
      },
    },
    defaultVariants: { variant: "secondary", size: "sm" },
  },
);

export interface ButtonProps
  extends ButtonHTMLAttributes<HTMLButtonElement>,
    VariantProps<typeof button> {}

export const Button = forwardRef<HTMLButtonElement, ButtonProps>(
  function Button({ className, variant, size, ...props }, ref) {
    return (
      <button
        ref={ref}
        className={cn(button({ variant, size }), className)}
        {...props}
      />
    );
  },
);
