import { RevertMessageSchema, runRevertJob } from '../app/revert-jobs';
import { logger } from '../infra/logger';

/** Queue consumer that runs one revert job per message. */
export const handler = async (event: { body?: unknown }): Promise<void> => {
    const message = RevertMessageSchema.safeParse(event.body);

    if (!message.success) {
        logger.warn('revert.bad-message', { issues: message.error.issues.length });

        return;
    }

    await runRevertJob(message.data.jobId);
};
