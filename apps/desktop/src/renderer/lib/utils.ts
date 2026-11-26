import { clsx, type ClassValue } from "clsx";
import { extendTailwindMerge } from "tailwind-merge";

/**
 * Our type scale and palette use semantic names (`text-label`, `text-ink`).
 * Without teaching tailwind-merge about them it treats both as `text-*`
 * conflicts and silently drops the color class.
 */
const twMerge = extendTailwindMerge({
  extend: {
    classGroups: {
      "font-size": [
        {
          text: [
            "micro",
            "caption",
            "label",
            "body",
            "body-lg",
            "title-sm",
            "title",
            "title-lg",
            "display",
          ],
        },
      ],
      "text-color": [
        {
          text: [
            "ink",
            "ink-2",
            "ink-3",
            "ink-faint",
            "primary",
            "primary-foreground",
            "accent",
            "danger",
            "warning",
            "success",
            "info",
            "agent",
            "violet",
          ],
        },
      ],
    },
  },
});

export function cn(...inputs: ClassValue[]): string {
  return twMerge(clsx(inputs));
}
