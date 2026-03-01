import { Webhooks } from '@octokit/webhooks';
import { createLogger } from '../../core/logging/logger.js';
import { CadAgent } from '../../agent/agentFacade.js';
import { ContextProvider } from '../../cad-sdk/contextProvider.js';

const log = createLogger('github-app-webhook');
const webhooks = new Webhooks({
    secret: process.env.GITHUB_WEBHOOK_SECRET || 'dev_secret_override',
});

// Assuming Express HTTP entrypoint handles the raw valid request
export async function handleGithubEvent(paymentReqObj: any) {
    if (paymentReqObj.headers['x-github-event'] === 'pull_request') {
        const payload = paymentReqObj.body;
        await webhooks.verifyAndReceive({
            id: paymentReqObj.headers['x-github-delivery'],
            name: 'pull_request',
            payload,
            signature: paymentReqObj.headers['x-hub-signature-256']
        });
    }
}

webhooks.on('pull_request.opened', async ({ payload }) => {
    log.info(`PR payload received: ${payload.pull_request.url}`);
    
    // In a SaaS environment, map GitHub repo to Project ID and start auto-review
    const repoPath = payload.repository.full_name;
    const projectRoot = `/tmp/repos/${path.basename(repoPath)}`; 
    
    // In a prod system we'd checkout the code from GitHub.
    // For now, assume code exists or fetch diffs.
    const diffUrl = payload.pull_request.diff_url;
    
    log.info(`Reviewing diff from ${diffUrl} against Context Invariants...`);
    
    try {
        const runner = await CadAgent.run({
            projectRoot,
            requirement: `Review this diff. Are there any Invariant Violations based on the Context Graph? Diff: ${diffUrl}`,
            mode: 'apply',
            useAdvancedAgent: true,
            validate: true
        });

        if (runner.status === 'error' && runner.error) {
            log.info(`Found Violations: ${runner.error}. Notifying PR thread...`);
            // Invoke Octokit authenticated client to post `runner.error` as a PR Comment.
            await postGithubComment(repoPath, payload.pull_request.number, `\`\`\`diff\nContextOS Guardrail Exception:\n${runner.error}\n\`\`\``);
            return;
        }

        log.info('PR Context Review: APPROVED');
    } catch (e: any) {
        log.error('GitHub PR auto-review crashed', e);
    }
});

async function postGithubComment(repoFullName: string, issueNumber: number, body: string) {
    // In a true implementation, relies on Octokit App Auth integration
    log.info(`Commenting on [${repoFullName}#${issueNumber}]: ${body}`);
}
