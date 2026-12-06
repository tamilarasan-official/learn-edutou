"use client";

import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { createContext, useCallback, useContext, useEffect, useRef, useState, type FormEvent, type ReactNode } from "react";
import { api, json, SITE_URL } from "@/lib/api";
import type { User } from "@/lib/types";
import ThemeToggle from "./ThemeToggle";
import { cx, Spinner } from "./ui";

interface AdminContext {
  user: User;
  unseen: number;
  refreshCounts: () => void;
}

const Ctx = createContext<AdminContext | null>(null);
export const useAdmin = () => {
  const c = useContext(Ctx);
  if (!c) throw new Error("useAdmin outside AdminShell");
  return c;
};

/** Main tabs in the top bar. */
const TABS = [
  { href: "/", label: "Overview" },
  { href: "/enrolments", label: "Registrations", badge: true },
  { href: "/payments", label: "Payments" },
  { href: "/programmes", label: "Programmes" },
  { href: "/certificates", label: "Certificates" },
];

/** Settings pages: reached from the profile menu, with their own tabs. */
export const SETTINGS = [
  { href: "/whatsapp", label: "WhatsApp", hint: "Messages to everyone who enrols" },
  { href: "/analytics", label: "Analytics & Event Tracking", hint: "Clarity and Google tag" },
  { href: "/categories", label: "Categories & domains", hint: "Programmes menu and filters" },
  { href: "/settings", label: "Enrol form & emails", hint: "Form, emails and Razorpay" },
];

const SearchIcon = () => (
  <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" aria-hidden>
    <circle cx="11" cy="11" r="7" />
    <path d="m20 20-3.5-3.5" />
  </svg>
);
const Chevron = ({ open }: { open: boolean }) => (
  <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" aria-hidden className={cx("transition", open && "rotate-180")}>
    <path d="m6 9 6 6 6-6" />
  </svg>
);
const GearIcon = () => (
  <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
    <circle cx="12" cy="12" r="3" />
    <path d="M19.4 15a1.7 1.7 0 0 0 .3 1.8l.1.1a2 2 0 1 1-2.8 2.8l-.1-.1a1.7 1.7 0 0 0-1.8-.3 1.7 1.7 0 0 0-1 1.5V21a2 2 0 1 1-4 0v-.1a1.7 1.7 0 0 0-1.1-1.5 1.7 1.7 0 0 0-1.8.3l-.1.1a2 2 0 1 1-2.8-2.8l.1-.1a1.7 1.7 0 0 0 .3-1.8 1.7 1.7 0 0 0-1.5-1H3a2 2 0 1 1 0-4h.1a1.7 1.7 0 0 0 1.5-1.1 1.7 1.7 0 0 0-.3-1.8l-.1-.1a2 2 0 1 1 2.8-2.8l.1.1a1.7 1.7 0 0 0 1.8.3H9a1.7 1.7 0 0 0 1-1.5V3a2 2 0 1 1 4 0v.1a1.7 1.7 0 0 0 1 1.5 1.7 1.7 0 0 0 1.8-.3l.1-.1a2 2 0 1 1 2.8 2.8l-.1.1a1.7 1.7 0 0 0-.3 1.8V9a1.7 1.7 0 0 0 1.5 1H21a2 2 0 1 1 0 4h-.1a1.7 1.7 0 0 0-1.5 1Z" />
  </svg>
);

export default function AdminShell({ children }: { children: ReactNode }) {
  const router = useRouter();
  const pathname = usePathname();
  const [user, setUser] = useState<User | null>(null);
  const [unseen, setUnseen] = useState(0);
  const [menuOpen, setMenuOpen] = useState(false);
  const [searchOpen, setSearchOpen] = useState(false);
  const [q, setQ] = useState("");
  const menuRef = useRef<HTMLDivElement>(null);
  const searchRef = useRef<HTMLInputElement>(null);

  const refreshCounts = useCallback(() => {
    api<{ data: { unseen: number } }>("/api/cms/admin/enrolments/summary")
      .then((r) => setUnseen(r.data.unseen))
      .catch(() => {});
  }, []);

  useEffect(() => {
    let cancelled = false;
    api<{ user: User | null }>("/auth/user")
      .then(async (r) => {
        if (cancelled) return;
        if (!r.user) {
          // The access token may simply have expired; try the refresh cookie once.
          const again = await api("/auth/refresh", json("POST"))
            .then(() => api<{ user: User | null }>("/auth/user"))
            .catch(() => ({ user: null }));
          if (!again.user) return router.replace(`/login?next=${encodeURIComponent(pathname)}`);
          r = again;
        }
        if (r.user!.role?.toLowerCase() !== "admin") return router.replace("/login?denied=1");
        setUser(r.user);
      })
      .catch(() => router.replace("/login"));
    return () => {
      cancelled = true;
    };
    // Checked once per load; pages re-validate through API 401s.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    if (!user) return;
    const first = setTimeout(refreshCounts, 0);
    const t = setInterval(refreshCounts, 60_000);
    return () => {
      clearTimeout(first);
      clearInterval(t);
    };
  }, [user, refreshCounts]);

  // Close the profile menu on outside click or Escape.
  useEffect(() => {
    if (!menuOpen) return;
    const onDown = (e: MouseEvent) => {
      if (menuRef.current && !menuRef.current.contains(e.target as Node)) setMenuOpen(false);
    };
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && setMenuOpen(false);
    document.addEventListener("mousedown", onDown);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("mousedown", onDown);
      document.removeEventListener("keydown", onKey);
    };
  }, [menuOpen]);

  useEffect(() => {
    if (searchOpen) searchRef.current?.focus();
  }, [searchOpen]);

  if (!user) return <Spinner label="Checking your session…" />;

  const logout = async () => {
    await api("/auth/logout", json("POST")).catch(() => {});
    router.replace("/login");
  };

  const isActive = (href: string) => (href === "/" ? pathname === "/" : pathname.startsWith(href));
  const inSettings = SETTINGS.some((s) => isActive(s.href));
  const name = user.full_name?.trim() || user.email.split("@")[0];

  const search = (e: FormEvent) => {
    e.preventDefault();
    const term = q.trim();
    setSearchOpen(false);
    setQ("");
    if (pathname === "/enrolments") window.dispatchEvent(new CustomEvent("admin-search", { detail: term }));
    router.push(term ? `/enrolments?q=${encodeURIComponent(term)}` : "/enrolments");
  };

  const tabs = (
    <nav aria-label="Main" className="flex max-w-full overflow-x-auto rounded-full bg-white p-1 shadow-[0_1px_2px_rgba(16,24,40,0.04)]">
      {TABS.map((t) => (
        <Link
          key={t.href}
          href={t.href}
          aria-current={isActive(t.href) ? "page" : undefined}
          className={cx(
            "relative flex shrink-0 items-center gap-2 whitespace-nowrap rounded-full px-4 py-2.5 text-sm transition sm:px-6 sm:text-[15px]",
            isActive(t.href) ? "bg-[#f1f1f4] font-medium text-neutral-900 shadow-[inset_0_0_0_1px_#e6e6ec]" : "text-neutral-500 hover:text-neutral-900",
          )}
        >
          {t.label}
          {t.badge && unseen > 0 && (
            <span className="rounded-full bg-[#ff5e00] px-1.5 py-0.5 text-[11px] font-semibold leading-none text-white" aria-label={`${unseen} new`}>
              {unseen}
            </span>
          )}
        </Link>
      ))}
    </nav>
  );

  return (
    <Ctx.Provider value={{ user, unseen, refreshCounts }}>
      <div className="mx-auto w-full max-w-[1440px] px-4 pb-12 pt-4 sm:px-6 lg:px-8 lg:pt-6">
        {/* Top bar */}
        <header className="flex flex-wrap items-center justify-between gap-3 lg:flex-nowrap">
          <Link href="/" className="flex items-center gap-2.5" aria-label="Edutou admin home">
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img src="/logo.jpg" alt="" className="h-9 w-9 rounded-xl" />
            <span className="text-2xl font-bold tracking-tight">edutou</span>
          </Link>

          <div className="order-3 w-full lg:order-none lg:w-auto">{tabs}</div>

          <div className="flex items-center gap-2 sm:gap-3">
            <ThemeToggle />
            {searchOpen ? (
              <form onSubmit={search} className="flex items-center gap-2 rounded-full bg-white py-1.5 pl-4 pr-1.5 shadow-[0_1px_2px_rgba(16,24,40,0.04)]">
                <input
                  ref={searchRef}
                  value={q}
                  onChange={(e) => setQ(e.target.value)}
                  onBlur={() => !q && setSearchOpen(false)}
                  onKeyDown={(e) => e.key === "Escape" && setSearchOpen(false)}
                  placeholder="Search name, email, phone…"
                  aria-label="Search registrations"
                  className="w-36 bg-transparent text-sm outline-none sm:w-56"
                />
                <button type="submit" aria-label="Search" className="grid h-9 w-9 place-items-center rounded-full bg-[#f1f1f4] text-neutral-600">
                  <SearchIcon />
                </button>
              </form>
            ) : (
              <button
                type="button"
                onClick={() => setSearchOpen(true)}
                aria-label="Search registrations"
                className="grid h-12 w-12 place-items-center rounded-full bg-white text-neutral-500 shadow-[0_1px_2px_rgba(16,24,40,0.04)] hover:text-neutral-900"
              >
                <SearchIcon />
              </button>
            )}

            <div ref={menuRef} className="relative">
              <button
                type="button"
                onClick={() => setMenuOpen((o) => !o)}
                aria-haspopup="menu"
                aria-expanded={menuOpen}
                className={cx(
                  "flex items-center gap-3 rounded-full bg-white py-1.5 pl-1.5 pr-3 shadow-[0_1px_2px_rgba(16,24,40,0.04)] transition sm:pr-4",
                  (menuOpen || inSettings) && "ring-2 ring-[#ff5e00]/25",
                )}
              >
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img src="/logo.jpg" alt="" className="h-10 w-10 shrink-0 rounded-full bg-white object-cover ring-1 ring-neutral-100" />
                <span className="hidden min-w-0 text-left sm:block">
                  <span className="block max-w-[160px] truncate text-[15px] font-semibold leading-tight">{name}</span>
                  <span className="block max-w-[160px] truncate text-xs text-neutral-400">{user.email}</span>
                </span>
                <span className="text-neutral-400">
                  <Chevron open={menuOpen} />
                </span>
              </button>

              {menuOpen && (
                <div role="menu" className="absolute right-0 top-[calc(100%+8px)] z-50 w-72 rounded-3xl bg-white p-2 shadow-[0_12px_40px_rgba(16,24,40,0.14)]">
                  <div className="flex items-center gap-3 px-3 py-3 sm:hidden">
                    {/* eslint-disable-next-line @next/next/no-img-element */}
                    <img src="/logo.jpg" alt="" className="h-9 w-9 shrink-0 rounded-full bg-white object-cover ring-1 ring-neutral-100" />
                    <span className="min-w-0">
                      <span className="block truncate font-semibold">{name}</span>
                      <span className="block truncate text-xs text-neutral-400">{user.email}</span>
                    </span>
                  </div>
                  <p className="flex items-center gap-2 px-3 pb-1 pt-2 text-xs font-semibold uppercase tracking-wide text-neutral-400">
                    <GearIcon /> Settings
                  </p>
                  {SETTINGS.map((s) => (
                    <Link
                      key={s.href}
                      href={s.href}
                      role="menuitem"
                      onClick={() => setMenuOpen(false)}
                      className={cx("block rounded-2xl px-3 py-2.5 transition", isActive(s.href) ? "bg-orange-50" : "hover:bg-[#f6f6f9]")}
                    >
                      <span className={cx("block text-sm font-medium", isActive(s.href) ? "text-[#c74a00]" : "text-neutral-800")}>{s.label}</span>
                      <span className="block text-xs text-neutral-400">{s.hint}</span>
                    </Link>
                  ))}
                  <div className="my-2 h-px bg-neutral-100" />
                  <a href={SITE_URL} target="_blank" rel="noreferrer" role="menuitem" className="block rounded-2xl px-3 py-2.5 text-sm text-neutral-700 hover:bg-[#f6f6f9]">
                    View website ↗
                  </a>
                  <button type="button" role="menuitem" onClick={logout} className="block w-full rounded-2xl px-3 py-2.5 text-left text-sm font-medium text-red-600 hover:bg-red-50">
                    Log out
                  </button>
                </div>
              )}
            </div>
          </div>
        </header>

        {/* Settings pages share their own tabs. */}
        {inSettings && (
          <div className="mt-6 flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
            <p className="flex items-center gap-2 text-sm font-semibold uppercase tracking-wide text-neutral-400">
              <GearIcon /> Settings
            </p>
            <nav aria-label="Settings" className="flex max-w-full overflow-x-auto rounded-full bg-white p-1 shadow-[0_1px_2px_rgba(16,24,40,0.04)]">
              {SETTINGS.map((s) => (
                <Link
                  key={s.href}
                  href={s.href}
                  aria-current={isActive(s.href) ? "page" : undefined}
                  className={cx(
                    "shrink-0 whitespace-nowrap rounded-full px-4 py-2 text-sm transition",
                    isActive(s.href) ? "bg-[#f1f1f4] font-medium text-neutral-900 shadow-[inset_0_0_0_1px_#e6e6ec]" : "text-neutral-500 hover:text-neutral-900",
                  )}
                >
                  {s.label}
                </Link>
              ))}
            </nav>
          </div>
        )}

        <main className="mt-6">{children}</main>
      </div>
    </Ctx.Provider>
  );
}

export function PageHeader({ title, description, actions }: { title: string; description?: ReactNode; actions?: ReactNode }) {
  return (
    <div className="mb-6 flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
      <div>
        <h1 className="text-3xl font-semibold tracking-tight text-neutral-900">{title}</h1>
        {description && <p className="mt-1.5 text-sm text-neutral-500">{description}</p>}
      </div>
      {actions && <div className="flex flex-wrap gap-2">{actions}</div>}
    </div>
  );
}
