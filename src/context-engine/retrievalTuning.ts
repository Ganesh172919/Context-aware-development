/**
 * Deterministic retrieval profile tuning.
 *
 * This module runs a bounded grid-search over retrieval profiles and ranks them
 * with a fixed lexicographic objective:
 * 1) maximize recall@k
 * 2) maximize MRR@k
 * 3) maximize precision@k
 *
 * Tie-breaker: profile name (ascending, case-insensitive).
 */
import YAML from 'yaml';
import {
  evaluateRetrievalSuite,
  type EvaluateRetrievalSuiteOptions,
  type RetrievalEvalCaseMetrics,
  type RetrievalEvalMethodReport,
  type RetrievalEvalMode,
  type RetrievalEvalReport
} from './evaluation.js';
import { buildContextPackage } from './retrieval.js';
import type { RetrievalEvalSuite } from './evalSchema.js';
import {
  RetrievalProfileSchema,
  profileWeightsToRetrievalWeights,
  type RetrievalProfile
} from './retrievalProfileSchema.js';
import type { ParsedContextUnit } from './io.js';
import type { RetrievalFeedbackEvent } from '../runtime/feedbackStore.js';

type MacroSet = {
  package?: RetrievalEvalCaseMetrics;
  semsearch?: RetrievalEvalCaseMetrics;
};

export type TuneRetrievalProfileOptions = {
  suite: RetrievalEvalSuite;
  units: ParsedContextUnit[];
  goals: EvaluateRetrievalSuiteOptions['goals'];
  mode?: RetrievalEvalMode;
  topK?: number;
  candidates?: RetrievalProfile[];
  feedbackEvents?: RetrievalFeedbackEvent[];
};

export type RetrievalTuneCandidateResult = {
  name: string;
  description?: string;
  profile: RetrievalProfile;
  score: RetrievalEvalCaseMetrics;
  macros: MacroSet;
  feedback_alignment?: number;
  rationale_deltas?: RetrievalEvalCaseMetrics & {
    feedback_alignment_delta?: number;
  };
};

export type RetrievalTuneResult = {
  generated_at: string;
  mode: RetrievalEvalMode;
  top_k: number;
  candidate_count: number;
  best: RetrievalTuneCandidateResult;
  candidates: RetrievalTuneCandidateResult[];
  recommended_profile: RetrievalProfile;
  recommended_profile_yaml: string;
};

function averageMetrics(reports: RetrievalEvalMethodReport[]): RetrievalEvalCaseMetrics {
  if (reports.length === 0) return { precision_at_k: 0, recall_at_k: 0, mrr_at_k: 0 };
  const sum = reports.reduce(
    (acc, item) => {
      acc.precision_at_k += item.macro.precision_at_k;
      acc.recall_at_k += item.macro.recall_at_k;
      acc.mrr_at_k += item.macro.mrr_at_k;
      return acc;
    },
    { precision_at_k: 0, recall_at_k: 0, mrr_at_k: 0 }
  );
  return {
    precision_at_k: sum.precision_at_k / reports.length,
    recall_at_k: sum.recall_at_k / reports.length,
    mrr_at_k: sum.mrr_at_k / reports.length
  };
}

function reportScore(
  mode: RetrievalEvalMode,
  report: RetrievalEvalReport
): RetrievalEvalCaseMetrics {
  if (mode === 'package') {
    return report.package?.macro ?? { precision_at_k: 0, recall_at_k: 0, mrr_at_k: 0 };
  }
  if (mode === 'semsearch') {
    return report.semsearch?.macro ?? { precision_at_k: 0, recall_at_k: 0, mrr_at_k: 0 };
  }
  return averageMetrics(
    [report.package, report.semsearch].filter((x): x is RetrievalEvalMethodReport => !!x)
  );
}

function compareScores(a: RetrievalEvalCaseMetrics, b: RetrievalEvalCaseMetrics): number {
  if (a.recall_at_k !== b.recall_at_k) return b.recall_at_k - a.recall_at_k;
  if (a.mrr_at_k !== b.mrr_at_k) return b.mrr_at_k - a.mrr_at_k;
  if (a.precision_at_k !== b.precision_at_k) return b.precision_at_k - a.precision_at_k;
  return 0;
}

function compareCandidateResults(
  a: RetrievalTuneCandidateResult,
  b: RetrievalTuneCandidateResult
): number {
  const scoreCmp = compareScores(a.score, b.score);
  if (scoreCmp !== 0) return scoreCmp;
  const aFeedback = a.feedback_alignment ?? 0;
  const bFeedback = b.feedback_alignment ?? 0;
  if (aFeedback !== bFeedback) return bFeedback - aFeedback;
  return a.name.localeCompare(b.name, undefined, { sensitivity: 'base' });
}

function defaultCandidates(mode: RetrievalEvalMode, topK: number): RetrievalProfile[] {
  const base: RetrievalProfile[] = [
    {
      name: 'default',
      description: 'Current defaults (control)',
      package: { layer: 3, budget_chars: 4000, max_units: 20, include_deprecated: false },
      semsearch: { limit: topK, dims: 512, include_deprecated: false }
    },
    {
      name: 'package-layer-4',
      description: 'Deeper package layer',
      package: { layer: 4, budget_chars: 4000, max_units: 20, include_deprecated: false },
      semsearch: { limit: topK, dims: 512, include_deprecated: false }
    },
    {
      name: 'package-budget-6000',
      description: 'Larger package budget',
      package: { layer: 3, budget_chars: 6000, max_units: 24, include_deprecated: false },
      semsearch: { limit: topK, dims: 512, include_deprecated: false }
    },
    {
      name: 'semsearch-dims-1024',
      description: 'Higher-dimensional semsearch',
      package: { layer: 3, budget_chars: 4000, max_units: 20, include_deprecated: false },
      semsearch: { limit: topK, dims: 1024, include_deprecated: false }
    },
    {
      name: 'semsearch-dims-256',
      description: 'Lower-dimensional semsearch',
      package: { layer: 3, budget_chars: 4000, max_units: 20, include_deprecated: false },
      semsearch: { limit: topK, dims: 256, include_deprecated: false }
    }
  ];

  if (mode === 'package') {
    return base.map((p) => ({ name: p.name, description: p.description, package: p.package }));
  }
  if (mode === 'semsearch') {
    return base.map((p) => ({ name: p.name, description: p.description, semsearch: p.semsearch }));
  }
  return base;
}

function dedupeCandidates(candidates: RetrievalProfile[]): RetrievalProfile[] {
  const seen = new Set<string>();
  const unique: RetrievalProfile[] = [];
  for (const profile of candidates) {
    const normalized = RetrievalProfileSchema.parse(profile);
    const key = normalized.name.trim().toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    unique.push(normalized);
  }
  return unique;
}

function toEvalReport(
  profile: RetrievalProfile,
  options: TuneRetrievalProfileOptions,
  mode: RetrievalEvalMode,
  topK: number
): RetrievalEvalReport {
  const profileWeights = profileWeightsToRetrievalWeights(profile);
  return evaluateRetrievalSuite({
    suite: options.suite,
    units: options.units,
    goals: options.goals,
    mode,
    topK,
    ...(profile.package
      ? {
          packageOptions: {
            ...(profile.package.layer !== undefined ? { layer: profile.package.layer } : {}),
            ...(profile.package.budget_chars !== undefined
              ? { budgetChars: profile.package.budget_chars }
              : {}),
            ...(profile.package.max_units !== undefined
              ? { maxUnits: profile.package.max_units }
              : {}),
            ...(profile.package.include_deprecated !== undefined
              ? { includeDeprecated: profile.package.include_deprecated }
              : {}),
            ...(profile.package.strategy !== undefined
              ? { strategy: profile.package.strategy }
              : {}),
            ...(profile.package.hybrid_v2 !== undefined
              ? {
                  hybridV2: {
                    ...(profile.package.hybrid_v2.lexical_rarity_boost !== undefined
                      ? {
                          lexical_rarity_boost: profile.package.hybrid_v2.lexical_rarity_boost
                        }
                      : {}),
                    ...(profile.package.hybrid_v2.related_proximity_boost !== undefined
                      ? {
                          related_proximity_boost: profile.package.hybrid_v2.related_proximity_boost
                        }
                      : {})
                  }
                }
              : {}),
            ...(profileWeights ? { weights: profileWeights } : {})
          }
        }
      : {}),
    ...(profile.semsearch
      ? {
          semsearchOptions: {
            ...(profile.semsearch.limit !== undefined ? { limit: profile.semsearch.limit } : {}),
            ...(profile.semsearch.dims !== undefined ? { dims: profile.semsearch.dims } : {}),
            ...(profile.semsearch.include_deprecated !== undefined
              ? { includeDeprecated: profile.semsearch.include_deprecated }
              : {})
          }
        }
      : {})
  });
}

function toActiveGoals(goals: EvaluateRetrievalSuiteOptions['goals']): Array<{
  id: string;
  statement: string;
  related_context: string[];
}> {
  return goals
    .filter((goal) => (typeof goal.status === 'string' ? goal.status === 'active' : true))
    .map((goal) => ({
      id: goal.id,
      statement: goal.statement,
      related_context: goal.related_context
    }));
}

function computeFeedbackAlignment(options: {
  profile: RetrievalProfile;
  topK: number;
  feedbackEvents: RetrievalFeedbackEvent[];
  units: ParsedContextUnit[];
  goals: EvaluateRetrievalSuiteOptions['goals'];
  mode: RetrievalEvalMode;
}): number | undefined {
  if (options.feedbackEvents.length === 0) return undefined;
  if (options.mode === 'semsearch') return undefined;

  const profileWeights = profileWeightsToRetrievalWeights(options.profile);
  const activeGoals = toActiveGoals(options.goals);
  let considered = 0;
  let sum = 0;

  for (const event of options.feedbackEvents) {
    const expected = event.accepted_ids.length + event.rejected_ids.length;
    if (expected === 0) continue;
    const pkg = buildContextPackage({
      units: options.units,
      task: event.task,
      goals: activeGoals,
      ...(options.profile.package?.layer !== undefined
        ? { layer: options.profile.package.layer }
        : {}),
      ...(options.profile.package?.budget_chars !== undefined
        ? { budgetChars: options.profile.package.budget_chars }
        : {}),
      ...(options.profile.package?.max_units !== undefined
        ? { maxUnits: options.profile.package.max_units }
        : {}),
      ...(options.profile.package?.include_deprecated !== undefined
        ? { includeDeprecated: options.profile.package.include_deprecated }
        : {}),
      ...(options.profile.package?.strategy !== undefined
        ? { strategy: options.profile.package.strategy }
        : {}),
      ...(options.profile.package?.hybrid_v2 !== undefined
        ? {
            hybridV2: {
              ...(options.profile.package.hybrid_v2.lexical_rarity_boost !== undefined
                ? {
                    lexical_rarity_boost: options.profile.package.hybrid_v2.lexical_rarity_boost
                  }
                : {}),
              ...(options.profile.package.hybrid_v2.related_proximity_boost !== undefined
                ? {
                    related_proximity_boost:
                      options.profile.package.hybrid_v2.related_proximity_boost
                  }
                : {})
            }
          }
        : {}),
      ...(profileWeights ? { weights: profileWeights } : {})
    });

    const k = event.top_k ?? options.topK;
    const retrieved = new Set(pkg.units.slice(0, k).map((entry) => entry.unit.id));
    const acceptedHits = event.accepted_ids.filter((id) => retrieved.has(id)).length;
    const rejectedHits = event.rejected_ids.filter((id) => retrieved.has(id)).length;
    sum += (acceptedHits - rejectedHits) / expected;
    considered += 1;
  }

  if (considered === 0) return undefined;
  return sum / considered;
}

export function tuneRetrievalProfile(options: TuneRetrievalProfileOptions): RetrievalTuneResult {
  const mode = options.mode ?? 'both';
  const topK = options.topK ?? 10;
  if (!Number.isFinite(topK) || topK <= 0) {
    throw new Error(`Invalid topK ${String(topK)}; expected a positive integer`);
  }

  const seedCandidates =
    options.candidates && options.candidates.length > 0
      ? options.candidates
      : defaultCandidates(mode, topK);
  const candidates = dedupeCandidates(seedCandidates);
  if (candidates.length === 0) {
    throw new Error('No tuning candidates available');
  }

  const evaluated: RetrievalTuneCandidateResult[] = candidates.map((profile) => {
    const report = toEvalReport(profile, options, mode, topK);
    const feedbackAlignment = computeFeedbackAlignment({
      profile,
      topK,
      feedbackEvents: options.feedbackEvents ?? [],
      units: options.units,
      goals: options.goals,
      mode
    });
    return {
      name: profile.name,
      ...(profile.description ? { description: profile.description } : {}),
      profile,
      score: reportScore(mode, report),
      macros: {
        ...(report.package ? { package: report.package.macro } : {}),
        ...(report.semsearch ? { semsearch: report.semsearch.macro } : {})
      },
      ...(feedbackAlignment !== undefined ? { feedback_alignment: feedbackAlignment } : {})
    };
  });

  const baseline =
    evaluated.find((candidate) => candidate.name.trim().toLowerCase() === 'default') ??
    evaluated[0];
  const withDeltas = evaluated.map((candidate) => ({
    ...candidate,
    rationale_deltas: {
      precision_at_k: candidate.score.precision_at_k - (baseline?.score.precision_at_k ?? 0),
      recall_at_k: candidate.score.recall_at_k - (baseline?.score.recall_at_k ?? 0),
      mrr_at_k: candidate.score.mrr_at_k - (baseline?.score.mrr_at_k ?? 0),
      ...(candidate.feedback_alignment !== undefined || baseline?.feedback_alignment !== undefined
        ? {
            feedback_alignment_delta:
              (candidate.feedback_alignment ?? 0) - (baseline?.feedback_alignment ?? 0)
          }
        : {})
    }
  }));

  const ranked = withDeltas.slice().sort(compareCandidateResults);
  const best = ranked[0];
  if (!best) throw new Error('Unable to select best tuning profile');

  const recommended: RetrievalProfile = {
    name: best.profile.name,
    ...(best.profile.description ? { description: best.profile.description } : {}),
    ...(best.profile.package ? { package: best.profile.package } : {}),
    ...(best.profile.semsearch ? { semsearch: best.profile.semsearch } : {})
  };

  return {
    generated_at: new Date().toISOString(),
    mode,
    top_k: topK,
    candidate_count: ranked.length,
    best,
    candidates: ranked,
    recommended_profile: recommended,
    recommended_profile_yaml: YAML.stringify(
      {
        version: 1,
        profiles: [recommended]
      },
      { lineWidth: 1000 }
    ).trimEnd()
  };
}
