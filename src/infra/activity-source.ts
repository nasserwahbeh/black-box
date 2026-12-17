import { route } from '@forge/api';
import { z } from 'zod';

import type { RelatedIssues } from '../domain/cascade';
import type { LiveState, LiveValue } from '../domain/revert-plan';
import type { AccountType, Actor, ChangeRecord } from '../domain/types';
import { fetchJira, type JiraIdentity } from './jira-client';
import { logger } from './logger';
import { BulkChangelogResponseSchema, SearchResponseSchema, type ChangeHistory, type JiraUser, type SearchIssue } from './jira-schemas';

const MAX_SCAN_ISSUES = 500;

const SEARCH_PAGE_SIZE = 100;

const CHANGELOG_BATCH_SIZE = 100;

const BASE_FIELDS = [
    'summary',
    'created',
    'creator',
    'project',
    'status',
    'priority',
    'assignee',
    'reporter',
    'duedate',
    'labels',
    'components',
    'fixVersions',
    'versions',
    'parent',
    'subtasks',
    'issuelinks',
    'comment',
];

const WIKI_FIELD_IDS = ['description', 'environment'] as const;

const WikiSearchResponseSchema = z.object({
    issues: z.array(
        z.object({ id: z.string(), fields: z.object({ description: z.string().nullish(), environment: z.string().nullish() }) }),
    ),
});

const PROJECT_KEY_PATTERN = /^[A-Z][A-Z0-9_]{0,49}$/;

const ISSUE_KEY_PATTERN = /^[A-Z][A-Z0-9_]{0,49}-\d+$/;

const UNKNOWN_ACTOR: Actor = { accountId: 'unknown', displayName: 'Unknown', accountType: 'unknown' };

/** What to read: a time window, and optionally only some projects or work items. */
export interface ActivityScope {
    sinceMs: number;
    projectKeys: readonly string[];
    issueKeys: readonly string[];
    numericFieldIds: ReadonlySet<string>;
    /** Reads run as the signed-in person, so Jira itself limits them to what that person may see. */
    identity: JiraIdentity;
}

/** A work item's identity and title, for display. */
export interface IssueSummary {
    id: string;
    key: string;
    summary: string;
    projectKey: string;
}

/** Everything Black Box knows about a window of time, rebuilt from Jira's own records. */
export interface SiteActivity {
    records: ChangeRecord[];
    live: LiveState;
    related: RelatedIssues;
    issues: ReadonlyMap<string, IssueSummary>;
    isTruncated: boolean;
}

/** Jira timestamps come as epoch milliseconds or as ISO text with `+0000` offsets, which not every parser accepts. */
export const parseJiraTime = (value: string | number): number => {
    if (typeof value === 'number') {
        return value;
    }

    return Date.parse(value.replace(/([+-]\d{2})(\d{2})$/, '$1:$2'));
};

const toAccountType = (value: string | undefined): AccountType => {
    return value === 'atlassian' || value === 'app' || value === 'customer' ? value : 'unknown';
};

const toActor = (user: JiraUser | null | undefined): Actor => {
    if (user === null || user === undefined) {
        return UNKNOWN_ACTOR;
    }

    return { accountId: user.accountId, displayName: user.displayName ?? user.accountId, accountType: toAccountType(user.accountType) };
};

const buildJql = (scope: ActivityScope): string => {
    const minutes = Math.max(1, Math.ceil((Date.now() - scope.sinceMs) / 60_000));
    const projects = scope.projectKeys.filter((key) => PROJECT_KEY_PATTERN.test(key));
    const issues = scope.issueKeys.filter((key) => ISSUE_KEY_PATTERN.test(key));

    const clauses = [
        `updated >= -${String(minutes)}m`,
        ...(projects.length > 0 ? [`project in (${projects.join(', ')})`] : []),
        ...(issues.length > 0 ? [`key in (${issues.join(', ')})`] : []),
    ];

    return `${clauses.join(' AND ')} ORDER BY updated DESC`;
};

const searchIssues = async (
    scope: ActivityScope,
    collected: SearchIssue[] = [],
    pageToken: string | null = null,
): Promise<{ issues: SearchIssue[]; isTruncated: boolean }> => {
    const page = await fetchJira(
        route`/rest/api/3/search/jql`,
        SearchResponseSchema,
        {
            method: 'POST',
            body: {
                jql: buildJql(scope),
                maxResults: SEARCH_PAGE_SIZE,
                fields: [...BASE_FIELDS, ...scope.numericFieldIds],
                ...(pageToken === null ? {} : { nextPageToken: pageToken }),
            },
        },
        scope.identity,
    );

    const issues = [...collected, ...page.issues];
    const nextToken = page.nextPageToken ?? null;

    if (nextToken === null) {
        return { issues, isTruncated: false };
    }

    if (issues.length >= MAX_SCAN_ISSUES) {
        return { issues: issues.slice(0, MAX_SCAN_ISSUES), isTruncated: true };
    }

    return searchIssues(scope, issues, nextToken);
};

const fetchChangelogBatch = async (
    issueIds: readonly string[],
    identity: JiraIdentity,
    pageToken: string | null = null,
): Promise<Map<string, ChangeHistory[]>> => {
    const page = await fetchJira(
        route`/rest/api/3/changelog/bulkfetch`,
        BulkChangelogResponseSchema,
        {
            method: 'POST',
            body: { issueIdsOrKeys: issueIds, maxResults: 10_000, ...(pageToken === null ? {} : { nextPageToken: pageToken }) },
        },
        identity,
    );

    const histories = new Map(page.issueChangeLogs.map((log) => [log.issueId, log.changeHistories]));

    if (page.nextPageToken === null || page.nextPageToken === undefined) {
        return histories;
    }

    const rest = await fetchChangelogBatch(issueIds, identity, page.nextPageToken);

    return new Map([
        ...histories,
        ...[...rest].map(([issueId, more]): [string, ChangeHistory[]] => [issueId, [...(histories.get(issueId) ?? []), ...more]]),
    ]);
};

const fetchChangelogs = async (issueIds: readonly string[], identity: JiraIdentity): Promise<Map<string, ChangeHistory[]>> => {
    const batches = Array.from({ length: Math.ceil(issueIds.length / CHANGELOG_BATCH_SIZE) }, (_unused, index) => {
        return issueIds.slice(index * CHANGELOG_BATCH_SIZE, (index + 1) * CHANGELOG_BATCH_SIZE);
    });

    const results = await Promise.all(batches.map((batch) => fetchChangelogBatch(batch, identity)));

    return new Map(results.flatMap((result) => [...result]));
};

const toFieldRecords = (issue: SearchIssue, histories: readonly ChangeHistory[], sinceMs: number): ChangeRecord[] => {
    return histories
        .filter((history) => parseJiraTime(history.created) >= sinceMs)
        .flatMap((history) => {
            return history.items.map((item, index): ChangeRecord => ({
                id: `${issue.id}:${history.id}:${String(index)}`,
                kind: 'field',
                issueId: issue.id,
                issueKey: issue.key,
                projectKey: issue.fields.project.key,
                actor: toActor(history.author),
                occurredAt: parseJiraTime(history.created),
                transition: {
                    fieldId: item.fieldId ?? item.field,
                    fieldName: item.field,
                    from: item.from,
                    fromText: item.fromText,
                    to: item.to,
                    toText: item.toText,
                },
                commentId: null,
            }));
        });
};

const toCreationRecords = (issue: SearchIssue, sinceMs: number): ChangeRecord[] => {
    const base = { issueId: issue.id, issueKey: issue.key, projectKey: issue.fields.project.key, transition: null };
    const createdAt = parseJiraTime(issue.fields.created);

    const creation: ChangeRecord[] =
        createdAt >= sinceMs
            ? [
                  {
                      ...base,
                      id: `${issue.id}:created`,
                      kind: 'issue-created',
                      actor: toActor(issue.fields.creator),
                      occurredAt: createdAt,
                      commentId: null,
                  },
              ]
            : [];

    const comments = (issue.fields.comment?.comments ?? [])
        .filter((comment) => parseJiraTime(comment.created) >= sinceMs)
        .map((comment): ChangeRecord => ({
            ...base,
            id: `${issue.id}:comment:${comment.id}`,
            kind: 'comment-created',
            actor: toActor(comment.author),
            occurredAt: parseJiraTime(comment.created),
            commentId: comment.id,
        }));

    return [...creation, ...comments];
};

const readNumericField = (raw: unknown): LiveValue => {
    return { kind: 'scalar', raw: typeof raw === 'number' ? String(raw) : null };
};

/** Normalizes a work item's current fields to the id form Jira's changelog uses, so the planner can compare them. */
export const readLiveFields = (issue: SearchIssue, numericFieldIds: ReadonlySet<string>): Map<string, LiveValue> => {
    const fields = issue.fields;
    const scalar = (raw: string | null | undefined): LiveValue => ({ kind: 'scalar', raw: raw ?? null });
    const members = (refs: readonly { id: string }[] | null | undefined): LiveValue => ({
        kind: 'set',
        members: (refs ?? []).map((ref) => ref.id),
    });

    const builtIn: [string, LiveValue][] = [
        ['summary', scalar(fields.summary)],
        ['status', scalar(fields.status?.id)],
        ['priority', scalar(fields.priority?.id)],
        ['assignee', scalar(fields.assignee?.accountId)],
        ['reporter', scalar(fields.reporter?.accountId)],
        ['duedate', scalar(fields.duedate)],
        ['labels', { kind: 'set', members: fields.labels ?? [] }],
        ['components', members(fields.components)],
        ['fixVersions', members(fields.fixVersions)],
        ['versions', members(fields.versions)],
    ];

    const numeric = [...numericFieldIds].map((fieldId): [string, LiveValue] => [fieldId, readNumericField(fields[fieldId])]);

    return new Map([...builtIn, ...numeric]);
};

const collectRelations = (issues: readonly SearchIssue[]): RelatedIssues => {
    const pairs = issues.flatMap((issue) => {
        const neighbours = [
            ...(issue.fields.parent ? [issue.fields.parent.id] : []),
            ...(issue.fields.subtasks ?? []).map((subtask) => subtask.id),
            ...(issue.fields.issuelinks ?? []).flatMap((link) =>
                [link.inwardIssue?.id, link.outwardIssue?.id].filter((id): id is string => id !== undefined),
            ),
        ];

        return neighbours.flatMap((neighbour): [string, string][] => [
            [issue.id, neighbour],
            [neighbour, issue.id],
        ]);
    });

    const grouped = Map.groupBy(pairs, ([from]) => from);

    return new Map([...grouped].map(([issueId, edges]) => [issueId, new Set(edges.map(([, neighbour]) => neighbour))]));
};

/**
 * Reads rich-text fields in wiki markup, the form Jira's changelog records them in, so the planner can
 * compare a description with the value an agent left behind.
 */
export const readWikiFields = async (
    candidateIds: readonly string[],
    identity: JiraIdentity,
): Promise<Map<string, Map<string, LiveValue>>> => {
    const issueIds = candidateIds.filter((issueId) => /^\d+$/.test(issueId));

    if (issueIds.length === 0) {
        return new Map();
    }

    const page = await fetchJira(
        route`/rest/api/2/search/jql`,
        WikiSearchResponseSchema,
        {
            method: 'POST',
            body: { jql: `id in (${issueIds.join(', ')})`, maxResults: issueIds.length, fields: WIKI_FIELD_IDS },
        },
        identity,
    );

    return new Map(
        page.issues.map((issue) => [
            issue.id,
            new Map(
                WIKI_FIELD_IDS.map((fieldId): [string, LiveValue] => [fieldId, { kind: 'scalar', raw: issue.fields[fieldId] ?? null }]),
            ),
        ]),
    );
};

/**
 * Rebuilds the record of a time window from Jira itself: the work items updated in it, every changelog entry,
 * every work item and comment created, and the current value of each field. Nothing is copied out of Jira.
 */
export const loadSiteActivity = async (scope: ActivityScope): Promise<SiteActivity> => {
    const startedAt = Date.now();
    const { issues, isTruncated } = await searchIssues(scope);
    const searchedAt = Date.now();
    const changelogs = await fetchChangelogs(
        issues.map((issue) => issue.id),
        scope.identity,
    );
    const changelogsAt = Date.now();

    const records = issues.flatMap((issue) => [
        ...toFieldRecords(issue, changelogs.get(issue.id) ?? [], scope.sinceMs),
        ...toCreationRecords(issue, scope.sinceMs),
    ]);

    const wikiIssueIds = [
        ...new Set(
            records
                .filter((record) => WIKI_FIELD_IDS.some((fieldId) => record.transition?.fieldId === fieldId))
                .map((record) => record.issueId),
        ),
    ];
    const wikiFields = await readWikiFields(wikiIssueIds, scope.identity);

    logger.info('activity.loaded', {
        issueCount: issues.length,
        recordCount: records.length,
        searchMs: searchedAt - startedAt,
        changelogMs: changelogsAt - searchedAt,
        wikiMs: Date.now() - changelogsAt,
    });

    return {
        records,
        live: new Map(
            issues.map((issue) => [
                issue.id,
                new Map([...readLiveFields(issue, scope.numericFieldIds), ...(wikiFields.get(issue.id) ?? [])]),
            ]),
        ),
        related: collectRelations(issues),
        issues: new Map(
            issues.map((issue) => [
                issue.id,
                { id: issue.id, key: issue.key, summary: issue.fields.summary ?? '', projectKey: issue.fields.project.key },
            ]),
        ),
        isTruncated,
    };
};
