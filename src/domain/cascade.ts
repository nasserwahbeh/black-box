import { classifyActor, type KnownAccounts } from './sessions';
import type { CausalLink, ChangeRecord, Incident, Session } from './types';

/** How far back automation is allowed to reach for the change that set it off. Supplied by the caller. */
export interface CascadePolicy {
    reactionWindowMs: number;
}

/** Work items that automation may touch in reaction to each other: parents, subtasks and linked items, by issue id. */
export type RelatedIssues = ReadonlyMap<string, ReadonlySet<string>>;

interface Attribution {
    taintedIds: ReadonlySet<string>;
    links: CausalLink[];
}

const findCause = (
    effect: ChangeRecord,
    tainted: readonly ChangeRecord[],
    related: RelatedIssues,
    policy: CascadePolicy,
): ChangeRecord | undefined => {
    const reachableIssueIds = new Set([effect.issueId, ...(related.get(effect.issueId) ?? [])]);

    return tainted.findLast((candidate) => {
        const lagMs = effect.occurredAt - candidate.occurredAt;

        return reachableIssueIds.has(candidate.issueId) && lagMs >= 0 && lagMs <= policy.reactionWindowMs;
    });
};

/**
 * Follows every automation change that happened after the session and links it to the session change,
 * or the earlier automation change, that most plausibly triggered it. Automation reacting to automation
 * is followed transitively, so a whole rule chain is attributed to the session that started it.
 */
export const traceCascade = (
    session: Session,
    records: readonly ChangeRecord[],
    accounts: KnownAccounts,
    related: RelatedIssues,
    policy: CascadePolicy,
): Incident => {
    const sessionIds = new Set(session.changeIds);

    const chronological = [...records]
        .filter((record) => record.occurredAt >= session.startedAt)
        .sort((left, right) => left.occurredAt - right.occurredAt || left.id.localeCompare(right.id));

    const attribution = chronological.reduce<Attribution & { taintedRecords: ChangeRecord[] }>(
        (state, record) => {
            if (sessionIds.has(record.id)) {
                return {
                    taintedIds: new Set([...state.taintedIds, record.id]),
                    taintedRecords: [...state.taintedRecords, record],
                    links: state.links,
                };
            }

            if (classifyActor(record.actor, accounts) !== 'automation') {
                return state;
            }

            const cause = findCause(record, state.taintedRecords, related, policy);

            if (cause === undefined) {
                return state;
            }

            return {
                taintedIds: new Set([...state.taintedIds, record.id]),
                taintedRecords: [...state.taintedRecords, record],
                links: [...state.links, { causeId: cause.id, effectId: record.id, lagMs: record.occurredAt - cause.occurredAt }],
            };
        },
        { taintedIds: new Set(), taintedRecords: [], links: [] },
    );

    return {
        session,
        cascadeIds: attribution.links.map((link) => link.effectId),
        links: attribution.links,
    };
};
