import { useEffect, useState } from 'react';
import { queryConvexOverHttp } from './convexHttpFallback';
import type { PublicPlan } from './planLimits';

/**
 * Plans the Admin Console marks "Show on landing page". Read once over plain
 * HTTPS, so it also works where there is no live Convex client (tests, local mode).
 * Empty while loading or offline: callers leave pricing out rather than guess it.
 */
export function usePublicPlans(): PublicPlan[] {
  const [plans, setPlans] = useState<PublicPlan[]>([]);
  useEffect(() => {
    let cancelled = false;
    void queryConvexOverHttp<PublicPlan[]>('admin:getPublicPlans', {}).then((res) => {
      if (!cancelled && res.ok && Array.isArray(res.value)) setPlans(res.value);
    });
    return () => {
      cancelled = true;
    };
  }, []);
  return plans;
}
