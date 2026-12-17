import { classifyActor, type KnownAccounts } from './sessions';
import type { CausalLink, ChangeRecord, Incident, Session } from './types';

/** How far back automation is allowed to reach for the change that set it off. Supplied by the caller. */
export interface CascadePolicy {
    reactionWindowMs: number;
}

/** Work items that automation may touch in reaction to each other: parents, subtasks and linked items, by issue id. */
export type RelatedIssues = ReadonlyMap<string, ReadonlySet<string>>;

interface Attribution {
    causes: ChangeRecord[];
    clearedIds: ReadonlySet<string>;
    links: CausalLink[];
}

const findCause = (
    effect: ChangeRecord,
    causes: readonly ChangeRecord[],
    related: RelatedIssues,
    policy: CascadePolicy,
): ChangeRecord | undefined => {
    const reachableIssueIds = new Set([effect.issueId, ...(related.get(effect.issueId) ?? [])]);

    return causes.findLast((candidate) => {
        const lagMs = effect.occurredAt - candidate.occurredAt;

        return reachableIssueIds.has(candidate.issueId) && lagMs >= 0 && lagMs <= policy.reactionWindowMs;
    });
};

/**
 * Follows every automation change that happened after the session and links it to the session change,
 * or the earlier automation change, that most plausibly triggered it. Automation reacting to automation
 * is followed transitively, so a whole rule chain is attributed to the session that started it. Automation
 * whose most recent plausible cause is one of the person's own held-back changes is not attributed.
 */
export const traceCascade = (
    session: Session,
    records: readonly ChangeRecord[],
    accounts: KnownAccounts,
    related: RelatedIssues,
    policy: CascadePolicy,
): Incident => {
    const sessionIds = new Set(session.changeIds);
    const heldBackIds = new Set(session.heldBackIds);

    const chronological = [...records]
        .filter((record) => record.occurredAt >= session.startedAt || heldBackIds.has(record.id))
        .sort((left, right) => left.occurredAt - right.occurredAt || left.id.localeCompare(right.id));

    const attribution = chronological.reduce<Attribution>(
        (state, record) => {
            if (sessionIds.has(record.id)) {
                return { ...state, causes: [...state.causes, record] };
            }

            if (heldBackIds.has(record.id)) {
                return { ...state, causes: [...state.causes, record], clearedIds: new Set([...state.clearedIds, record.id]) };
            }

            if (classifyActor(record.actor, accounts) !== 'automation') {
                return state;
            }

            const cause = findCause(record, state.causes, related, policy);

            if (cause === undefined) {
                return state;
            }

            if (state.clearedIds.has(cause.id)) {
                return { ...state, causes: [...state.causes, record], clearedIds: new Set([...state.clearedIds, record.id]) };
            }

            return {
                ...state,
                causes: [...state.causes, record],
                links: [...state.links, { causeId: cause.id, effectId: record.id, lagMs: record.occurredAt - cause.occurredAt }],
            };
        },
        { causes: [], clearedIds: new Set(), links: [] },
    );

    return {
        session,
        cascadeIds: attribution.links.map((link) => link.effectId),
        links: attribution.links,
    };
};
