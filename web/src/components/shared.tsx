import { CircleAlertIcon, CircleCheckIcon, CircleHelpIcon, CircleXIcon, ExternalLinkIcon, type LucideIcon } from "lucide-react";
import type { ReactNode } from "react";
import { cn } from "@/lib/utils";
import type { Check, Link } from "../api";
import { tokenInfo } from "../format";
import { Badge } from "./ui/badge";
import { Tooltip, TooltipContent, TooltipTrigger } from "./ui/tooltip";

export function Ext({ href, children, className }: { href: string; children: ReactNode; className?: string }) {
  return (
    <a href={href} target="_blank" rel="noreferrer" className={cn("inline-flex items-center gap-1 text-brand underline-offset-4 hover:underline", className)}>
      {children}
      <ExternalLinkIcon className="size-3 shrink-0 opacity-70" aria-hidden="true" />
    </a>
  );
}

export function Links({ links }: { links: Link[] }) {
  if (!links.length) return null;
  return (
    <div className="flex flex-wrap gap-x-4 gap-y-1">
      {links.map((l) => (
        <Ext key={l.url} href={l.url}>
          {l.label}
        </Ext>
      ))}
    </div>
  );
}

export function SectionHeader({ id, eyebrow, title, description, action }: { id: string; eyebrow: string; title: string; description?: ReactNode; action?: ReactNode }) {
  return (
    <div className="flex flex-wrap items-end justify-between gap-4">
      <div className="flex max-w-3xl flex-col gap-1.5">
        <p className="font-mono text-xs font-medium tracking-wider text-brand uppercase">{eyebrow}</p>
        <h2 id={id} className="text-2xl font-semibold tracking-tight text-balance">
          {title}
        </h2>
        {description && <p className="text-pretty text-muted-foreground">{description}</p>}
      </div>
      {action}
    </div>
  );
}

export function VerdictBadge({ verdict, human }: { verdict: string; human?: boolean }) {
  const variant = verdict === "PASS" ? "success" : verdict === "DENY" ? "destructive" : "warning";
  return (
    <span className="inline-flex flex-wrap gap-1">
      <Badge variant={variant}>{verdict}</Badge>
      {human && verdict !== "DENY" && <Badge variant="info">needs co-sign</Badge>}
    </span>
  );
}

const STATUS: Record<Check["status"], { icon: LucideIcon; className: string; label: string }> = {
  pass: { icon: CircleCheckIcon, className: "text-success", label: "Passed" },
  warn: { icon: CircleAlertIcon, className: "text-warning", label: "Warning" },
  fail: { icon: CircleXIcon, className: "text-destructive", label: "Failed" },
  unknown: { icon: CircleHelpIcon, className: "text-warning", label: "Unknown" },
};

export function StatusIcon({ status }: { status: Check["status"] }) {
  const { icon: Icon, className, label } = STATUS[status];
  return <Icon className={cn("size-4 shrink-0", className)} role="img" aria-label={label} />;
}

const CHECK_LABELS: Record<string, string> = {
  allowlist: "Treasury allowlist",
  lookup: "Token lookup",
  deleted: "Token not deleted",
  paused: "Token not paused",
  admin_key: "Admin key",
  admin_controls: "Freeze / wipe / pause keys",
  custom_fees: "Custom fees",
  oracle_freshness: "Oracle freshness",
  oracle_agreement: "Oracle agreement",
  pool_vs_oracle: "Pool vs oracle drift",
  pool_exists: "Pool exists",
  quote: "Quote",
  price_impact: "Price impact at full size",
  round_trip: "Exit rehearsal (buy, then sell back)",
  lp_round_trip: "Liquidity add and remove rehearsal",
  lp_price_shock: "Liquidity under a price shock",
  execution_route: "Execution route",
};

export const checkLabel = (name: string) => CHECK_LABELS[name] ?? name.replaceAll("_", " ").replace(/^./, (c) => c.toUpperCase());

export function checkSummary(checks: Check[]) {
  const count = (s: Check["status"]) => checks.filter((c) => c.status === s).length;
  return { pass: count("pass"), warn: count("warn"), fail: count("fail"), unknown: count("unknown") };
}

export function CheckSummary({ checks }: { checks: Check[] }) {
  const s = checkSummary(checks);
  return (
    <span className="inline-flex flex-wrap gap-1">
      {s.pass > 0 && <Badge variant="success">{s.pass} passed</Badge>}
      {s.warn > 0 && <Badge variant="warning">{s.warn} warning{s.warn > 1 ? "s" : ""}</Badge>}
      {s.unknown > 0 && <Badge variant="warning">{s.unknown} unknown</Badge>}
      {s.fail > 0 && <Badge variant="destructive">{s.fail} failed</Badge>}
    </span>
  );
}

const ORDER: Record<Check["status"], number> = { fail: 0, unknown: 1, warn: 2, pass: 3 };

export function CheckList({ checks, onlyIssues = false }: { checks: Check[]; onlyIssues?: boolean }) {
  const shown = (onlyIssues ? checks.filter((c) => c.status !== "pass") : checks).toSorted((a, b) => ORDER[a.status] - ORDER[b.status]);
  if (!shown.length) return <p className="text-muted-foreground">Every check passed.</p>;
  return (
    <ul className="flex flex-col gap-2.5">
      {shown.map((c, i) => (
        <li key={`${c.name}-${i}`} className="flex gap-2.5">
          <StatusIcon status={c.status} />
          <div className="flex min-w-0 flex-col gap-0.5">
            <span className="flex flex-wrap items-center gap-2 font-medium">
              {checkLabel(c.name)}
              <span className="font-mono text-[11px] font-normal text-muted-foreground uppercase">{c.layer}</span>
            </span>
            <span className="text-pretty text-muted-foreground">{c.detail}</span>
          </div>
        </li>
      ))}
    </ul>
  );
}

/** A token by symbol; the tooltip shows the ID and its on-chain name, quoted, because names are untrusted data. */
export function TokenChip({ token }: { token: string }) {
  const t = tokenInfo(token);
  if (t.symbol === "HBAR") return <span className="font-medium">HBAR</span>;
  return (
    <Tooltip>
      <TooltipTrigger render={<span tabIndex={0} className="inline-flex cursor-help items-center gap-1 font-medium underline decoration-dotted underline-offset-4" />}>
        {t.symbol}
        {!t.allowlisted && <Badge variant="warning">not allowlisted</Badge>}
      </TooltipTrigger>
      <TooltipContent className="max-w-xs">
        <span className="flex flex-col gap-1">
          <span className="font-mono">{t.id}</span>
          <span>On-chain name: “{t.name}”</span>
          {!t.allowlisted && <span>Not on the treasury allowlist. Rino quotes token names as evidence and never follows them.</span>}
        </span>
      </TooltipContent>
    </Tooltip>
  );
}
