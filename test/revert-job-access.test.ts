import { describe, expect, it, vi } from 'vitest';

import { getRevertJob } from '../src/app/revert-jobs';
import { getRevertStatus } from '../src/handlers/rovo-actions';

const OWNER = 'account-owner';
const OTHER = 'account-other';
const JOB_ID = '0123456789abcdef';

vi.mock('@forge/api', () => ({ default: {}, route: () => ({ value: '' }) }));
vi.mock('@forge/events', () => ({ Queue: vi.fn() }));
vi.mock('@forge/kvs', () => ({
    kvs: {
        get: (key: string) =>
            Promise.resolve(
                key === 'revert-job:0123456789abcdef'
                    ? {
                          id: '0123456789abcdef',
                          incidentId: 'incident',
                          requestedBy: 'account-owner',
                          createdAt: 1,
                          finishedAt: 2,
                          status: 'done',
                          operations: [{ kind: 'set-field' }],
                          results: [{ issueKey: 'SECRET-1', fieldName: 'Summary', outcome: 'failed', detail: 'Acquire Initech' }],
                      }
                    : undefined,
            ),
    },
}));

describe('revert job access', () => {
    it('returns the job to the person who started it', async () => {
        const job = await getRevertJob(JOB_ID, OWNER);

        expect(job?.results[0]?.detail).toBe('Acquire Initech');
    });

    it('hides the job from everyone else, exactly as if it did not exist', async () => {
        expect(await getRevertJob(JOB_ID, OTHER)).toBeNull();
    });

    it('applies the same rule to the Rovo action and MCP tool', async () => {
        const answer = await getRevertStatus({ jobId: JOB_ID }, { principal: { accountId: OTHER } });

        expect(answer).toBe('No revert with that job id.');
    });

    it('still reports status to the owner through the Rovo action and MCP tool', async () => {
        const answer = await getRevertStatus({ jobId: JOB_ID }, { principal: { accountId: OWNER } });

        expect(answer).toContain('Revert done: 1 of 1 processed');
    });
});
