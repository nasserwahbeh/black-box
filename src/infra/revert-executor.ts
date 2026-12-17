import { route } from '@forge/api';

import type { RevertOperation } from '../domain/revert-plan';
import { readLiveFields, readWikiFields } from './activity-source';
import { fetchJira, JiraRequestError, requestJira } from './jira-client';
import { SearchIssueSchema, TransitionsSchema } from './jira-schemas';

/** Marks every write Black Box makes, so its own changes are recognizable in history and never undone as an agent's. */
export const REVERT_HISTORY_TYPE = 'blackbox:revert';

const PRECHECK_FIELDS = 'summary,created,project,status,priority,assignee,reporter,duedate,labels,components,fixVersions,versions';

/** What happened to one operation. */
export type OperationOutcome = 'applied' | 'skipped' | 'failed';

/** The outcome of one operation, with an explanation a person can read. */
export interface OperationResult {
    outcome: OperationOutcome;
    detail: string;
}

const describeFailure = (error: unknown): string => {
    if (error instanceof JiraRequestError) {
        return error.status === 404 ? 'The work item or comment no longer exists.' : `Jira refused the change (${String(error.status)}).`;
    }

    return error instanceof Error ? error.message : String(error);
};

const readCurrent = async (issueId: string, numericFieldIds: ReadonlySet<string>) => {
    const fieldList = [PRECHECK_FIELDS, ...numericFieldIds].join(',');
    const issue = await fetchJira(route`/rest/api/3/issue/${issueId}?fields=${fieldList}`, SearchIssueSchema);

    return readLiveFields(issue, numericFieldIds);
};

const historyMetadata = (revertId: string) => ({
    type: REVERT_HISTORY_TYPE,
    description: 'Reverted by Black Box',
    extraData: { revertId },
});

const applySetField = async (
    operation: Extract<RevertOperation, { kind: 'set-field' }>,
    revertId: string,
    numericFieldIds: ReadonlySet<string>,
): Promise<OperationResult> => {
    const currentFields = operation.usesWikiMarkup
        ? (await readWikiFields([operation.issueId], 'app')).get(operation.issueId)
        : await readCurrent(operation.issueId, numericFieldIds);
    const current = currentFields?.get(operation.fieldId);
    const currentRaw = current?.kind === 'scalar' ? current.raw : null;

    if (currentRaw === operation.restoredRaw) {
        return { outcome: 'skipped', detail: 'Already back to its earlier value.' };
    }

    if (currentRaw !== operation.expectedRaw) {
        return { outcome: 'skipped', detail: 'Someone changed it while the revert was running. Their value is kept.' };
    }

    const body = { fields: { [operation.fieldId]: operation.payload }, historyMetadata: historyMetadata(revertId) };
    const path = operation.usesWikiMarkup
        ? route`/rest/api/2/issue/${operation.issueId}?notifyUsers=false`
        : route`/rest/api/3/issue/${operation.issueId}?notifyUsers=false`;

    await requestJira(path, null, { method: 'PUT', body });

    const restored = operation.usesWikiMarkup ? 'its earlier text' : (operation.restoredDisplay ?? 'empty');

    return { outcome: 'applied', detail: `Restored to ${restored}.` };
};

const applyUpdateSet = async (
    operation: Extract<RevertOperation, { kind: 'update-set' }>,
    revertId: string,
    numericFieldIds: ReadonlySet<string>,
): Promise<OperationResult> => {
    const current = (await readCurrent(operation.issueId, numericFieldIds)).get(operation.fieldId);
    const members = new Set(current?.kind === 'set' ? current.members : []);
    const removals = operation.removeOperations.filter((_entry, index) => {
        const member = operation.removeMembers[index];

        return member !== undefined && members.has(member);
    });
    const additions = operation.addOperations.filter((_entry, index) => {
        const member = operation.addMembers[index];

        return member !== undefined && !members.has(member);
    });

    if (removals.length === 0 && additions.length === 0) {
        return { outcome: 'skipped', detail: `${operation.fieldName} already matches.` };
    }

    await requestJira(route`/rest/api/3/issue/${operation.issueId}?notifyUsers=false`, null, {
        method: 'PUT',
        body: {
            update: {
                [operation.fieldId]: [...removals.map((entry) => ({ remove: entry })), ...additions.map((entry) => ({ add: entry }))],
            },
            historyMetadata: historyMetadata(revertId),
        },
    });

    const parts = [
        ...(operation.removeMembers.length > 0 ? [`removed ${operation.removeMembers.join(', ')}`] : []),
        ...(operation.addMembers.length > 0 ? [`put back ${operation.addMembers.join(', ')}`] : []),
    ];

    return { outcome: 'applied', detail: `${parts.join('; ')}.`.replace(/^./, (first) => first.toUpperCase()) };
};

const applyTransition = async (
    operation: Extract<RevertOperation, { kind: 'transition' }>,
    revertId: string,
    numericFieldIds: ReadonlySet<string>,
): Promise<OperationResult> => {
    const current = (await readCurrent(operation.issueId, numericFieldIds)).get('status');
    const currentStatusId = current?.kind === 'scalar' ? current.raw : null;

    if (currentStatusId === operation.targetStatusId) {
        return { outcome: 'skipped', detail: `Already in ${operation.targetStatusName}.` };
    }

    if (currentStatusId !== operation.expectedStatusId) {
        return { outcome: 'skipped', detail: 'The status moved while the revert was running. It is left where it is.' };
    }

    const available = await fetchJira(route`/rest/api/3/issue/${operation.issueId}/transitions`, TransitionsSchema);
    const transition = available.transitions.find((candidate) => candidate.to.id === operation.targetStatusId);

    if (transition === undefined) {
        return {
            outcome: 'failed',
            detail: `The workflow has no transition from ${operation.replacedStatusName ?? 'its status'} back to ${operation.targetStatusName}.`,
        };
    }

    await requestJira(route`/rest/api/3/issue/${operation.issueId}/transitions`, null, {
        method: 'POST',
        body: { transition: { id: transition.id }, historyMetadata: historyMetadata(revertId) },
    });

    return { outcome: 'applied', detail: `Moved back to ${operation.targetStatusName}.` };
};

/** Applies one revert operation after re-reading the work item, so a change made after planning is never overwritten. */
export const applyOperation = async (
    operation: RevertOperation,
    revertId: string,
    numericFieldIds: ReadonlySet<string>,
): Promise<OperationResult> => {
    try {
        switch (operation.kind) {
            case 'set-field':
                return await applySetField(operation, revertId, numericFieldIds);
            case 'update-set':
                return await applyUpdateSet(operation, revertId, numericFieldIds);
            case 'transition':
                return await applyTransition(operation, revertId, numericFieldIds);
            case 'delete-comment':
                await requestJira(route`/rest/api/3/issue/${operation.issueId}/comment/${operation.commentId}`, null, { method: 'DELETE' });

                return { outcome: 'applied', detail: 'Comment the agent wrote was deleted.' };
            case 'delete-issue':
                await requestJira(route`/rest/api/3/issue/${operation.issueId}?deleteSubtasks=false`, null, { method: 'DELETE' });

                return { outcome: 'applied', detail: 'Work item the agent created was deleted.' };
        }
    } catch (error: unknown) {
        return { outcome: 'failed', detail: describeFailure(error) };
    }
};
