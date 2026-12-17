import Resolver from '@forge/resolver';
import { z } from 'zod';

import { getIssueIncidents, getOverview, planIncidentRevert, type ViewerScope } from '../app/incidents';
import { getRevertJob, listRevertJobs, markRevertedIncidents, startRevert } from '../app/revert-jobs';
import type { IssueActivityView, OverviewView, RevertJobView, RevertPlanView, StartRevertOutcome } from '../contract';
import { logger } from '../infra/logger';

const ResolverContextSchema = z.object({
    accountId: z.string(),
    extension: z
        .object({
            issue: z.object({ id: z.union([z.string(), z.number()]).transform(String), key: z.string() }).optional(),
            project: z.object({ key: z.string() }).optional(),
        })
        .optional(),
});

const OverviewInputSchema = z.object({
    hours: z.number().int().positive().max(168).optional(),
    projectKeys: z.array(z.string()).max(20).optional(),
});

const IncidentInputSchema = z.object({ incidentId: z.string().min(1).max(300), shouldDeleteCreatedIssues: z.boolean().optional() });

const JobInputSchema = z.object({ jobId: z.string().min(1).max(400) });

/** Thrown back to the UI as a readable message instead of a stack trace. */
class ResolverInputError extends Error {}

const readViewer = (context: unknown, projectKeys: readonly string[] = []): ViewerScope => {
    const parsed = ResolverContextSchema.safeParse(context);

    if (!parsed.success) {
        throw new ResolverInputError('Black Box could not tell who is asking. Reload the page and try again.');
    }

    return { accountId: parsed.data.accountId, projectKeys, issueKeys: [] };
};

const parseInput = <S extends z.ZodType>(schema: S, payload: unknown): z.infer<S> => {
    const parsed = schema.safeParse(payload ?? {});

    if (!parsed.success) {
        throw new ResolverInputError(`Invalid request: ${parsed.error.issues.map((issue) => issue.message).join('; ')}`);
    }

    return parsed.data;
};

const guard = <T>(name: string, work: () => Promise<T>): Promise<T> => {
    return work().catch((error: unknown) => {
        logger.error('resolver.failed', error, { resolver: name });

        throw error instanceof ResolverInputError ? error : new Error('Black Box could not read Jira just now. Try again in a moment.');
    });
};

const resolver = new Resolver();

resolver.define('getOverview', ({ payload, context }): Promise<OverviewView> => {
    return guard('getOverview', async () => {
        const input = parseInput(OverviewInputSchema, payload);

        const overview = await getOverview(readViewer(context, input.projectKeys), input.hours ?? 24);

        return { ...overview, incidents: await markRevertedIncidents(overview.incidents) };
    });
});

resolver.define('getIssueActivity', ({ context }): Promise<IssueActivityView> => {
    return guard('getIssueActivity', async () => {
        const parsed = ResolverContextSchema.parse(context);
        const issue = parsed.extension?.issue;

        if (issue === undefined) {
            throw new ResolverInputError('This panel only works on a work item.');
        }

        const viewer = readViewer(context, parsed.extension?.project?.key === undefined ? [] : [parsed.extension.project.key]);

        return { issueKey: issue.key, incidents: await markRevertedIncidents(await getIssueIncidents(viewer, issue.id)) };
    });
});

resolver.define('getRevertPlan', ({ payload, context }): Promise<RevertPlanView | null> => {
    return guard('getRevertPlan', async () => {
        const input = parseInput(IncidentInputSchema, payload);
        const authorized = await planIncidentRevert(readViewer(context), input.incidentId, input.shouldDeleteCreatedIssues ?? false);

        return authorized?.view ?? null;
    });
});

resolver.define('startRevert', ({ payload, context }): Promise<StartRevertOutcome> => {
    return guard('startRevert', async () => {
        const input = parseInput(IncidentInputSchema, payload);

        return startRevert(readViewer(context), input.incidentId, input.shouldDeleteCreatedIssues ?? false);
    });
});

resolver.define('getRevertJob', ({ payload }): Promise<RevertJobView | null> => {
    return guard('getRevertJob', async () => getRevertJob(parseInput(JobInputSchema, payload).jobId));
});

resolver.define('listRevertJobs', (): Promise<RevertJobView[]> => {
    return guard('listRevertJobs', listRevertJobs);
});

/** The resolver behind the console page and the work item panel. */
export const handler = resolver.getDefinitions();
