import express, { Express, Request, Response, NextFunction } from 'express';
import { createLogger } from '../core/logging/logger.js';
import { AdvancedRateLimiter, RateLimitRule, RateLimitAlgorithm } from './advancedRateLimiter.js';

const log = createLogger('saas-gateway');

const app: Express = express();
app.use(express.json());

// Initialize Rate Limiter with SaaS Tiers
const rateLimiter = new AdvancedRateLimiter();
rateLimiter.addRule({
    id: 'free_tier',
    name: 'Free Tier Defaults',
    algorithm: 'TOKEN_BUCKET' as any,
    limit: 60,
    windowMs: 60000,
    burstLimit: 10,
    scope: 'tenant',
    priority: 10,
    enabled: true
});

rateLimiter.addRule({
    id: 'pro_tier',
    name: 'Pro Tier Defaults',
    algorithm: 'TOKEN_BUCKET' as any,
    limit: 600,
    windowMs: 60000,
    burstLimit: 50,
    scope: 'tenant',
    priority: 20,
    enabled: true
});

// Mock Auth Middleware mapping Headers to Tiers
export const authMiddleware = (req: Request, res: Response, next: NextFunction) => {
    const token = req.headers.authorization;
    if (!token) {
        return res.status(401).json({ error: 'Unauthorized' });
    }
    
    // In a real system, verify JWT and extract User/Org context from PostgreSQL
    (req as any).user = {
        id: 'user_123',
        org: {
            id: 'org_456',
            tier: token.includes('pro') ? 'PRO' : 'FREE'
        }
    };
    next();
};

export const rateLimitMiddleware = (req: Request, res: Response, next: NextFunction) => {
    const org = (req as any).user.org;
    const ruleId = org.tier === 'PRO' ? 'pro_tier' : 'free_tier';
    const rule = rateLimiter.getRules().find(r => r.id === ruleId)!;
    
    const context = {
        tenantId: org.id,
        userId: (req as any).user.id,
        ip: req.ip || '127.0.0.1',
        endpoint: req.path
    };

    const result = rateLimiter.check(context);
    
    res.set(result.headers);
    if (!result.allowed) {
        return res.status(429).json({ error: 'Too Many Requests', retryAfter: result.retryAfterMs });
    }
    next();
};

// Global Middlewares
app.use('/v1', authMiddleware);
app.use('/v1', rateLimitMiddleware);

// SaaS Endpoints
app.post('/v1/sync/push', async (req: Request, res: Response) => {
    const { clientId, mutations } = req.body;
    log.info(`Received ${mutations?.length || 0} mutations from ${clientId}`);
    
    // In a true system, push through the HybridSync CRDT solver on the cloud side
    res.status(200).json({ hasConflicts: false, conflicts: [] });
});

app.post('/v1/sync/pull', async (req: Request, res: Response) => {
    const { since, clientId } = req.body;
    log.info(`Pull requested by ${clientId} since ${JSON.stringify(since)}`);
    
    res.status(200).json({ serverMutations: [] });
});

export function startSaasGateway(port: number = 3000) {
    app.listen(port, () => {
        log.info(`ContextOS SaaS Gateway running on port ${port}`);
    });
}
