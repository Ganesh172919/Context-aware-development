/**
 * Task Decomposition and Reasoning Evaluation Suite
 *
 * Comprehensive evaluation framework for agent reasoning quality.
 *
 * Features:
 * - Hierarchical task decomposition analysis
 * - Reasoning quality metrics
 * - Goal alignment verification
 * - Plan completeness checking
 * - Execution trace analysis
 * - Failure mode detection
 *
 * Evaluation dimensions:
 * - Decomposition quality (atomic, complete, ordered)
 * - Reasoning depth and soundness
 * - Goal-task alignment
 * - Resource estimation accuracy
 * - Dependency identification
 * - Risk awareness
 */

export interface Task {
  id: string;
  description: string;
  priority: 'high' | 'medium' | 'low';
  estimatedEffort?: number; // in abstract units
  dependencies: string[]; // task IDs
  requiredCapabilities?: string[];
  risks?: string[];
  successCriteria?: string[];
}

export interface TaskDecomposition {
  rootTask: Task;
  subtasks: Task[];
  decompositionStrategy: 'sequential' | 'parallel' | 'hybrid';
  totalDepth: number;
  rationale: string;
}

export interface ReasoningTrace {
  step: number;
  thought: string;
  action?: string;
  observation?: string;
  timestamp: number;
}

export interface EvaluationResult {
  score: number; // 0-100
  dimensions: {
    decompositionQuality: number;
    reasoningDepth: number;
    goalAlignment: number;
    completeness: number;
    feasibility: number;
  };
  strengths: string[];
  weaknesses: string[];
  recommendations: string[];
}

export interface TaskEvaluationMetrics {
  atomicity: number; // 0-100: are subtasks atomic enough?
  coverage: number; // 0-100: does decomposition cover all aspects?
  orderCorrectness: number; // 0-100: are dependencies correct?
  balancing: number; // 0-100: are subtasks balanced in effort?
  criticalPathLength: number; // number of sequential tasks
  parallelizability: number; // 0-100: potential for parallel execution
}

export class TaskDecompositionEvaluator {
  /**
   * Evaluate task decomposition quality
   */
  evaluateDecomposition(decomposition: TaskDecomposition): EvaluationResult {
    const metrics = this.calculateMetrics(decomposition);
    const dimensions = this.scoreDimensions(decomposition, metrics);
    const analysis = this.analyzeDecomposition(decomposition, metrics);

    const score = this.calculateOverallScore(dimensions);

    return {
      score,
      dimensions,
      strengths: analysis.strengths,
      weaknesses: analysis.weaknesses,
      recommendations: analysis.recommendations
    };
  }

  /**
   * Calculate detailed metrics
   */
  private calculateMetrics(decomposition: TaskDecomposition): TaskEvaluationMetrics {
    return {
      atomicity: this.scoreAtomicity(decomposition),
      coverage: this.scoreCoverage(decomposition),
      orderCorrectness: this.scoreOrderCorrectness(decomposition),
      balancing: this.scoreBalancing(decomposition),
      criticalPathLength: this.calculateCriticalPath(decomposition),
      parallelizability: this.scoreParallelizability(decomposition)
    };
  }

  /**
   * Score atomicity - are subtasks small enough?
   */
  private scoreAtomicity(decomposition: TaskDecomposition): number {
    const subtasks = decomposition.subtasks;
    if (subtasks.length === 0) return 0;

    // Good atomicity: 5-15 subtasks for most root tasks
    const idealRange = { min: 5, max: 15 };

    let score = 100;

    // Too few subtasks = not atomic enough
    if (subtasks.length < idealRange.min) {
      score -= (idealRange.min - subtasks.length) * 15;
    }

    // Too many subtasks = over-decomposed
    if (subtasks.length > idealRange.max) {
      score -= (subtasks.length - idealRange.max) * 5;
    }

    // Check description lengths (too long = not atomic)
    const avgDescLength =
      subtasks.reduce((sum, t) => sum + t.description.length, 0) / subtasks.length;

    if (avgDescLength > 100) {
      score -= 20; // Descriptions too long
    } else if (avgDescLength < 20) {
      score -= 10; // Descriptions too vague
    }

    return Math.max(0, Math.min(100, score));
  }

  /**
   * Score coverage - does decomposition cover all aspects?
   */
  private scoreCoverage(decomposition: TaskDecomposition): number {
    let score = 100;

    const subtasks = decomposition.subtasks;
    if (subtasks.length === 0) return 0;

    // Check for common missing aspects
    const hasDataPrep = subtasks.some((t) =>
      t.description.toLowerCase().includes('data')
    );
    const hasValidation = subtasks.some(
      (t) =>
        t.description.toLowerCase().includes('test') ||
        t.description.toLowerCase().includes('valid')
    );
    const hasErrorHandling = subtasks.some(
      (t) =>
        t.description.toLowerCase().includes('error') ||
        t.description.toLowerCase().includes('handle')
    );

    // Penalize missing common aspects (context-dependent)
    const rootDesc = decomposition.rootTask.description.toLowerCase();
    if (rootDesc.includes('implement') || rootDesc.includes('build')) {
      if (!hasValidation) score -= 20;
      if (!hasErrorHandling) score -= 15;
    }

    // Check for success criteria
    const withCriteria = subtasks.filter((t) => t.successCriteria && t.successCriteria.length > 0);
    const criteriaRatio = withCriteria.length / subtasks.length;
    score += criteriaRatio * 10 - 10; // Bonus for having criteria

    return Math.max(0, Math.min(100, score));
  }

  /**
   * Score order correctness - are dependencies correct?
   */
  private scoreOrderCorrectness(decomposition: TaskDecomposition): number {
    const subtasks = decomposition.subtasks;
    const taskMap = new Map(subtasks.map((t) => [t.id, t]));

    let score = 100;
    let violations = 0;

    // Check for circular dependencies
    for (const task of subtasks) {
      if (this.hasCircularDependency(task, taskMap, new Set())) {
        violations++;
        score -= 30;
      }
    }

    // Check for invalid dependency references
    for (const task of subtasks) {
      for (const depId of task.dependencies) {
        if (!taskMap.has(depId)) {
          violations++;
          score -= 20;
        }
      }
    }

    // Check for missing obvious dependencies
    // (heuristic: if task B mentions task A's output, should depend on A)
    for (let i = 0; i < subtasks.length; i++) {
      for (let j = i + 1; j < subtasks.length; j++) {
        const taskA = subtasks[i]!;
        const taskB = subtasks[j]!;

        // Simple heuristic: if B mentions A's key terms
        const aTerms = this.extractKeyTerms(taskA.description);
        const bDesc = taskB.description.toLowerCase();

        const hasImplicitDep = aTerms.some((term) => bDesc.includes(term));
        const hasExplicitDep = taskB.dependencies.includes(taskA.id);

        if (hasImplicitDep && !hasExplicitDep) {
          score -= 10; // Potential missing dependency
        }
      }
    }

    return Math.max(0, Math.min(100, score));
  }

  /**
   * Score balancing - are subtasks balanced in effort?
   */
  private scoreBalancing(decomposition: TaskDecomposition): number {
    const subtasks = decomposition.subtasks;
    if (subtasks.length === 0) return 0;

    // Use estimated effort if available, otherwise use description length as proxy
    const efforts = subtasks.map(
      (t) => t.estimatedEffort ?? t.description.length
    );

    const mean = efforts.reduce((sum, e) => sum + e, 0) / efforts.length;
    const variance =
      efforts.reduce((sum, e) => sum + Math.pow(e - mean, 2), 0) / efforts.length;
    const stdDev = Math.sqrt(variance);
    const coefficientOfVariation = stdDev / mean;

    // Lower coefficient of variation = better balance
    // Typical good range: < 0.5
    let score = 100;
    if (coefficientOfVariation > 0.5) {
      score -= (coefficientOfVariation - 0.5) * 100;
    }

    return Math.max(0, Math.min(100, score));
  }

  /**
   * Calculate critical path length
   */
  private calculateCriticalPath(decomposition: TaskDecomposition): number {
    const subtasks = decomposition.subtasks;
    if (subtasks.length === 0) return 0;

    const taskMap = new Map(subtasks.map((t) => [t.id, t]));
    const pathLengths = new Map<string, number>();

    // Topological sort and path calculation
    const calculateDepth = (taskId: string, visited = new Set<string>()): number => {
      if (pathLengths.has(taskId)) {
        return pathLengths.get(taskId)!;
      }

      if (visited.has(taskId)) {
        return 0; // Circular dependency
      }

      const task = taskMap.get(taskId);
      if (!task) return 0;

      visited.add(taskId);

      let maxDepth = 0;
      for (const depId of task.dependencies) {
        const depDepth = calculateDepth(depId, visited);
        maxDepth = Math.max(maxDepth, depDepth);
      }

      const depth = maxDepth + 1;
      pathLengths.set(taskId, depth);
      visited.delete(taskId);

      return depth;
    };

    let maxPath = 0;
    for (const task of subtasks) {
      const depth = calculateDepth(task.id);
      maxPath = Math.max(maxPath, depth);
    }

    return maxPath;
  }

  /**
   * Score parallelizability
   */
  private scoreParallelizability(decomposition: TaskDecomposition): number {
    const subtasks = decomposition.subtasks;
    if (subtasks.length === 0) return 0;

    // Count tasks with no dependencies (can start immediately)
    const independentTasks = subtasks.filter((t) => t.dependencies.length === 0).length;

    // Calculate average fan-out (number of tasks that can run in parallel at each level)
    const criticalPath = this.calculateCriticalPath(decomposition);
    const parallelismFactor = subtasks.length / Math.max(1, criticalPath);

    // Ideal: 2-4x parallelism
    let score = 50;
    if (parallelismFactor >= 2 && parallelismFactor <= 4) {
      score = 100;
    } else if (parallelismFactor < 2) {
      score = parallelismFactor * 50;
    } else {
      // Too much parallelism might indicate missing dependencies
      score = 100 - (parallelismFactor - 4) * 10;
    }

    return Math.max(0, Math.min(100, score));
  }

  /**
   * Score evaluation dimensions
   */
  private scoreDimensions(
    decomposition: TaskDecomposition,
    metrics: TaskEvaluationMetrics
  ): EvaluationResult['dimensions'] {
    return {
      decompositionQuality:
        (metrics.atomicity + metrics.orderCorrectness + metrics.balancing) / 3,
      reasoningDepth: this.scoreReasoningDepth(decomposition),
      goalAlignment: this.scoreGoalAlignment(decomposition),
      completeness: metrics.coverage,
      feasibility: this.scoreFeasibility(decomposition)
    };
  }

  /**
   * Score reasoning depth
   */
  private scoreReasoningDepth(decomposition: TaskDecomposition): number {
    let score = 50; // Base score

    // Check for rationale
    if (decomposition.rationale && decomposition.rationale.length > 50) {
      score += 25;
    }

    // Check for risk awareness
    const tasksWithRisks = decomposition.subtasks.filter(
      (t) => t.risks && t.risks.length > 0
    ).length;
    const riskRatio = tasksWithRisks / Math.max(1, decomposition.subtasks.length);
    score += riskRatio * 25;

    return Math.min(100, score);
  }

  /**
   * Score goal alignment
   */
  private scoreGoalAlignment(decomposition: TaskDecomposition): number {
    // Check if subtasks collectively achieve root task
    const rootDesc = decomposition.rootTask.description.toLowerCase();
    const subtaskDescs = decomposition.subtasks
      .map((t) => t.description.toLowerCase())
      .join(' ');

    // Extract key verbs from root task
    const rootVerbs = this.extractVerbs(rootDesc);
    const coverageCount = rootVerbs.filter((verb) => subtaskDescs.includes(verb)).length;

    const coverage = rootVerbs.length > 0 ? (coverageCount / rootVerbs.length) * 100 : 50;
    return Math.min(100, coverage);
  }

  /**
   * Score feasibility
   */
  private scoreFeasibility(decomposition: TaskDecomposition): number {
    let score = 100;

    // Check for overly ambitious subtasks
    const ambitiousWords = ['all', 'every', 'complete', 'entire', 'full'];
    for (const task of decomposition.subtasks) {
      const desc = task.description.toLowerCase();
      const ambitiousCount = ambitiousWords.filter((word) => desc.includes(word)).length;
      score -= ambitiousCount * 5;
    }

    // Check for required capabilities
    const tasksWithCaps = decomposition.subtasks.filter(
      (t) => t.requiredCapabilities && t.requiredCapabilities.length > 0
    ).length;
    if (tasksWithCaps < decomposition.subtasks.length * 0.5) {
      score -= 20; // Missing capability assessment
    }

    return Math.max(0, Math.min(100, score));
  }

  /**
   * Analyze and provide feedback
   */
  private analyzeDecomposition(
    decomposition: TaskDecomposition,
    metrics: TaskEvaluationMetrics
  ): {
    strengths: string[];
    weaknesses: string[];
    recommendations: string[];
  } {
    const strengths: string[] = [];
    const weaknesses: string[] = [];
    const recommendations: string[] = [];

    // Atomicity analysis
    if (metrics.atomicity >= 80) {
      strengths.push('Well-decomposed into atomic tasks');
    } else if (metrics.atomicity < 50) {
      weaknesses.push('Tasks are not atomic enough');
      recommendations.push('Break down complex tasks into smaller, focused units');
    }

    // Coverage analysis
    if (metrics.coverage >= 80) {
      strengths.push('Comprehensive coverage of task aspects');
    } else {
      weaknesses.push('Missing important aspects of the task');
      recommendations.push('Add validation, error handling, and edge case coverage');
    }

    // Dependency analysis
    if (metrics.orderCorrectness >= 90) {
      strengths.push('Dependencies are well-defined and correct');
    } else if (metrics.orderCorrectness < 70) {
      weaknesses.push('Dependency issues detected');
      recommendations.push('Review and correct task dependencies to avoid circular refs');
    }

    // Parallelizability analysis
    if (metrics.parallelizability >= 70) {
      strengths.push(`Good parallelization potential (critical path: ${metrics.criticalPathLength})`);
    } else if (metrics.parallelizability < 40) {
      weaknesses.push('Limited parallelization - tasks are too sequential');
      recommendations.push('Identify tasks that can run in parallel and reduce dependencies');
    }

    // Balancing analysis
    if (metrics.balancing >= 70) {
      strengths.push('Tasks are well-balanced in effort');
    } else {
      weaknesses.push('Uneven task distribution');
      recommendations.push('Balance task effort more evenly or split large tasks');
    }

    return { strengths, weaknesses, recommendations };
  }

  /**
   * Calculate overall score
   */
  private calculateOverallScore(dimensions: EvaluationResult['dimensions']): number {
    const weights = {
      decompositionQuality: 0.3,
      reasoningDepth: 0.2,
      goalAlignment: 0.2,
      completeness: 0.2,
      feasibility: 0.1
    };

    return Math.round(
      dimensions.decompositionQuality * weights.decompositionQuality +
        dimensions.reasoningDepth * weights.reasoningDepth +
        dimensions.goalAlignment * weights.goalAlignment +
        dimensions.completeness * weights.completeness +
        dimensions.feasibility * weights.feasibility
    );
  }

  /**
   * Helper: Check for circular dependencies
   */
  private hasCircularDependency(
    task: Task,
    taskMap: Map<string, Task>,
    visited: Set<string>
  ): boolean {
    if (visited.has(task.id)) return true;

    visited.add(task.id);

    for (const depId of task.dependencies) {
      const depTask = taskMap.get(depId);
      if (depTask && this.hasCircularDependency(depTask, taskMap, visited)) {
        return true;
      }
    }

    visited.delete(task.id);
    return false;
  }

  /**
   * Helper: Extract key terms from text
   */
  private extractKeyTerms(text: string): string[] {
    const words = text.toLowerCase().split(/\s+/);
    // Filter out common words and return nouns/verbs
    const stopWords = new Set(['the', 'a', 'an', 'and', 'or', 'but', 'is', 'are', 'was', 'were']);
    return words.filter((w) => w.length > 3 && !stopWords.has(w));
  }

  /**
   * Helper: Extract verbs from text
   */
  private extractVerbs(text: string): string[] {
    const commonVerbs = [
      'implement', 'build', 'create', 'add', 'update', 'fix', 'test',
      'validate', 'deploy', 'configure', 'setup', 'analyze', 'design'
    ];
    const words = text.toLowerCase().split(/\s+/);
    return words.filter((w) => commonVerbs.includes(w));
  }
}

/**
 * Reasoning Trace Analyzer
 */
export class ReasoningTraceAnalyzer {
  /**
   * Analyze reasoning trace quality
   */
  analyzeTrace(trace: ReasoningTrace[]): {
    coherence: number;
    depth: number;
    actionability: number;
    insights: string[];
  } {
    if (trace.length === 0) {
      return { coherence: 0, depth: 0, actionability: 0, insights: [] };
    }

    const coherence = this.scoreCoherence(trace);
    const depth = this.scoreDepth(trace);
    const actionability = this.scoreActionability(trace);
    const insights = this.extractInsights(trace);

    return { coherence, depth, actionability, insights };
  }

  /**
   * Score coherence - do thoughts flow logically?
   */
  private scoreCoherence(trace: ReasoningTrace[]): number {
    let score = 100;

    for (let i = 1; i < trace.length; i++) {
      const prev = trace[i - 1]!;
      const curr = trace[i]!;

      // Check for topic continuity
      const prevTerms = new Set(this.extractKeyTerms(prev.thought));
      const currTerms = new Set(this.extractKeyTerms(curr.thought));

      const overlap = [...prevTerms].filter((t) => currTerms.has(t)).length;
      const continuity = overlap / Math.max(prevTerms.size, 1);

      if (continuity < 0.2) {
        score -= 5; // Topic jump
      }
    }

    return Math.max(0, Math.min(100, score));
  }

  /**
   * Score depth - how deep is the reasoning?
   */
  private scoreDepth(trace: ReasoningTrace[]): number {
    const avgThoughtLength =
      trace.reduce((sum, t) => sum + t.thought.length, 0) / trace.length;

    // Deeper thoughts are generally longer and more detailed
    let score = Math.min(100, avgThoughtLength / 2);

    // Check for analytical keywords
    const analyticalKeywords = [
      'because', 'therefore', 'however', 'consider', 'analyze',
      'implies', 'suggests', 'indicates', 'furthermore'
    ];

    const analyticalCount = trace.filter((t) =>
      analyticalKeywords.some((kw) => t.thought.toLowerCase().includes(kw))
    ).length;

    score += (analyticalCount / trace.length) * 30;

    return Math.min(100, score);
  }

  /**
   * Score actionability - do thoughts lead to actions?
   */
  private scoreActionability(trace: ReasoningTrace[]): number {
    const withActions = trace.filter((t) => t.action && t.action.length > 0).length;
    return (withActions / trace.length) * 100;
  }

  /**
   * Extract insights from reasoning trace
   */
  private extractInsights(trace: ReasoningTrace[]): string[] {
    const insights: string[] = [];

    // Look for moments of realization or decision
    for (const step of trace) {
      const thought = step.thought.toLowerCase();
      if (
        thought.includes('realize') ||
        thought.includes('understand') ||
        thought.includes('decide')
      ) {
        insights.push(step.thought);
      }
    }

    return insights.slice(0, 5); // Top 5 insights
  }

  /**
   * Helper: Extract key terms
   */
  private extractKeyTerms(text: string): string[] {
    const words = text.toLowerCase().split(/\s+/);
    return words.filter((w) => w.length > 4);
  }
}

/**
 * Export evaluation suite
 */
export const EvaluationSuite = {
  TaskDecompositionEvaluator,
  ReasoningTraceAnalyzer
};
