import type { ReactNode } from "react";
import type { Check, Link } from "../api";

export function Card({ title, action, children, className = "" }: { title?: ReactNode; action?: ReactNode; children: ReactNode; className?: string }) {
  return (
    <section className={`rounded-xl border border-zinc-800 bg-zinc-900/60 p-4 ${className}`}>
      {(title || action) && (
        <header className="mb-3 flex items-center justify-between gap-2">
          <h2 className="text-xs font-semibold uppercase tracking-wider text-zinc-400">{title}</h2>
          {action}
        </header>
      )}
      {children}
    </section>
  );
}

const tones = {
  green: "bg-emerald-500/15 text-emerald-300 ring-emerald-500/30",
  red: "bg-rose-500/15 text-rose-300 ring-rose-500/30",
  amber: "bg-amber-500/15 text-amber-300 ring-amber-500/30",
  blue: "bg-sky-500/15 text-sky-300 ring-sky-500/30",
  zinc: "bg-zinc-500/15 text-zinc-300 ring-zinc-500/30",
} as const;

export function Badge({ tone = "zinc", children }: { tone?: keyof typeof tones; children: ReactNode }) {
  return <span className={`inline-flex items-center rounded-md px-2 py-0.5 text-xs font-medium ring-1 ring-inset ${tones[tone]}`}>{children}</span>;
}

export function VerdictBadge({ verdict, human }: { verdict: string; human?: boolean }) {
  const tone = verdict === "PASS" ? "green" : verdict === "DENY" ? "red" : "amber";
  return (
    <span className="inline-flex gap-1">
      <Badge tone={tone}>{verdict}</Badge>
      {human && verdict !== "DENY" && <Badge tone="blue">needs co-sign</Badge>}
    </span>
  );
}

const icons = { pass: ["✓", "text-emerald-400"], warn: ["!", "text-amber-400"], fail: ["✗", "text-rose-400"], unknown: ["?", "text-amber-300"] } as const;

export function CheckList({ checks, onlyIssues = false }: { checks: Check[]; onlyIssues?: boolean }) {
  const shown = onlyIssues ? checks.filter((c) => c.status !== "pass") : checks;
  if (!shown.length) return <p className="text-sm text-zinc-500">All checks passed.</p>;
  return (
    <ul className="space-y-1 text-sm">
      {shown.map((c, i) => {
        const [icon, color] = icons[c.status];
        return (
          <li key={`${c.name}-${i}`} className="flex gap-2">
            <span className={`w-4 shrink-0 text-center font-bold ${color}`} aria-label={c.status}>
              {icon}
            </span>
            <span>
              <span className="font-mono text-xs text-zinc-500">{c.layer}/{c.name}</span> <span className="text-zinc-300">{c.detail}</span>
            </span>
          </li>
        );
      })}
    </ul>
  );
}

export function Ext({ href, children }: { href: string; children: ReactNode }) {
  return (
    <a href={href} target="_blank" rel="noreferrer" className="text-sky-400 underline-offset-2 hover:underline">
      {children}
    </a>
  );
}

export function Links({ links }: { links: Link[] }) {
  if (!links.length) return null;
  return (
    <div className="flex flex-wrap gap-x-3 gap-y-1 text-sm">
      {links.map((l) => (
        <Ext key={l.url} href={l.url}>
          {l.label} ↗
        </Ext>
      ))}
    </div>
  );
}

export function Button({ children, onClick, disabled, variant = "primary" }: { children: ReactNode; onClick?: () => void; disabled?: boolean; variant?: "primary" | "secondary" | "danger" }) {
  const styles = {
    primary: "bg-sky-500 text-zinc-950 hover:bg-sky-400",
    secondary: "bg-zinc-800 text-zinc-100 hover:bg-zinc-700",
    danger: "bg-rose-500 text-zinc-950 hover:bg-rose-400",
  };
  return (
    <button type="button" onClick={onClick} disabled={disabled} className={`rounded-lg px-3 py-1.5 text-sm font-medium transition disabled:cursor-not-allowed disabled:opacity-40 ${styles[variant]}`}>
      {children}
    </button>
  );
}
