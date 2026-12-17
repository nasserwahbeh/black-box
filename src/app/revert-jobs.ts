import { createHash } from 'node:crypto';

import { kvs } from '@forge/kvs';
import { Queue } from '@forge/events';
import { z } from 'zod';

import type { IncidentView, RevertJobView } from '../contract';
import type { RevertOperation } from '../domain/revert-plan';
import { logger } from '../infra/logger';
import { applyOperation } from '../infra/revert-executor';
import { getSiteConfig } from '../infra/site-config';
import { planIncidentRevert, type ViewerScope } from './incidents';
import { MAX_OPERATIONS_PER_REVERT } from './policies';

/** The queue key from the manifest's `consumer` module. */
export const REVERT_QUEUE_KEY = 'revert-queue';

const JOB_INDEX_KEY = 'revert-jobs:recent';

const MAX_LISTED_JOBS = 50;

const ResultSchema = z.object({
    issueKey: z.string(),
    fieldName: z.string(),
    outcome: z.enum(['applied', 'skipped', 'failed']),
    detail: z.string(),
});

const StoredJobSchema = z.object({
    id: z.string(),
    incidentId: z.string(),
    requestedBy: z.string(),
    createdAt: z.number(),
    finishedAt: z.number().nullable(),
    status: z.enum(['queued', 'running', 'done', 'failed']),
    operations: z.array(z.custom<RevertOperation>((value) => typeof value === 'object' && value !== null && 'kind' in value)),
    results: z.array(ResultSchema),
});

type StoredJob = z.infer<typeof StoredJobSchema>;

/** The message put on the revert queue. */
export const RevertMessageSchema = z.object({ jobId: z.string() });

const jobKey = (jobId: string): string => `revert-job:${jobId}`;

const toView = (job: StoredJob): RevertJobView => ({
    id: job.id,
    incidentId: job.incidentId,
    requestedBy: job.requestedBy,
    createdAt: job.createdAt,
    finishedAt: job.finishedAt,
    status: job.status,
    total: job.operations.length,
    results: job.results,
});

const readJob = async (jobId: string): Promise<StoredJob | null> => {
    const parsed = StoredJobSchema.safeParse(await kvs.get(jobKey(jobId)));

    return parsed.success ? parsed.data : null;
};

const saveJob = async (job: StoredJob): Promise<void> => {
    await kvs.set(jobKey(job.id), job);
};

/**
 * Reads a revert's progress for the person who started it. Results carry values from their work items,
 * so for anyone else the job does not exist.
 */
export const getRevertJob = async (jobId: string, accountId: string): Promise<RevertJobView | null> => {
    const job = await readJob(jobId);

    return job === null || job.requestedBy !== accountId ? null : toView(job);
};

const listRevertJobs = async (): Promise<RevertJobView[]> => {
    const ids = z
        .array(z.string())
        .catch([])
        .parse(await kvs.get(JOB_INDEX_KEY));
    const jobs = await Promise.all(ids.map(readJob));

    return jobs.filter((job): job is StoredJob => job !== null).map(toView);
};

/** Marks each incident with the time its most recent finished revert completed. */
export const markRevertedIncidents = async (incidents: readonly IncidentView[]): Promise<IncidentView[]> => {
    const finishedAt = (await listRevertJobs())
        .filter((job) => job.status === 'done' && job.finishedAt !== null)
        .reduce<Map<string, number>>((latest, job) => {
            const previous = latest.get(job.incidentId) ?? 0;

            return new Map(latest).set(job.incidentId, Math.max(previous, job.finishedAt ?? 0));
        }, new Map());

    return incidents.map((incident) => ({ ...incident, revertedAt: finishedAt.get(incident.id) ?? null }));
};

/** Why a revert could not be started. */
export type StartRevertFailure = 'not-found' | 'nothing-to-do' | 'over-limit';

/**
 * Re-plans the incident for the person asking, stores the plan as a job and queues it.
 * The job id is derived from the incident and the person, so pressing the button twice queues one revert.
 */
export const startRevert = async (
    viewer: ViewerScope,
    incidentId: string,
    shouldDeleteCreatedIssues: boolean,
): Promise<{ job: RevertJobView } | { failure: StartRevertFailure }> => {
    const authorized = await planIncidentRevert(viewer, incidentId, shouldDeleteCreatedIssues);

    if (authorized === null) {
        return { failure: 'not-found' };
    }

    if (authorized.plan.operations.length === 0) {
        return { failure: 'nothing-to-do' };
    }

    if (authorized.plan.operations.length > MAX_OPERATIONS_PER_REVERT) {
        return { failure: 'over-limit' };
    }

    const jobId = createHash('sha256')
        .update(JSON.stringify([incidentId, viewer.accountId, authorized.plan.operations.length]))
        .digest('hex')
        .slice(0, 32);
    const existing = await readJob(jobId);

    if (existing !== null && existing.status !== 'failed') {
        return { job: toView(existing) };
    }

    const job: StoredJob = {
        id: jobId,
        incidentId,
        requestedBy: viewer.accountId,
        createdAt: Date.now(),
        finishedAt: null,
        status: 'queued',
        operations: authorized.plan.operations,
        results: [],
    };

    await saveJob(job);

    const recent = z
        .array(z.string())
        .catch([])
        .parse(await kvs.get(JOB_INDEX_KEY));

    const ordered = [jobId, ...recent.filter((id) => id !== jobId)];

    await kvs.set(JOB_INDEX_KEY, ordered.slice(0, MAX_LISTED_JOBS));
    await Promise.all(ordered.slice(MAX_LISTED_JOBS).map((evictedId) => kvs.delete(jobKey(evictedId))));
    await new Queue({ key: REVERT_QUEUE_KEY }).push({ body: { jobId } });

    logger.info('revert.queued', { jobId, incidentId, operationCount: job.operations.length });

    return { job: toView(job) };
};

const fieldNameOf = (operation: RevertOperation): string => {
    switch (operation.kind) {
        case 'set-field':
        case 'update-set':
            return operation.fieldName.charAt(0).toUpperCase() + operation.fieldName.slice(1);
        case 'transition':
            return 'Status';
        case 'delete-comment':
            return 'Comment';
        case 'delete-issue':
            return 'Work item';
    }
};

const runRemaining = async (job: StoredJob, numericFieldIds: ReadonlySet<string>): Promise<StoredJob> => {
    const next = job.operations[job.results.length];

    if (next === undefined) {
        return job;
    }

    const result = await applyOperation(next, job.id, numericFieldIds);
    const updated = { ...job, results: [...job.results, { issueKey: next.issueKey, fieldName: fieldNameOf(next), ...result }] };

    await saveJob(updated);

    return runRemaining(updated, numericFieldIds);
};

/**
 * Runs a queued revert. Results are saved as it goes, and a retried message resumes after the last saved
 * result, so a redelivered event never applies the same operation twice.
 */
export const runRevertJob = async (jobId: string): Promise<void> => {
    const job = await readJob(jobId);

    if (job === null || job.status === 'done') {
        return;
    }

    const running: StoredJob = { ...job, status: 'running' };

    await saveJob(running);

    try {
        const config = await getSiteConfig();
        const finished = await runRemaining(running, config.numericFieldIds);

        await saveJob({ ...finished, status: 'done', finishedAt: Date.now() });

        logger.info('revert.done', {
            jobId,
            applied: finished.results.filter((result) => result.outcome === 'applied').length,
            skipped: finished.results.filter((result) => result.outcome === 'skipped').length,
            failed: finished.results.filter((result) => result.outcome === 'failed').length,
        });
    } catch (error: unknown) {
        logger.error('revert.crashed', error, { jobId });
        await saveJob({ ...((await readJob(jobId)) ?? running), status: 'failed', finishedAt: Date.now() });

        throw error;
    }
};
