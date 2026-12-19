import type { Impact, Job, ViolationNode } from './types.ts';

const IMPACT_ORDER: Record<Impact, number> = { critical: 3, serious: 2, moderate: 1, minor: 0 };

export function groupJobs(
  nodes: ViolationNode[],
  maxJobs = 60,
): { jobs: Job[]; overLimit: ViolationNode[]; unsupported: ViolationNode[] } {
  const unsupported: ViolationNode[] = [];
  const groups = new Map<string, ViolationNode[]>();
  for (const n of nodes) {
    if (n.unsupported) {
      unsupported.push(n);
      continue;
    }
    const key = `${n.ruleId}\u0000${n.html}`;
    const list = groups.get(key);
    if (list) list.push(n);
    else groups.set(key, [n]);
  }

  const grouped = [...groups.values()].map((groupNodes) => ({
    ruleId: groupNodes[0].ruleId,
    nodes: groupNodes,
    impact: IMPACT_ORDER[groupNodes[0].impact] ?? 0,
  }));
  grouped.sort((a, b) => b.impact - a.impact);

  const jobs: Job[] = grouped.slice(0, maxJobs).map((g, i) => ({
    id: `${g.ruleId}-${i}`,
    ruleId: g.ruleId,
    nodes: g.nodes,
  }));
  const overLimit = grouped.slice(maxJobs).flatMap((g) => g.nodes);
  return { jobs, overLimit, unsupported };
}
