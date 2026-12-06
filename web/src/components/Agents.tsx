import type { AgentIdentity, TimelineEntry } from "../api";
import { Badge, Card, Ext } from "./ui";

/** Rino's committee with HCS-14 identities; each links to its on-chain registration message. */
export function Agents({ agents, timeline }: { agents: AgentIdentity[]; timeline: TimelineEntry[] }) {
  const registration = (uaid: string) => timeline.find((e) => e.body?.type === "rino.identity.v1" && e.body.uaid === uaid);
  return (
    <Card title="Committee · HCS-14 agent identities" action={<Ext href="https://hol.org/docs/standards/hcs-14/">HCS-14 ↗</Ext>}>
      <div className="grid gap-3 md:grid-cols-2 xl:grid-cols-4">
        {agents.map((a) => {
          const reg = registration(a.uaid);
          return (
            <div key={a.role} className="space-y-1 rounded-lg bg-zinc-950/60 p-3 text-sm">
              <div className="flex items-center justify-between gap-2">
                <span className="font-semibold">{a.canonical.name}</span>
                {reg ? (
                  <Ext href={reg.url}>registered #{reg.sequence}</Ext>
                ) : (
                  <Badge tone="amber">not registered</Badge>
                )}
              </div>
              <p className="text-xs text-zinc-400">{a.description}</p>
              <p className="break-all font-mono text-[11px] text-zinc-500" title={a.uaid}>
                uaid:aid:{a.aid.slice(0, 20)}…
              </p>
              <div className="flex flex-wrap gap-1">
                {a.skillNames.map((s) => (
                  <Badge key={s}>{s}</Badge>
                ))}
              </div>
            </div>
          );
        })}
      </div>
    </Card>
  );
}
