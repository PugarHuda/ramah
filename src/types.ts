export type Impact = 'minor' | 'moderate' | 'serious' | 'critical';
export interface ViolationNode {
  ruleId: string; impact: Impact; description: string; helpUrl: string;
  target: string;            // single CSS selector; '' when unsupported
  html: string; failureSummary: string;
  data?: { fgColor?: string; bgColor?: string; expectedContrastRatio?: string; fontSize?: string; fontWeight?: string };
  unsupported?: string;      // e.g. 'inside iframe or shadow DOM'
  page?: string;             // repo mode: path relative to repo root
  incomplete?: string;       // axe could not decide (bgImage, bgGradient, bgOverlap)
}
export interface Job { id: string; ruleId: string; nodes: ViolationNode[] } // nodes share ruleId+html
export interface FixProposal { replacement_html: string; explanation: string; confidence: 'high' | 'low'; needs_human_reason: string | null }
export interface RepoEdit { file: string; search: string; replace: string; explanation: string; confidence: 'high' | 'low'; needs_human_reason: string | null }
export type AppliedFix = { kind: 'html'; html: string } | { kind: 'style'; color: string; opacity?: boolean; background?: string } | { kind: 'title'; text: string };
export interface Attempt { n: number; model: string; ms: number; fix?: AppliedFix; edit?: RepoEdit; explanation?: string; rejected?: string }
export type JobStatus = 'fixed' | 'review' | 'needs_human';
export interface JobResult { job: Job; status: JobStatus; attempts: Attempt[]; accepted?: Attempt; reviewLabel?: string; reason?: string }
export interface Metrics { before: number; fixed: number; toReview: number; remaining: number; rejectedAttempts: number; newViolations: number; byImpact: Record<Impact, { before: number; after: number }>; ms: number }
export type RunEvent = { t: number } & (
  | { type: 'scan'; target: string; nodes: ViolationNode[] }
  | { type: 'working'; jobId: string }
  | { type: 'attempt'; jobId: string; attempt: Attempt }
  | { type: 'done'; result: JobResult }
  | { type: 'final'; metrics: Metrics });
export interface Usage { calls: number; cachedCalls: number; tokensIn: number; tokensOut: number; byModel: Record<string, { calls: number; tokensIn: number; tokensOut: number }> }
export interface RunJson { version: 1; mode: 'url' | 'repo'; target: string; startedAt: string; events: RunEvent[]; jobs: JobResult[]; metrics: Metrics; beforeHtml: string; afterHtml: string; diff?: string; prUrl?: string; closedPrs?: number[]; merged?: boolean; mergeError?: string; usage?: Usage; keyboard?: { before: KeyboardSummary; after: KeyboardSummary }; mobile?: { before: number; after: number; byRuleBefore?: Record<string, number>; byRuleAfter?: Record<string, number>; mobileOnly?: number }; repo?: { dir: string; branch: string; remote: string | null }; incomplete?: { found: number; resolved: number }; failedRules?: number; finalNodes?: ViolationNode[] }
export interface KeyboardSummary { stops: number; unnamed: number; unnamedExamples: string[]; order?: string[]; orderChanged?: boolean }
export const REVIEW_RULES = ['image-alt', 'input-image-alt', 'role-img-alt', 'svg-img-alt', 'area-alt', 'color-contrast'];
export const DEFAULT_MODEL = 'accounts/fireworks/routers/auto';
export type Verdict = 'accept' | 'reject';
/** A reviewer's per-fix decisions, exported from the dashboard. Also the labels for precision. */
export interface Decisions { version: 1; target: string; startedAt: string; reviewer?: string; decisions: Record<string, { verdict: Verdict; ruleId: string; model: string }> }
