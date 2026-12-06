import { CheckIcon, XIcon } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { cn } from "@/lib/utils";
import { Spinner } from "./ui/spinner";

export type Stage = { label: string; detail: string; seconds: number };
export type Phase = "idle" | "running" | "done" | "error";

/**
 * The API answers once at the end, so stages advance on typical timings and the last one waits for the response.
 * On error the stage that was showing is marked failed.
 */
export function StageProgress({ stages, phase }: { stages: Stage[]; phase: Phase }) {
  const [elapsed, setElapsed] = useState(0);
  const startedAt = useRef(0);

  useEffect(() => {
    if (phase !== "running") return;
    startedAt.current = Date.now();
    setElapsed(0);
    const timer = setInterval(() => setElapsed((Date.now() - startedAt.current) / 1000), 250);
    return () => clearInterval(timer);
  }, [phase]);

  if (phase === "idle") return null;

  let current = 0;
  for (let until = 0; current < stages.length - 1; current++) {
    until += stages[current].seconds;
    if (elapsed < until) break;
  }
  const state = (i: number) => (phase === "done" ? "done" : i < current ? "done" : i > current ? "pending" : phase === "error" ? "failed" : "active");

  return (
    <div className="flex flex-col gap-3" aria-live="polite">
      <ol className="grid gap-3 sm:grid-cols-3 lg:grid-cols-6">
        {stages.map((s, i) => {
          const st = state(i);
          return (
            <li key={s.label} className="flex items-start gap-2.5 sm:flex-col sm:gap-2">
              <span
                className={cn(
                  "flex size-7 shrink-0 items-center justify-center rounded-full border font-mono text-xs transition-colors",
                  st === "done" && "border-success/40 bg-success/15 text-success",
                  st === "active" && "border-primary bg-primary/20 text-brand",
                  st === "failed" && "border-destructive/40 bg-destructive/15 text-destructive",
                  st === "pending" && "text-muted-foreground",
                )}
                aria-hidden="true"
              >
                {st === "done" ? <CheckIcon className="size-3.5" /> : st === "active" ? <Spinner className="size-3.5" /> : st === "failed" ? <XIcon className="size-3.5" /> : i + 1}
              </span>
              <span className="flex flex-col gap-0.5">
                <span className={cn("text-sm font-medium", st === "pending" && "text-muted-foreground")}>
                  {s.label}
                  <span className="sr-only"> ({st})</span>
                </span>
                <span className="text-xs text-pretty text-muted-foreground">{s.detail}</span>
              </span>
            </li>
          );
        })}
      </ol>
      {phase === "running" && <p className="font-mono text-xs text-muted-foreground tabular-nums">{Math.floor(elapsed)}s elapsed · live on Hedera testnet</p>}
    </div>
  );
}

export const CYCLE_STAGES: Stage[] = [
  { label: "Observe", detail: "Balances, pool and oracles", seconds: 2.5 },
  { label: "Strategist", detail: "LLM weighs sized options", seconds: 6 },
  { label: "Risk agent", detail: "Replays the exact transaction and its exit", seconds: 5 },
  { label: "Critic", detail: "Can only shrink or deny", seconds: 4 },
  { label: "Act", detail: "Execute, or ask for a co-signature", seconds: 4 },
  { label: "Log to HCS", detail: "Hash-pinned decision on chain", seconds: 3 },
];

export const SIDE_BY_SIDE_STAGES: Stage[] = [
  { label: "Rino observes", detail: "Live treasury and token state", seconds: 3 },
  { label: "Rino simulates", detail: "Token checks and exit rehearsal", seconds: 5 },
  { label: "Rino decides", detail: "Verdict logged to HCS", seconds: 4 },
  { label: "Naive agent buys", detail: "No simulation, no allowlist", seconds: 5 },
  { label: "Naive agent sells", detail: "Tries to get back out", seconds: 5 },
  { label: "Log the outcome", detail: "Both results on HCS", seconds: 3 },
];
