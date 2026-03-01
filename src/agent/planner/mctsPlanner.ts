/**
 * MCTS Planner — Monte Carlo Tree Search for exploring solution strategies.
 *
 * Uses MCTS to explore multiple decomposition strategies before committing:
 *   1. SELECT   — Walk the tree using UCB1 to pick the most promising node
 *   2. EXPAND   — Generate candidate child strategies
 *   3. SIMULATE — Estimate success probability with a lightweight heuristic
 *   4. BACKPROP — Update win/visit counts up the tree
 *
 * Features:
 *   - Explores alternative solution approaches before implementation
 *   - Uses heuristic scoring (complexity, risk, effort, parallelizability)
 *   - Configurable exploration budget (iterations, time)
 *   - Returns ranked strategies with confidence scores
 *   - Integrates with TaskDecomposer for plan generation
 *
 * Usage:
 *   const planner = new MCTSPlanner();
 *   const strategies = await planner.findBestStrategies(requirement, context, { maxIterations: 100 });
 */

import { createLogger } from '../../core/logging/logger.js';

const log = createLogger('mcts-planner');

// ---------------------------------------------------------------------------
// Types
// ---------------------------------------------------------------------------

export interface PlanningContext {
  existingFiles: string[];
  language: string;
  frameworkHints: string[];
  hasTests: boolean;
  hasLinter: boolean;
  projectComplexity: 'small' | 'medium' | 'large';
  recentPatterns?: string[];
}

export interface StrategyStep {
  id: string;
  action: 'research' | 'design' | 'implement' | 'test' | 'refactor' | 'validate';
  description: string;
  effort: number;     // 1-5
  risk: number;       // 1-5
  parallelGroup?: number;
  affectedFiles?: string[];
}

export interface Strategy {
  id: string;
  name: string;
  description: string;
  steps: StrategyStep[];
  totalEffort: number;
  totalRisk: number;
  parallelizability: number;  // 0-1
  confidence: number;         // 0-1
  visits: number;
  wins: number;
}

export interface MCTSConfig {
  /** Maximum iterations for MCTS search. Default: 50. */
  maxIterations?: number;
  /** Maximum search time in ms. Default: 5_000. */
  maxTimeMs?: number;
  /** Exploration constant (higher = more exploration). Default: 1.414. */
  explorationConstant?: number;
  /** Maximum strategies to return. Default: 3. */
  topK?: number;
  /** Minimum confidence threshold for returned strategies. Default: 0.3. */
  minConfidence?: number;
}

// ---------------------------------------------------------------------------
// MCTS Node
// ---------------------------------------------------------------------------

interface MCTSNode {
  strategy: Strategy;
  parent: MCTSNode | null;
  children: MCTSNode[];
  visits: number;
  totalReward: number;
  untriedActions: string[];
}

// ---------------------------------------------------------------------------
// Heuristic scoring
// ---------------------------------------------------------------------------

function estimateSuccessProbability(strategy: Strategy, context: PlanningContext): number {
  let score = 0.5;

  // Reward smaller effort
  const effortFactor = 1 - Math.min(1, strategy.totalEffort / 30);
  score += effortFactor * 0.15;

  // Reward lower risk
  const riskFactor = 1 - Math.min(1, strategy.totalRisk / 25);
  score += riskFactor * 0.15;

  // Reward parallelizability
  score += strategy.parallelizability * 0.1;

  // Bonus for having tests if project has tests
  if (context.hasTests && strategy.steps.some((s) => s.action === 'test')) {
    score += 0.1;
  }

  // Bonus for validation step
  if (strategy.steps.some((s) => s.action === 'validate')) {
    score += 0.05;
  }

  // Penalty for too many steps (complex plans fail more)
  if (strategy.steps.length > 10) {
    score -= 0.1;
  }

  // Penalty for high-risk steps
  const highRiskSteps = strategy.steps.filter((s) => s.risk >= 4).length;
  score -= highRiskSteps * 0.05;

  // Context-aware bonuses
  if (context.projectComplexity === 'small' && strategy.steps.length <= 5) {
    score += 0.05;
  }

  return Math.max(0, Math.min(1, score));
}

// ---------------------------------------------------------------------------
// Strategy generation
// ---------------------------------------------------------------------------

let _strategyCounter = 0;
let _stepCounter = 0;

function nextStrategyId(): string {
  return `strat_${++_strategyCounter}`;
}

function nextStepId(): string {
  return `step_${++_stepCounter}`;
}

/**
 * Generate initial candidate strategies for a requirement.
 */
function generateCandidateStrategies(
  requirement: string,
  context: PlanningContext,
): Strategy[] {
  const strategies: Strategy[] = [];
  const words = requirement.toLowerCase();

  // Strategy 1: Conservative (research-first, sequential)
  strategies.push(buildConservativeStrategy(words, context));

  // Strategy 2: Aggressive (parallel, minimal research)
  strategies.push(buildAggressiveStrategy(words, context));

  // Strategy 3: Test-driven (test first, then implement)
  if (context.hasTests) {
    strategies.push(buildTDDStrategy(words, context));
  }

  // Strategy 4: Refactor-first (improve structure, then add)
  if (words.includes('refactor') || words.includes('improve') || words.includes('optimize')) {
    strategies.push(buildRefactorStrategy(words, context));
  }

  // Strategy 5: Incremental (small iterative steps)
  strategies.push(buildIncrementalStrategy(words, context));

  return strategies;
}

function buildConservativeStrategy(_words: string, context: PlanningContext): Strategy {
  const steps: StrategyStep[] = [
    { id: nextStepId(), action: 'research', description: 'Analyze existing codebase and requirements', effort: 2, risk: 1 },
    { id: nextStepId(), action: 'design', description: 'Design solution architecture', effort: 3, risk: 2 },
    { id: nextStepId(), action: 'implement', description: 'Implement core changes', effort: 4, risk: 3 },
  ];

  if (context.hasTests) {
    steps.push({ id: nextStepId(), action: 'test', description: 'Write and run tests', effort: 3, risk: 1 });
  }
  steps.push({ id: nextStepId(), action: 'validate', description: 'Run validation suite', effort: 1, risk: 1 });

  return buildStrategy('Conservative', 'Research-first sequential approach', steps);
}

function buildAggressiveStrategy(_words: string, context: PlanningContext): Strategy {
  const steps: StrategyStep[] = [
    { id: nextStepId(), action: 'implement', description: 'Direct implementation', effort: 4, risk: 4, parallelGroup: 1 },
  ];

  if (context.hasTests) {
    steps.push({ id: nextStepId(), action: 'test', description: 'Parallel test writing', effort: 2, risk: 2, parallelGroup: 1 });
  }
  steps.push({ id: nextStepId(), action: 'validate', description: 'Quick validation', effort: 1, risk: 1 });

  return buildStrategy('Aggressive', 'Parallel implementation with minimal upfront planning', steps);
}

function buildTDDStrategy(_words: string, _context: PlanningContext): Strategy {
  const steps: StrategyStep[] = [
    { id: nextStepId(), action: 'research', description: 'Analyze requirements for test cases', effort: 2, risk: 1 },
    { id: nextStepId(), action: 'test', description: 'Write failing tests first', effort: 3, risk: 1 },
    { id: nextStepId(), action: 'implement', description: 'Implement to pass tests', effort: 4, risk: 2 },
    { id: nextStepId(), action: 'refactor', description: 'Refactor after green tests', effort: 2, risk: 1 },
    { id: nextStepId(), action: 'validate', description: 'Final validation', effort: 1, risk: 1 },
  ];

  return buildStrategy('TDD', 'Test-driven development: write tests first, then implement', steps);
}

function buildRefactorStrategy(_words: string, context: PlanningContext): Strategy {
  const steps: StrategyStep[] = [
    { id: nextStepId(), action: 'research', description: 'Analyze code for refactoring opportunities', effort: 2, risk: 1 },
    { id: nextStepId(), action: 'refactor', description: 'Restructure existing code', effort: 3, risk: 3 },
    { id: nextStepId(), action: 'implement', description: 'Add new functionality', effort: 3, risk: 2 },
  ];

  if (context.hasTests) {
    steps.push({ id: nextStepId(), action: 'test', description: 'Update and run tests', effort: 2, risk: 1 });
  }
  steps.push({ id: nextStepId(), action: 'validate', description: 'Comprehensive validation', effort: 2, risk: 1 });

  return buildStrategy('Refactor-First', 'Improve structure before adding features', steps);
}

function buildIncrementalStrategy(_words: string, context: PlanningContext): Strategy {
  const steps: StrategyStep[] = [
    { id: nextStepId(), action: 'design', description: 'Quick design sketch', effort: 1, risk: 1 },
    { id: nextStepId(), action: 'implement', description: 'Implement minimal viable change', effort: 2, risk: 2 },
    { id: nextStepId(), action: 'validate', description: 'Validate increment', effort: 1, risk: 1 },
    { id: nextStepId(), action: 'implement', description: 'Extend and polish', effort: 2, risk: 2 },
  ];

  if (context.hasTests) {
    steps.push({ id: nextStepId(), action: 'test', description: 'Add tests', effort: 2, risk: 1 });
  }
  steps.push({ id: nextStepId(), action: 'validate', description: 'Final validation', effort: 1, risk: 1 });

  return buildStrategy('Incremental', 'Small iterative steps with early validation', steps);
}

function buildStrategy(name: string, description: string, steps: StrategyStep[]): Strategy {
  const totalEffort = steps.reduce((sum, s) => sum + s.effort, 0);
  const totalRisk = steps.reduce((sum, s) => sum + s.risk, 0);

  // Calculate parallelizability
  const groups = new Set(steps.filter((s) => s.parallelGroup).map((s) => s.parallelGroup));
  const parallelSteps = steps.filter((s) => s.parallelGroup).length;
  const parallelizability = steps.length > 0 ? parallelSteps / steps.length : 0;

  return {
    id: nextStrategyId(),
    name,
    description,
    steps,
    totalEffort,
    totalRisk,
    parallelizability,
    confidence: 0,
    visits: 0,
    wins: 0,
  };
}

// ---------------------------------------------------------------------------
// UCB1 selection
// ---------------------------------------------------------------------------

function ucb1(node: MCTSNode, parentVisits: number, C: number): number {
  if (node.visits === 0) return Infinity;
  const exploitation = node.totalReward / node.visits;
  const exploration = C * Math.sqrt(Math.log(parentVisits) / node.visits);
  return exploitation + exploration;
}

// ---------------------------------------------------------------------------
// MCTS Planner
// ---------------------------------------------------------------------------

const DEFAULT_CONFIG: Required<MCTSConfig> = {
  maxIterations: 50,
  maxTimeMs: 5_000,
  explorationConstant: 1.414,
  topK: 3,
  minConfidence: 0.3,
};

export class MCTSPlanner {
  private readonly config: Required<MCTSConfig>;

  constructor(config?: MCTSConfig) {
    this.config = {
      maxIterations: config?.maxIterations ?? DEFAULT_CONFIG.maxIterations,
      maxTimeMs: config?.maxTimeMs ?? DEFAULT_CONFIG.maxTimeMs,
      explorationConstant: config?.explorationConstant ?? DEFAULT_CONFIG.explorationConstant,
      topK: config?.topK ?? DEFAULT_CONFIG.topK,
      minConfidence: config?.minConfidence ?? DEFAULT_CONFIG.minConfidence,
    };
  }

  /**
   * Find the best strategies for a requirement using MCTS exploration.
   */
  async findBestStrategies(
    requirement: string,
    context: PlanningContext,
    overrides?: Partial<MCTSConfig>,
  ): Promise<Strategy[]> {
    const maxIterations = overrides?.maxIterations ?? this.config.maxIterations;
    const maxTimeMs = overrides?.maxTimeMs ?? this.config.maxTimeMs;
    const C = overrides?.explorationConstant ?? this.config.explorationConstant;
    const topK = overrides?.topK ?? this.config.topK;
    const minConfidence = overrides?.minConfidence ?? this.config.minConfidence;

    const startTime = Date.now();

    // Generate initial candidate strategies
    const candidates = generateCandidateStrategies(requirement, context);

    // Build root node
    const rootStrategy = buildStrategy('Root', 'Search root', []);
    const root: MCTSNode = {
      strategy: rootStrategy,
      parent: null,
      children: [],
      visits: 0,
      totalReward: 0,
      untriedActions: candidates.map((c) => c.id),
    };

    // Create child nodes for each candidate
    for (const candidate of candidates) {
      const child: MCTSNode = {
        strategy: candidate,
        parent: root,
        children: [],
        visits: 0,
        totalReward: 0,
        untriedActions: [],
      };
      root.children.push(child);
    }

    // MCTS loop
    for (let i = 0; i < maxIterations; i++) {
      if (Date.now() - startTime > maxTimeMs) break;

      // SELECT: pick the most promising node
      const selected = this.select(root, C);

      // SIMULATE: estimate success probability
      const reward = estimateSuccessProbability(selected.strategy, context);

      // Add some randomness to simulate stochastic outcomes
      const noisyReward = reward + (Math.random() - 0.5) * 0.2;
      const clampedReward = Math.max(0, Math.min(1, noisyReward));

      // BACKPROPAGATE
      this.backpropagate(selected, clampedReward);
    }

    // Collect and rank results
    const results = root.children
      .map((child) => {
        const confidence = child.visits > 0 ? child.totalReward / child.visits : 0;
        return {
          ...child.strategy,
          confidence,
          visits: child.visits,
          wins: Math.round(child.totalReward),
        };
      })
      .filter((s) => s.confidence >= minConfidence)
      .sort((a, b) => b.confidence - a.confidence)
      .slice(0, topK);

    log.info('MCTS planning complete', {
      requirement: requirement.slice(0, 80),
      totalIterations: root.visits,
      strategiesExplored: root.children.length,
      topStrategy: results[0]?.name,
      topConfidence: results[0]?.confidence,
      elapsedMs: Date.now() - startTime,
    });

    return results;
  }

  /**
   * Rank an existing set of strategies using MCTS.
   */
  async rankStrategies(
    strategies: Strategy[],
    context: PlanningContext,
    iterations?: number,
  ): Promise<Strategy[]> {
    const maxIter = iterations ?? this.config.maxIterations;

    // Run simulation for each strategy
    for (const strategy of strategies) {
      let totalReward = 0;
      const runs = Math.ceil(maxIter / strategies.length);

      for (let i = 0; i < runs; i++) {
        const reward = estimateSuccessProbability(strategy, context);
        const noisy = Math.max(0, Math.min(1, reward + (Math.random() - 0.5) * 0.15));
        totalReward += noisy;
      }

      strategy.visits = runs;
      strategy.wins = Math.round(totalReward);
      strategy.confidence = totalReward / runs;
    }

    return strategies.sort((a, b) => b.confidence - a.confidence);
  }

  // -------------------------------------------------------------------------
  // MCTS core methods
  // -------------------------------------------------------------------------

  private select(node: MCTSNode, C: number): MCTSNode {
    let current = node;

    while (current.children.length > 0) {
      // Pick child with highest UCB1 score
      let bestChild = current.children[0]!;
      let bestScore = -Infinity;

      for (const child of current.children) {
        const score = ucb1(child, current.visits || 1, C);
        if (score > bestScore) {
          bestScore = score;
          bestChild = child;
        }
      }

      current = bestChild;
    }

    return current;
  }

  private backpropagate(node: MCTSNode, reward: number): void {
    let current: MCTSNode | null = node;
    while (current) {
      current.visits++;
      current.totalReward += reward;
      current = current.parent;
    }
  }
}
