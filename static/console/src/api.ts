import { makeInvoke } from '@forge/bridge';
import { queryOptions } from '@tanstack/react-query';

import type { BlackBoxResolvers } from '../../../src/contract';

const JOB_POLL_MS = 1200;

const invoke = makeInvoke<BlackBoxResolvers>();

/** The console's incident list for a time window. */
export const overviewQuery = (hours: number) =>
    queryOptions({
        queryKey: ['overview', hours],
        queryFn: () => invoke('getOverview', { hours }),
    });

/** Incidents that touched the work item the panel is open on. */
export const issueActivityQuery = () =>
    queryOptions({
        queryKey: ['issue-activity'],
        queryFn: () => invoke('getIssueActivity'),
    });

/** The preview of what undoing an incident will do. Never cached: it must reflect Jira right now. */
export const revertPlanQuery = (incidentId: string, shouldDeleteCreatedIssues: boolean) =>
    queryOptions({
        queryKey: ['revert-plan', incidentId, shouldDeleteCreatedIssues],
        queryFn: () => invoke('getRevertPlan', { incidentId, shouldDeleteCreatedIssues }),
        staleTime: 0,
        gcTime: 0,
    });

/** A running revert, polled until it finishes. */
export const revertJobQuery = (jobId: string) =>
    queryOptions({
        queryKey: ['revert-job', jobId],
        queryFn: () => invoke('getRevertJob', { jobId }),
        refetchInterval: (query) => {
            const status = query.state.data?.status;

            return status === 'done' || status === 'failed' ? false : JOB_POLL_MS;
        },
    });

/** Starts a revert. The server re-plans it; the client sends only the incident id. */
export const startRevert = (incidentId: string, shouldDeleteCreatedIssues: boolean) => {
    return invoke('startRevert', { incidentId, shouldDeleteCreatedIssues });
};
