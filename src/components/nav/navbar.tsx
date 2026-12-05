"use client";

import Link from "next/link";
import { usePathname, useSearchParams } from "next/navigation";
import { useRef, useState } from "react";
import { Search, Scale, User, Menu, X } from "lucide-react";
import { Logo } from "@/components/nav/logo";
import { cn } from "@/lib/utils";
import { useDiscovery } from "@/store/discovery";
import { IconButton } from "@/components/ui/button";
import { useCustomer } from "@/components/auth/auth-provider";
import { authPageHref } from "@/lib/auth/email-link";

const LINKS = [
  { href: "/search?type=buy", label: "Buy" },
  { href: "/search?type=rent", label: "Rent" },
  { href: "/projects", label: "Projects" },
  { href: "/localities", label: "Localities" },
  { href: "/developers", label: "Developers" },
  { href: "/insights", label: "Insights" },
];

export function Navbar({ sampleCatalog = false }: { sampleCatalog?: boolean }) {
  const customer = useCustomer();
  const pathname = usePathname();
  const searchParams = useSearchParams();
  const accountNext = pathname === "/login" || pathname === "/signup" ? searchParams.get("next") ?? "/profile" : pathname + (searchParams.size ? `?${searchParams}` : "");
  const compareCount = useDiscovery((state) => state.compareIds.length);
  const [mobileOpen, setMobileOpen] = useState(false);
  const menuButton = useRef<HTMLButtonElement>(null);
  const setPaletteOpen = useDiscovery((s) => s.setPaletteOpen);
  function isCurrent(href: string) {
    const [path, query] = href.split("?");
    return path === pathname && (!query || (searchParams.get("type") ?? "buy") === new URLSearchParams(query).get("type"));
  }

  return (
    <header
      className="sticky top-0 z-50 h-[var(--nav-h)] w-full border-b border-line bg-raised text-ink"
      onKeyDown={event => {
        if (event.key !== "Escape" || !mobileOpen) return;
        setMobileOpen(false);
        menuButton.current?.focus();
      }}
    >
      {sampleCatalog && !pathname.startsWith("/admin") && (
        <aside data-catalog-notice aria-label="Sample inventory" className="flex h-8 items-center justify-center border-b border-line bg-paper px-3 text-center text-[11px] font-semibold text-muted sm:text-xs">
          Demo properties · Illustrative photos, prices and availability
        </aside>
      )}
      <nav aria-label="Main" className="mx-auto flex h-[72px] max-w-[var(--layout-max)] items-center gap-2 px-[var(--layout-gutter)] xl:gap-7">
        <Logo size="md" />

        <ul className="hidden flex-1 items-center gap-1 lg:flex">
          {LINKS.map((link) => <li key={link.href}>
            <Link href={link.href} aria-current={isCurrent(link.href) ? "page" : undefined}
              className="flex min-h-11 items-center rounded-md px-2.5 text-sm font-semibold text-muted transition-colors hover:bg-sunk hover:text-ink aria-[current=page]:bg-accent-wash aria-[current=page]:text-accent motion-reduce:transition-none">
              {link.label}
            </Link>
          </li>)}
        </ul>

        <div className="ml-auto flex items-center gap-2">
          {!["/", "/search", "/projects"].includes(pathname) && <button
            type="button"
            onClick={() => { setMobileOpen(false); setPaletteOpen(true); }}
            className="flex h-11 min-w-11 items-center justify-center gap-2 rounded-full border border-line bg-raised text-sm text-muted hover:border-line-strong xl:px-3"
            aria-label="Search PropIT"
          >
            <Search size={16} aria-hidden="true" strokeWidth={1.75} />
            <span className="hidden xl:inline">Search</span>
            <kbd aria-hidden="true" className="hidden rounded border border-line bg-sunk px-1.5 py-0.5 font-sans text-[10px] text-faint xl:inline">
              ⌘K
            </kbd>
          </button>}

          <Link href="/compare" aria-current={pathname === "/compare" ? "page" : undefined}
            className={cn(
              "inline-flex h-11 min-w-11 items-center justify-center gap-1.5 rounded-full border border-line px-2.5 text-sm font-semibold hover:border-line-strong",
              compareCount > 0 || pathname === "/compare" ? "bg-accent-wash text-accent" : "bg-raised text-muted",
            )}
            aria-label={`Open comparison, ${compareCount} selected`}>
            <Scale size={15} aria-hidden="true" />
            <span className="hidden xl:inline">Compare</span>
            {compareCount > 0 && <span>{compareCount}</span>}
          </Link>

          {!customer.demo && !customer.loading && !customer.user && <Link href={authPageHref("login", accountNext)} className="hidden h-11 items-center rounded-full bg-accent px-4 text-[13px] font-semibold text-accent-ink transition-colors hover:bg-accent-hover xl:inline-flex">Log in</Link>}

          <Link
            href="/profile"
            className="grid size-11 place-items-center rounded-full border border-line bg-raised text-muted transition-colors hover:border-line-strong hover:text-ink"
            aria-label="Your profile"
          >
            <User size={15} aria-hidden="true" strokeWidth={1.75} />
          </Link>

            <IconButton ref={menuButton} className="lg:hidden" variant="quiet" onClick={() => setMobileOpen(value => !value)}
              aria-label={mobileOpen ? "Close menu" : "Open menu"} aria-expanded={mobileOpen} aria-controls="mobile-navigation">
              {mobileOpen ? <X size={18} aria-hidden="true" /> : <Menu size={18} aria-hidden="true" />}
            </IconButton>
        </div>
      </nav>

        <nav id="mobile-navigation" aria-label="Mobile destinations" hidden={!mobileOpen} className="max-h-[calc(100dvh-var(--nav-h))] overflow-y-auto border-t border-line bg-raised px-5 py-3 shadow-e2 lg:hidden">
          <ul className="grid gap-1">
            {LINKS.map((l) => (
              <li key={l.label}>
                <Link
                  href={l.href}
                  onClick={() => setMobileOpen(false)}
                  aria-current={isCurrent(l.href) ? "page" : undefined}
                  className="flex min-h-11 items-center rounded-md px-3 text-[15px] text-ink aria-[current=page]:bg-accent-wash aria-[current=page]:text-accent"
                >
                  {l.label}
                </Link>
              </li>
            ))}
          </ul>
          {!customer.demo && !customer.loading && !customer.user && <div className="mt-2 grid grid-cols-2 gap-2 border-t border-line pt-3">
            <Link href={authPageHref("login", accountNext)} onClick={() => setMobileOpen(false)} className="flex min-h-11 items-center justify-center rounded-xl border border-line text-sm font-semibold text-ink">Log in</Link>
            <Link href={authPageHref("signup", accountNext)} onClick={() => setMobileOpen(false)} className="flex min-h-11 items-center justify-center rounded-xl bg-accent text-sm font-semibold text-accent-ink">Create account</Link>
          </div>}
        </nav>
    </header>
  );
}
