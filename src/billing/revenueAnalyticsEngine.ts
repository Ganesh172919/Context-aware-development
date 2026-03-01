import {
  getRevenueAnalytics,
  resetRevenueAnalytics,
  RevenueAnalyticsEngine,
  type RevenueAnalyticsSnapshot,
} from './revenueAnalytics.js';

export { RevenueAnalyticsEngine, type RevenueAnalyticsSnapshot };

export function getRevenueAnalyticsEngine(): RevenueAnalyticsEngine {
  return getRevenueAnalytics();
}

export function resetRevenueAnalyticsEngine(): void {
  resetRevenueAnalytics();
}

