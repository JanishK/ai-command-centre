import { useEffect, useState } from "react";
import { NavLink, Outlet, useLocation } from "react-router";
import { useQuery } from "@tanstack/react-query";
import { Bell, ChevronsLeft, ChevronsRight, LogOut, Menu, Moon, Sun, X } from "lucide-react";
import { NAV } from "@/lib/nav";
import { get } from "@/lib/api";
import { cn } from "@/components/ui";
import { useLogout, useMe } from "@/hooks/useAuth";
import { useTheme } from "@/hooks/useTheme";
import type { Notification } from "@/lib/types";

function readCollapsed() {
  try { return localStorage.getItem("cc-sidebar") === "collapsed"; } catch { return false; }
}

export function AppShell() {
  const [collapsed, setCollapsed] = useState(readCollapsed);
  const [mobileOpen, setMobileOpen] = useState(false);
  const location = useLocation();
  const { data: me } = useMe();
  const { theme, toggle } = useTheme();
  const logout = useLogout();
  const { data: notes } = useQuery({ queryKey: ["notifications"], queryFn: () => get<{ notifications: Notification[] }>("/security/notifications"), refetchInterval: 60_000 });
  const unread = notes?.notifications.filter((n) => !n.readAt).length ?? 0;

  useEffect(() => setMobileOpen(false), [location.pathname]);
  useEffect(() => {
    try { localStorage.setItem("cc-sidebar", collapsed ? "collapsed" : "expanded"); } catch { /* ignore */ }
  }, [collapsed]);

  const sidebar = (isMobile: boolean) => (
    <div className="flex h-full flex-col">
      <div className={cn("flex h-14 items-center gap-2.5 px-4", collapsed && !isMobile && "justify-center px-0")}>
        <div className="grid size-7 shrink-0 place-items-center rounded-lg bg-accent text-accent-fg">
          <svg viewBox="0 0 24 24" className="size-4" fill="none" stroke="currentColor" strokeWidth="2.6" strokeLinecap="round" strokeLinejoin="round"><path d="M5 13l4 4L19 7" /></svg>
        </div>
        {(!collapsed || isMobile) && <span className="truncate text-sm font-semibold tracking-tight">Command Centre</span>}
        {isMobile && <button onClick={() => setMobileOpen(false)} className="ml-auto rounded-md p-1.5 text-muted hover:bg-surface-2" aria-label="Close menu"><X className="size-4" /></button>}
      </div>
      <nav className="flex-1 space-y-0.5 overflow-y-auto px-2 py-2" aria-label="Main">
        {NAV.map((item) => (
          <NavLink
            key={item.to}
            to={item.to}
            end={item.to === "/"}
            title={collapsed && !isMobile ? item.label : undefined}
            className={({ isActive }) => cn(
              "group flex h-9 items-center gap-3 rounded-lg px-2.5 text-[13.5px] transition-colors",
              collapsed && !isMobile && "justify-center px-0",
              isActive ? "bg-surface-2 font-medium text-text" : "text-muted hover:bg-surface-2/70 hover:text-text",
            )}
          >
            <item.icon className="size-[18px] shrink-0" />
            {(!collapsed || isMobile) && (
              <>
                <span className="truncate">{item.label}</span>
                {item.to === "/notifications" && unread > 0 && <span className="ml-auto rounded-full bg-accent px-1.5 text-[10px] font-semibold leading-4 text-accent-fg">{unread}</span>}
                {item.phase && <span className="ml-auto text-[10px] text-muted/70">Soon</span>}
              </>
            )}
          </NavLink>
        ))}
      </nav>
      <div className="border-t border-border p-2">
        {(!collapsed || isMobile) && me?.user && (
          <div className="px-2.5 py-2">
            <p className="truncate text-[13px] font-medium">{me.user.name}</p>
            <p className="truncate text-xs text-muted">{me.user.email}</p>
          </div>
        )}
        <button
          onClick={() => logout.mutate()}
          className={cn("flex h-9 w-full items-center gap-3 rounded-lg px-2.5 text-[13.5px] text-muted hover:bg-surface-2 hover:text-text", collapsed && !isMobile && "justify-center px-0")}
          title="Sign out"
        >
          <LogOut className="size-[18px]" />{(!collapsed || isMobile) && "Sign out"}
        </button>
        {!isMobile && (
          <button
            onClick={() => setCollapsed((c) => !c)}
            className={cn("mt-0.5 flex h-9 w-full items-center gap-3 rounded-lg px-2.5 text-[13.5px] text-muted hover:bg-surface-2 hover:text-text", collapsed && "justify-center px-0")}
            aria-label={collapsed ? "Expand sidebar" : "Collapse sidebar"}
          >
            {collapsed ? <ChevronsRight className="size-[18px]" /> : <><ChevronsLeft className="size-[18px]" />Collapse</>}
          </button>
        )}
      </div>
    </div>
  );

  const current = NAV.find((n) => (n.to === "/" ? location.pathname === "/" : location.pathname.startsWith(n.to)));

  return (
    <div className="flex h-full">
      <aside className={cn("hidden shrink-0 border-r border-border bg-surface transition-[width] duration-200 lg:block", collapsed ? "w-[60px]" : "w-60")}>{sidebar(false)}</aside>

      {/* Mobile / tablet drawer */}
      <div className={cn("fixed inset-0 z-40 lg:hidden", mobileOpen ? "pointer-events-auto" : "pointer-events-none")} aria-hidden={!mobileOpen}>
        <div className={cn("absolute inset-0 bg-black/40 transition-opacity", mobileOpen ? "opacity-100" : "opacity-0")} onClick={() => setMobileOpen(false)} />
        <aside className={cn("absolute inset-y-0 left-0 w-72 border-r border-border bg-surface shadow-xl transition-transform duration-200", mobileOpen ? "translate-x-0" : "-translate-x-full")}>{sidebar(true)}</aside>
      </div>

      <div className="flex min-w-0 flex-1 flex-col">
        <header className="sticky top-0 z-30 flex h-14 shrink-0 items-center gap-2 border-b border-border bg-bg/80 px-4 backdrop-blur-md sm:px-6">
          <button className="-ml-1.5 rounded-md p-1.5 text-muted hover:bg-surface-2 lg:hidden" onClick={() => setMobileOpen(true)} aria-label="Open menu"><Menu className="size-5" /></button>
          <span className="text-sm font-medium lg:hidden">{current?.label}</span>
          <div className="ml-auto flex items-center gap-1">
            <NavLink to="/notifications" className="relative rounded-lg p-2 text-muted hover:bg-surface-2 hover:text-text" aria-label={`Notifications (${unread} unread)`}>
              <Bell className="size-[18px]" />
              {unread > 0 && <span className="absolute right-1.5 top-1.5 size-2 rounded-full bg-danger ring-2 ring-bg" />}
            </NavLink>
            <button onClick={toggle} className="rounded-lg p-2 text-muted hover:bg-surface-2 hover:text-text" aria-label="Toggle dark mode">
              {theme === "dark" ? <Sun className="size-[18px]" /> : <Moon className="size-[18px]" />}
            </button>
          </div>
        </header>
        <main className="flex-1 overflow-y-auto">
          <div className="mx-auto w-full max-w-7xl px-4 py-6 sm:px-6 lg:px-8 lg:py-8"><Outlet /></div>
        </main>
      </div>
    </div>
  );
}
