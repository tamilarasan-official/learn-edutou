"use client";

import { useState, type MouseEvent } from "react";
import { cx } from "./ui";

/** Saved choice; light is the default. Read before paint by the script in app/layout.tsx. */
export const THEME_KEY = "edutou-admin-theme";

const DURATION = 1800; // same speed and curve as datablue.dev
const EASING = "cubic-bezier(0.85, 0, 0.15, 1)";

type DocWithVT = Document & {
  startViewTransition?: (cb: () => void) => { ready: Promise<void>; finished: Promise<void> };
};

function apply(dark: boolean) {
  document.documentElement.classList.toggle("dark", dark);
  try {
    localStorage.setItem(THEME_KEY, dark ? "dark" : "light");
  } catch {}
}

/**
 * Round light/dark button. Switching draws the new theme as a circle growing
 * out of the button (going dark), or shrinks the dark theme back into it
 * (going light), like datablue.dev. Without View Transitions, or with
 * reduced motion, it fades instead.
 */
export default function ThemeToggle({ className }: { className?: string }) {
  const [dark, setDark] = useState(() => document.documentElement.classList.contains("dark"));

  const toggle = (e: MouseEvent<HTMLButtonElement>) => {
    const next = !dark;
    const doc = document as DocWithVT;
    const reduce = window.matchMedia("(prefers-reduced-motion: reduce)").matches;

    if (!doc.startViewTransition || reduce) {
      const root = document.documentElement;
      root.classList.add("theme-fade");
      apply(next);
      setDark(next);
      window.setTimeout(() => root.classList.remove("theme-fade"), 400);
      return;
    }

    // Start from the button's centre (keyboard clicks have no pointer position).
    const r = e.currentTarget.getBoundingClientRect();
    const x = e.clientX || r.left + r.width / 2;
    const y = e.clientY || r.top + r.height / 2;
    const radius = Math.hypot(Math.max(x, innerWidth - x), Math.max(y, innerHeight - y));

    // The dark layer is always the one on top: growing in, or shrinking away.
    const layer = document.createElement("style");
    layer.textContent = next
      ? "::view-transition-new(root){z-index:9999}::view-transition-old(root){z-index:1}"
      : "::view-transition-old(root){z-index:9999}::view-transition-new(root){z-index:1}";
    document.head.appendChild(layer);

    const t = doc.startViewTransition(() => {
      apply(next);
      setDark(next);
    });
    t.ready.then(() => {
      const from = `circle(0px at ${x}px ${y}px)`;
      const to = `circle(${radius}px at ${x}px ${y}px)`;
      document.documentElement.animate(
        { clipPath: next ? [from, to] : [to, from] },
        { duration: DURATION, easing: EASING, pseudoElement: next ? "::view-transition-new(root)" : "::view-transition-old(root)", fill: "both" },
      );
    });
    t.finished.finally(() => layer.remove());
  };

  return (
    <button
      type="button"
      onClick={toggle}
      aria-label={dark ? "Switch to light theme" : "Switch to dark theme"}
      title={dark ? "Light theme" : "Dark theme"}
      className={cx(
        "relative grid h-12 w-12 shrink-0 place-items-center overflow-hidden rounded-full bg-white text-neutral-500 shadow-[0_1px_2px_rgba(16,24,40,0.04)] transition hover:text-neutral-900",
        className,
      )}
    >
      {/* Moon (shown in light) and sun (shown in dark) swap with a turn. */}
      <svg
        width="19"
        height="19"
        viewBox="0 0 24 24"
        fill="none"
        stroke="currentColor"
        strokeWidth="1.8"
        strokeLinecap="round"
        strokeLinejoin="round"
        aria-hidden
        className={cx("absolute transition-all duration-500 ease-[cubic-bezier(0.34,1.56,0.64,1)]", dark ? "-rotate-90 scale-0 opacity-0" : "rotate-0 scale-100 opacity-100")}
      >
        <path d="M20.5 14.1A8.5 8.5 0 1 1 9.9 3.5a6.6 6.6 0 0 0 10.6 10.6Z" />
      </svg>
      <svg
        width="20"
        height="20"
        viewBox="0 0 24 24"
        fill="none"
        stroke="currentColor"
        strokeWidth="1.8"
        strokeLinecap="round"
        aria-hidden
        className={cx("absolute text-[#ffb27f] transition-all duration-500 ease-[cubic-bezier(0.34,1.56,0.64,1)]", dark ? "rotate-0 scale-100 opacity-100" : "rotate-90 scale-0 opacity-0")}
      >
        <circle cx="12" cy="12" r="4.2" />
        <path d="M12 2.5v2M12 19.5v2M4.6 4.6 6 6M18 18l1.4 1.4M2.5 12h2M19.5 12h2M4.6 19.4 6 18M18 6l1.4-1.4" />
      </svg>
    </button>
  );
}
