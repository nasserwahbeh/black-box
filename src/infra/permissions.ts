import { route } from '@forge/api';
import { z } from 'zod';

import { fetchJira } from './jira-client';

const ISSUES_PER_CHECK = 1000;

const PermissionCheckSchema = z.object({
    projectPermissions: z.array(z.object({ permission: z.string(), issues: z.array(z.number()).optional() })).optional(),
});

/** Jira permission keys Black Box checks before changing a work item on someone's behalf. */
export type IssuePermission = 'EDIT_ISSUES' | 'TRANSITION_ISSUES' | 'DELETE_ISSUES' | 'DELETE_ALL_COMMENTS';

/** For each permission, the ids of the work items the person holds it on. */
export type PermissionGrants = ReadonlyMap<IssuePermission, ReadonlySet<string>>;

const checkBatch = async (issueIds: readonly string[], permissions: readonly IssuePermission[]): Promise<[IssuePermission, string][]> => {
    const response = await fetchJira(
        route`/rest/api/3/permissions/check`,
        PermissionCheckSchema,
        { method: 'POST', body: { projectPermissions: [{ issues: issueIds.map(Number), permissions }] } },
        'user',
    );

    return (response.projectPermissions ?? []).flatMap((grant) => {
        const permission = permissions.find((candidate) => candidate === grant.permission);

        return permission === undefined
            ? []
            : (grant.issues ?? []).map((issueId): [IssuePermission, string] => [permission, String(issueId)]);
    });
};

/**
 * Asks Jira, as the signed-in person, which of the given work items they may change. Reverts are written
 * by the app, so this is what stops Black Box from changing anything the person could not change themselves.
 */
export const checkIssuePermissions = async (
    issueIds: readonly string[],
    permissions: readonly IssuePermission[],
): Promise<PermissionGrants> => {
    const uniqueIds = [...new Set(issueIds)].filter((issueId) => /^\d+$/.test(issueId));
    const batches = Array.from({ length: Math.ceil(uniqueIds.length / ISSUES_PER_CHECK) }, (_unused, index) => {
        return uniqueIds.slice(index * ISSUES_PER_CHECK, (index + 1) * ISSUES_PER_CHECK);
    });

    const grants = (await Promise.all(batches.map((batch) => checkBatch(batch, permissions)))).flat();
    const grouped = Map.groupBy(grants, ([permission]) => permission);

    return new Map(permissions.map((permission) => [permission, new Set((grouped.get(permission) ?? []).map(([, issueId]) => issueId))]));
};
