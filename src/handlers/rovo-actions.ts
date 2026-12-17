import { z } from 'zod';

import { getOverview, planIncidentRevert } from '../app/incidents';
import { getRevertJob, markRevertedIncidents, startRevert } from '../app/revert-jobs';
import type { IncidentView } from '../contract';
import { logger } from '../infra/logger';

const MAX_INCIDENTS_IN_ANSWER = 10;

const MAX_LINES_IN_ANSWER = 40;

const ActionContextSchema = z.object({
    principal: z.object({ accountId: z.string() }).optional(),
    accountId: z.string().optional(),
});

const ProjectContextSchema = z.object({ context: z.object({ jira: z.object({ projectKey: z.string() }).optional() }).optional() });

const FindInputSchema = z.object({
    hours: z.coerce.number().int().positive().max(168).optional(),
    projectKey: z.string().max(50).optional(),
});

const IncidentInputSchema = z.object({ incidentId: z.string().min(1), includeCreatedWorkItems: z.coerce.boolean().optional() });

const JobInputSchema = z.object({ jobId: z.string().min(1) });

/** The caller's account always comes from the platform context, never from model-supplied inputs. */
const readAccountId = (context: unknown): string => {
    const parsed = ActionContextSchema.safeParse(context);
    const accountId = parsed.success ? (parsed.data.principal?.accountId ?? parsed.data.accountId) : undefined;

    if (accountId === undefined) {
        throw new Error('Black Box needs to know who is asking; this action cannot run without a signed-in user.');
    }

    return accountId;
};

const summarizeIncident = (incident: IncidentView): string => {
    const issueKeys = incident.issues.map((issue) => issue.key).join(', ');
    const when = new Date(incident.startedAt).toISOString();

    return [
        `Incident ${incident.id}${incident.revertedAt === null ? '' : ' (already undone by Black Box)'}`,
        `  ${incident.actor.displayName} (${incident.confidence} agent) at ${when}: ${String(incident.agentChangeCount)} changes, ${String(incident.cascadeChangeCount)} automation reactions on ${issueKeys}.`,
        `  Why flagged: ${incident.reason}`,
        ...(incident.laterEditors.length > 0
            ? [
                  `  People edited these items afterwards: ${incident.laterEditors.map((actor) => actor.displayName).join(', ')}. Their work will be kept.`,
              ]
            : []),
    ].join('\n');
};

const runAction = async (name: string, work: () => Promise<string>): Promise<string> => {
    try {
        return await work();
    } catch (error: unknown) {
        logger.error('rovo-action.failed', error, { action: name });

        return `Black Box could not complete "${name}": ${error instanceof Error ? error.message : 'unknown error'}`;
    }
};

/** Rovo action and MCP tool: lists recent agent incidents the caller can see. */
export const findIncidents = async (payload: unknown, context: unknown): Promise<string> => {
    return runAction('find agent incidents', async () => {
        const input = FindInputSchema.parse(payload ?? {});
        const contextProject = ProjectContextSchema.safeParse(payload).data?.context?.jira?.projectKey;
        const projectKey = input.projectKey ?? contextProject;
        const overview = await getOverview(
            { accountId: readAccountId(context), projectKeys: projectKey === undefined ? [] : [projectKey], issueKeys: [] },
            input.hours ?? 24,
        );

        if (overview.incidents.length === 0) {
            return `No agent activity found in the last ${String(overview.windowHours)} hours across ${String(overview.scannedIssueCount)} recently updated work items.`;
        }

        return [
            `Found ${String(overview.incidents.length)} agent incident(s) in the last ${String(overview.windowHours)} hours:`,
            ...(await markRevertedIncidents(overview.incidents.slice(0, MAX_INCIDENTS_IN_ANSWER))).map(summarizeIncident),
            'To undo one, preview it first with its incident id.',
        ].join('\n');
    });
};

/** Rovo action and MCP tool: shows what undoing an incident would change and what it would keep. Writes nothing. */
export const previewRevert = async (payload: unknown, context: unknown): Promise<string> => {
    return runAction('preview revert', async () => {
        const input = IncidentInputSchema.parse(payload);
        const authorized = await planIncidentRevert(
            { accountId: readAccountId(context), projectKeys: [], issueKeys: [] },
            input.incidentId,
            input.includeCreatedWorkItems ?? false,
        );

        if (authorized === null) {
            return `No incident ${input.incidentId} was found. List incidents again to get a current id.`;
        }

        const { view } = authorized;
        const lines = [
            ...view.operations.map(
                (operation) =>
                    `  RESTORE ${operation.issueKey} ${operation.fieldName}: ${operation.currentText ?? 'empty'} -> ${operation.restoredText ?? 'empty'}`,
            ),
            ...view.skipped.map((skip) => `  KEEP ${skip.issueKey} ${skip.fieldName}: ${skip.detail}`),
        ];

        return [
            `Undoing ${input.incidentId} would make ${String(view.operations.length)} change(s) and keep ${String(view.skipped.length)}:`,
            ...lines.slice(0, MAX_LINES_IN_ANSWER),
            ...(lines.length > MAX_LINES_IN_ANSWER
                ? [`  ...and ${String(lines.length - MAX_LINES_IN_ANSWER)} more. Open the Black Box page in Jira for the full list.`]
                : []),
            'Nothing has been changed yet. Ask the user to confirm before reverting.',
        ].join('\n');
    });
};

/** Rovo action and MCP tool: queues the revert of an incident. */
export const revertIncident = async (payload: unknown, context: unknown): Promise<string> => {
    return runAction('revert incident', async () => {
        const input = IncidentInputSchema.parse(payload);
        const started = await startRevert(
            { accountId: readAccountId(context), projectKeys: [], issueKeys: [] },
            input.incidentId,
            input.includeCreatedWorkItems ?? false,
        );

        if ('failure' in started) {
            const reasons: Record<string, string> = {
                'not-found': 'that incident was not found; list incidents again for a current id',
                'nothing-to-do': 'everything it changed is already restored or was edited by people afterwards',
                'over-limit': 'it is too large to undo in one go; open the Black Box page in Jira',
            };

            return `Did not revert ${input.incidentId}: ${reasons[started.failure] ?? started.failure}.`;
        }

        return `Revert started (job ${started.job.id}) with ${String(started.job.total)} change(s). Each change is re-checked against Jira just before it is written. Ask for the revert status with this job id.`;
    });
};

/** Rovo action and MCP tool: reports a revert's progress and outcome. */
export const getRevertStatus = async (payload: unknown, context: unknown): Promise<string> => {
    return runAction('get revert status', async () => {
        readAccountId(context);

        const job = await getRevertJob(JobInputSchema.parse(payload).jobId);

        if (job === null) {
            return 'No revert with that job id.';
        }

        const count = (outcome: string): number => job.results.filter((result) => result.outcome === outcome).length;
        const failures = job.results
            .filter((result) => result.outcome === 'failed')
            .map((result) => `  ${result.issueKey} ${result.fieldName}: ${result.detail}`);

        return [
            `Revert ${job.status}: ${String(job.results.length)} of ${String(job.total)} processed. Applied ${String(count('applied'))}, kept ${String(count('skipped'))}, failed ${String(count('failed'))}.`,
            ...failures,
        ].join('\n');
    });
};
