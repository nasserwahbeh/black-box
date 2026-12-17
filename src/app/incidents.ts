import type { ActorView, ChangeView, IncidentView, OverviewView, PlannedOperationView, RevertPlanView, SkippedView } from '../contract';
import { traceCascade } from '../domain/cascade';
import { planRevert, type RevertOperation, type RevertPlan } from '../domain/revert-plan';
import { classifyActor, detectSessions, locateSession } from '../domain/sessions';
import type { Actor, ChangeRecord, Incident, Session } from '../domain/types';
import { loadSiteActivity, type SiteActivity } from '../infra/activity-source';
import { checkIssuePermissions, type IssuePermission } from '../infra/permissions';
import { logger } from '../infra/logger';
import { getSiteConfig, type SiteConfig } from '../infra/site-config';
import { CASCADE_POLICY, DEFAULT_LOOKBACK_HOURS, MAX_LOOKBACK_HOURS, MAX_OPERATIONS_PER_REVERT, SESSION_POLICY } from './policies';

const HOUR_MS = 60 * 60 * 1000;

const INCIDENT_ID_PATTERN = /^(.+)@(\d{13})$/;

const DERIVED_FIELD_NAMES: ReadonlySet<string> = new Set(['resolution', 'resolutiondate', 'Rank', 'statuscategorychangedate', 'WorklogId']);

const WRITE_PERMISSIONS: Record<RevertOperation['kind'], IssuePermission> = {
    'set-field': 'EDIT_ISSUES',
    'update-set': 'EDIT_ISSUES',
    transition: 'TRANSITION_ISSUES',
    'delete-comment': 'DELETE_ALL_COMMENTS',
    'delete-issue': 'DELETE_ISSUES',
};

/** Who is asking, and which part of the site they want to look at. */
export interface ViewerScope {
    accountId: string;
    projectKeys: readonly string[];
    issueKeys: readonly string[];
}

/** An incident id names the actor and the start of the burst, so it can be found again in a fresh read. */
export const parseIncidentId = (incidentId: string): { accountId: string; startedAt: number } | null => {
    const match = INCIDENT_ID_PATTERN.exec(incidentId);
    const accountId = match?.[1];
    const startedAt = match?.[2];

    return accountId === undefined || startedAt === undefined ? null : { accountId, startedAt: Number(startedAt) };
};

const toActorView = (actor: Actor): ActorView => ({
    accountId: actor.accountId,
    displayName: actor.displayName,
    isApp: actor.accountType === 'app',
});

const isDerived = (record: ChangeRecord): boolean => {
    return record.transition !== null && DERIVED_FIELD_NAMES.has(record.transition.fieldName);
};

const describeChange = (record: ChangeRecord, config: SiteConfig): Pick<ChangeView, 'fieldName' | 'fromText' | 'toText'> => {
    if (record.kind === 'issue-created') {
        return { fieldName: 'Work item created', fromText: null, toText: null };
    }

    if (record.kind === 'comment-created') {
        return { fieldName: 'Comment added', fromText: null, toText: null };
    }

    const transition = record.transition;
    const fieldName = transition === null ? 'Change' : (config.fieldNames.get(transition.fieldId) ?? transition.fieldName);

    return { fieldName, fromText: transition?.fromText ?? transition?.from ?? null, toText: transition?.toText ?? transition?.to ?? null };
};

const buildIncidentView = (incident: Incident, activity: SiteActivity, config: SiteConfig): IncidentView => {
    const recordsById = new Map(activity.records.map((record) => [record.id, record]));
    const causeOf = new Map(incident.links.map((link) => [link.effectId, link]));
    const taintedIds = new Set([...incident.session.changeIds, ...incident.cascadeIds]);

    const changes = [...taintedIds]
        .flatMap((id) => {
            const record = recordsById.get(id);

            return record === undefined || isDerived(record) ? [] : [record];
        })
        .sort((left, right) => left.occurredAt - right.occurredAt)
        .map((record): ChangeView => {
            const link = causeOf.get(record.id);

            return {
                id: record.id,
                issueId: record.issueId,
                issueKey: record.issueKey,
                kind: record.kind,
                ...describeChange(record, config),
                occurredAt: record.occurredAt,
                actor: toActorView(record.actor),
                origin: link === undefined ? 'agent' : 'cascade',
                causeId: link?.causeId ?? null,
                lagMs: link?.lagMs ?? null,
            };
        });

    const touchedIssueIds = new Set(changes.map((change) => change.issueId));
    const laterEditors = activity.records.filter((record) => {
        return (
            touchedIssueIds.has(record.issueId) &&
            record.occurredAt > incident.session.startedAt &&
            !taintedIds.has(record.id) &&
            classifyActor(record.actor, config.accounts) === 'person' &&
            record.actor.accountId !== incident.session.actor.accountId
        );
    });

    return {
        id: incident.session.id,
        actor: toActorView(incident.session.actor),
        startedAt: incident.session.startedAt,
        endedAt: Math.max(incident.session.endedAt, ...changes.map((change) => change.occurredAt)),
        confidence: incident.session.confidence,
        reason: incident.session.reason,
        peakChangesPerMinute: incident.session.peakChangesPerMinute,
        issues: [...touchedIssueIds].flatMap((issueId) => {
            const issue = activity.issues.get(issueId);

            return issue === undefined ? [] : [{ id: issue.id, key: issue.key, summary: issue.summary }];
        }),
        agentChangeCount: changes.filter((change) => change.origin === 'agent').length,
        cascadeChangeCount: changes.filter((change) => change.origin === 'cascade').length,
        changes,
        laterEditors: [...new Map(laterEditors.map((record) => [record.actor.accountId, toActorView(record.actor)])).values()],
        revertedAt: null,
    };
};

const loadVisibleActivity = async (viewer: ViewerScope, sinceMs: number, config: SiteConfig): Promise<SiteActivity> => {
    return loadSiteActivity({
        sinceMs,
        projectKeys: viewer.projectKeys,
        issueKeys: viewer.issueKeys,
        numericFieldIds: config.numericFieldIds,
        identity: 'user',
    });
};

const toIncidents = (sessions: readonly Session[], activity: SiteActivity, config: SiteConfig): Incident[] => {
    return sessions.map((session) => traceCascade(session, activity.records, config.accounts, activity.related, CASCADE_POLICY));
};

/** Lists the agent sessions of the last hours that the viewer can see, newest first. */
export const getOverview = async (viewer: ViewerScope, requestedHours: number): Promise<OverviewView> => {
    const startedAt = Date.now();
    const windowHours = Math.min(Math.max(1, Math.round(requestedHours || DEFAULT_LOOKBACK_HOURS)), MAX_LOOKBACK_HOURS);
    const config = await getSiteConfig();
    const activity = await loadVisibleActivity(viewer, Date.now() - windowHours * HOUR_MS, config);
    const sessions = detectSessions(activity.records, config.accounts, SESSION_POLICY);
    const agentSessions = sessions.filter((session) => session.confidence !== 'unlikely');

    logger.info('overview.built', { windowHours, sessionCount: sessions.length, totalMs: Date.now() - startedAt });

    return {
        windowHours,
        scannedIssueCount: activity.issues.size,
        isTruncated: activity.isTruncated,
        incidents: toIncidents(agentSessions, activity, config).map((incident) => buildIncidentView(incident, activity, config)),
        humanSessionCount: sessions.length - agentSessions.length,
        generatedAt: Date.now(),
    };
};

/** Lists every session, agent or not, that touched one work item in the last week. */
export const getIssueIncidents = async (viewer: ViewerScope, issueId: string): Promise<IncidentView[]> => {
    const config = await getSiteConfig();
    const activity = await loadVisibleActivity({ ...viewer, issueKeys: [] }, Date.now() - MAX_LOOKBACK_HOURS * HOUR_MS, config);
    const sessions = detectSessions(activity.records, config.accounts, SESSION_POLICY).filter(
        (session) => session.confidence !== 'unlikely',
    );

    return toIncidents(sessions, activity, config)
        .map((incident) => buildIncidentView(incident, activity, config))
        .filter((incident) => incident.changes.some((change) => change.issueId === issueId));
};

const findIncident = (incidentId: string, startedAt: number, activity: SiteActivity, config: SiteConfig): Incident | null => {
    const session = locateSession(activity.records, incidentId, startedAt, config.accounts, SESSION_POLICY);

    return session === null ? null : traceCascade(session, activity.records, config.accounts, activity.related, CASCADE_POLICY);
};

/** Changelog field names are lower case for system fields (priority); people expect Priority. */
const toDisplayFieldName = (fieldName: string): string => fieldName.charAt(0).toUpperCase() + fieldName.slice(1);

const describeOperation = (operation: RevertOperation): PlannedOperationView => {
    const base = {
        issueKey: operation.issueKey,
        issueId: operation.issueId,
        kind: operation.kind,
        sourceChangeIds: operation.sourceChangeIds,
    };

    switch (operation.kind) {
        case 'set-field':
            return {
                ...base,
                fieldName: toDisplayFieldName(operation.fieldName),
                currentText: operation.replacedDisplay,
                restoredText: operation.restoredDisplay,
            };
        case 'update-set':
            return {
                ...base,
                fieldName: toDisplayFieldName(operation.fieldName),
                currentText: operation.removeMembers.length > 0 ? operation.removeMembers.join(', ') : null,
                restoredText: [
                    ...(operation.removeMembers.length > 0 ? ['removed'] : []),
                    ...(operation.addMembers.length > 0 ? [`put back ${operation.addMembers.join(', ')}`] : []),
                ].join('; '),
            };
        case 'transition':
            return { ...base, fieldName: 'Status', currentText: operation.replacedStatusName, restoredText: operation.targetStatusName };
        case 'delete-comment':
            return { ...base, fieldName: 'Comment', currentText: 'added by the agent', restoredText: 'deleted' };
        case 'delete-issue':
            return { ...base, fieldName: 'Work item', currentText: 'created by the agent', restoredText: 'deleted' };
    }
};

/** A plan restricted to what the viewer may change, with everything else explained. */
export interface AuthorizedPlan {
    plan: RevertPlan;
    view: RevertPlanView;
}

/**
 * Plans the revert of one incident for one person. Always rebuilt from a fresh read of Jira, so a plan
 * shown in the UI and the plan that runs are computed the same way and never trusted from the client.
 */
export const planIncidentRevert = async (
    viewer: ViewerScope,
    incidentId: string,
    shouldDeleteCreatedIssues: boolean,
): Promise<AuthorizedPlan | null> => {
    const parsed = parseIncidentId(incidentId);

    if (parsed === null) {
        return null;
    }

    const config = await getSiteConfig();
    const activity = await loadVisibleActivity({ ...viewer, issueKeys: [] }, parsed.startedAt - SESSION_POLICY.maxGapMs, config);
    const incident = findIncident(incidentId, parsed.startedAt, activity, config);

    if (incident === null) {
        return null;
    }

    const rawPlan = planRevert({
        incident,
        records: activity.records,
        live: activity.live,
        accounts: config.accounts,
        numericFieldIds: config.numericFieldIds,
        shouldDeleteCreatedIssues,
        heldBackDisplayMs: SESSION_POLICY.maxGapMs,
    });

    const grants = await checkIssuePermissions(
        rawPlan.operations.map((operation) => operation.issueId),
        [...new Set(Object.values(WRITE_PERMISSIONS))],
    );

    const isAllowed = (operation: RevertOperation): boolean =>
        grants.get(WRITE_PERMISSIONS[operation.kind])?.has(operation.issueId) ?? false;
    const denied = rawPlan.operations.filter((operation) => !isAllowed(operation));
    const plan: RevertPlan = { ...rawPlan, operations: rawPlan.operations.filter(isAllowed) };

    const skipped: SkippedView[] = [
        ...plan.skipped.map((skip) => ({ ...skip, blockingActor: skip.blockingActor === null ? null : toActorView(skip.blockingActor) })),
        ...denied.map((operation): SkippedView => ({
            issueKey: operation.issueKey,
            fieldName: describeOperation(operation).fieldName,
            reason: 'no-permission',
            detail: `You do not have the Jira permission to make this change on ${operation.issueKey}.`,
            blockingActor: null,
            blockingAt: null,
            sourceChangeIds: operation.sourceChangeIds,
        })),
    ]
        .filter((skip) => !DERIVED_FIELD_NAMES.has(skip.fieldName))
        .map((skip) => ({ ...skip, fieldName: toDisplayFieldName(skip.fieldName) }));

    return {
        plan,
        view: {
            incidentId,
            operations: plan.operations.map(describeOperation),
            skipped,
            isOverLimit: plan.operations.length > MAX_OPERATIONS_PER_REVERT,
            shouldDeleteCreatedIssues,
        },
    };
};
