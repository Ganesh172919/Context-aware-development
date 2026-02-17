export function projectLimitForPlan(plan: 'free' | 'pro'): number {
  if (plan === 'pro') return 3;
  return 1;
}
