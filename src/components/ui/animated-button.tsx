import * as React from "react";
import { cn } from "@/lib/utils";
import "./animated-button.css";

export type AnimatedButtonVariant =
  | "sweep"
  | "shine"
  | "spark"
  | "flip"
  | "warp"
  | "circleExpand"
  | "expand"
  | "badgeArrow"
  | "iconSwap"
  | "typewriter";

export type AnimatedButtonSize = "sm" | "md" | "lg";

type BaseProps = Omit<React.ButtonHTMLAttributes<HTMLButtonElement>, "children"> & {
  variant: AnimatedButtonVariant;
  size?: AnimatedButtonSize;
  block?: boolean;
  /** Visible label (idle state). */
  children: React.ReactNode;
  /** Optional secondary label used by `flip`, `warp`, `typewriter`, `expand`. */
  doneLabel?: React.ReactNode;
  /** Icon used by `iconSwap` and `expand` variants. */
  icon?: React.ReactNode;
  /** `true` colors the warp variant with the destructive token. */
  danger?: boolean;
};

const sizeClass = (s?: AnimatedButtonSize) => (s === "sm" ? "ab--sm" : s === "lg" ? "ab--lg" : "");

const ArrowGlyph = () => (
  <svg viewBox="0 0 14 15" fill="none" xmlns="http://www.w3.org/2000/svg" aria-hidden="true">
    <path
      d="M13.376 11.552l-.264-10.44-10.44-.24.024 2.28 6.96-.048L.2 12.56l1.488 1.488 9.432-9.432-.048 6.912 2.304.024z"
      fill="currentColor"
    />
  </svg>
);

const DefaultDownloadIcon = () => (
  <svg
    xmlns="http://www.w3.org/2000/svg"
    width="18"
    height="18"
    viewBox="0 0 24 24"
    fill="none"
    stroke="currentColor"
    strokeWidth="2"
    strokeLinecap="round"
    strokeLinejoin="round"
    aria-hidden="true"
  >
    <path d="M12 15V3m0 12l-4-4m4 4l4-4M2 17l.621 2.485A2 2 0 0 0 4.561 21h14.878a2 2 0 0 0 1.94-1.515L22 17" />
  </svg>
);

export const AnimatedButton = React.forwardRef<HTMLButtonElement, BaseProps>(function AnimatedButton(
  { variant, size, block, className, children, doneLabel, icon, danger, type = "button", ...rest },
  ref,
) {
  const baseCls = cn(
    "ab",
    `ab--${variant === "circleExpand" ? "circle-expand" : variant === "iconSwap" ? "icon-swap" : variant === "badgeArrow" ? "badge" : variant}`,
    sizeClass(size),
    block && "ab--block",
    variant === "warp" && danger && "ab--danger",
    className,
  );

  switch (variant) {
    case "flip":
      return (
        <button ref={ref} type={type} className={baseCls} {...rest}>
          <span className="ab-flip__inner">
            <span className="ab-flip__front">{children}</span>
            <span className="ab-flip__back">{doneLabel ?? children}</span>
          </span>
        </button>
      );
    case "warp":
      return (
        <button ref={ref} type={type} className={baseCls} {...rest}>
          <span className="ab-warp__ring" aria-hidden="true" />
          <span className="ab-warp__trail" aria-hidden="true" />
          <span className="ab-warp__text">{children}</span>
          <span className="ab-warp__done" aria-hidden="true">
            {doneLabel ?? children}
          </span>
        </button>
      );
    case "circleExpand":
      return (
        <button ref={ref} type={type} className={baseCls} {...rest}>
          <span className="ab-ce__circle" aria-hidden="true">
            <span className="ab-ce__arrow" />
          </span>
          <span className="ab-ce__text">{children}</span>
        </button>
      );
    case "expand": {
      const label = typeof children === "string" ? children : (doneLabel as string) || "";
      return (
        <button ref={ref} type={type} className={baseCls} data-label={label} aria-label={label || undefined} {...rest}>
          <span className="ab-exp__icon">{icon ?? <DefaultDownloadIcon />}</span>
        </button>
      );
    }
    case "badgeArrow":
      return (
        <button ref={ref} type={type} className={baseCls} {...rest}>
          <span className="ab-badge__text">{children}</span>
          <span className="ab-badge__icon" aria-hidden="true">
            <ArrowGlyph />
            <span className="ab-badge__icon-copy">
              <ArrowGlyph />
            </span>
          </span>
        </button>
      );
    case "iconSwap":
      return (
        <button ref={ref} type={type} className={baseCls} {...rest}>
          <span className="ab-is__inner">
            <span className="ab-is__text">{children}</span>
            <span className="ab-is__icon" aria-hidden="true">
              {icon ?? <DefaultDownloadIcon />}
            </span>
          </span>
        </button>
      );
    case "typewriter":
      return (
        <button ref={ref} type={type} className={baseCls} {...rest}>
          <span className="ab-tw__text-idle">{children}</span>
          <span className="ab-tw__text-done">{doneLabel ?? "Sent"}</span>
          <span className="ab-tw__cursor" aria-hidden="true" />
        </button>
      );
    case "sweep":
    case "shine":
    case "spark":
    default:
      return (
        <button ref={ref} type={type} className={baseCls} {...rest}>
          <span className="ab__text">{children}</span>
        </button>
      );
  }
});
