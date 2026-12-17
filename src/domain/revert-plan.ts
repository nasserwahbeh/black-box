import { findFieldStrategy, type FieldStrategy, type NumericFieldIds } from './fields';
import { classifyActor, type KnownAccounts } from './sessions';
import type { Actor, ChangeRecord, Incident, Session } from './types';

/** A field's value on the live work item, normalized to the id form Jira uses in changelogs. */
export type LiveValue = { kind: 'scalar'; raw: string | null } | { kind: 'set'; members: readonly string[] };

/** Live values keyed by issue id, then field id. A missing issue means it no longer exists. */
export type LiveState = ReadonlyMap<string, ReadonlyMap<string, LiveValue>>;

interface OperationTarget {
    issueId: string;
    issueKey: string;
    sourceChangeIds: string[];
}

/** One write Black Box will make. Each carries the state it expects to find, so it refuses to write over a change it never saw. */
export type RevertOperation =
    | (OperationTarget & {
          kind: 'set-field';
          fieldId: string;
          usesWikiMarkup: boolean;
          fieldName: string;
          payload: unknown;
          expectedRaw: string | null;
          restoredRaw: string | null;
          restoredDisplay: string | null;
          replacedDisplay: string | null;
      })
    | (OperationTarget & {
          kind: 'update-set';
          fieldId: string;
          fieldName: string;
          addOperations: unknown[];
          removeOperations: unknown[];
          addMembers: string[];
          removeMembers: string[];
      })
    | (OperationTarget & {
          kind: 'transition';
          expectedStatusId: string | null;
          targetStatusId: string;
          targetStatusName: string;
          replacedStatusName: string | null;
      })
    | (OperationTarget & { kind: 'delete-comment'; commentId: string })
    | (OperationTarget & { kind: 'delete-issue' });

/** Why a change was left alone. */
export type SkipReason = 'edited-after' | 'drifted' | 'unsupported' | 'already-restored' | 'issue-gone';

/** A change the plan deliberately does not undo, with the evidence for the decision. */
export interface SkippedChange {
    issueKey: string;
    fieldName: string;
    reason: SkipReason;
    detail: string;
    blockingActor: Actor | null;
    blockingAt: number | null;
    sourceChangeIds: string[];
}

/** Everything a revert will do and everything it will refuse to do. */
export interface RevertPlan {
    incidentId: string;
    operations: RevertOperation[];
    skipped: SkippedChange[];
}

/** Inputs for planning. `records` must hold every change on the affected work items since the session began. */
export interface PlanInput {
    incident: Incident;
    records: readonly ChangeRecord[];
    live: LiveState;
    accounts: KnownAccounts;
    numericFieldIds: NumericFieldIds;
    /** Whether work items the session created may be deleted. Off unless the person asks for it. */
    shouldDeleteCreatedIssues: boolean;
    /** How long after the session ended the person's own held-back changes are still listed as kept. */
    heldBackDisplayMs: number;
}

type FieldRecord = ChangeRecord & { transition: NonNullable<ChangeRecord['transition']> };

interface FieldHistory {
    issueId: string;
    issueKey: string;
    fieldId: string;
    fieldName: string;
    tainted: FieldRecord[];
    foreignAfter: FieldRecord[];
}

const hasTransition = (record: ChangeRecord): record is FieldRecord => {
    return record.kind === 'field' && record.transition !== null;
};

const describeActorEdit = (record: ChangeRecord, fieldName: string, session: Session): string => {
    if (!session.heldBackIds.includes(record.id)) {
        return `${record.actor.displayName} changed ${fieldName} after the agent. Their work is kept.`;
    }

    const action =
        record.kind === 'field' ? `changed ${fieldName}` : record.kind === 'comment-created' ? 'commented' : 'created this work item';
    const when = record.occurredAt < session.startedAt ? 'shortly before the agent started' : 'after a pause at the end of the agent run';

    return `${record.actor.displayName} ${action} ${when}. It looks like their own edit, so it is kept.`;
};

const buildFieldHistories = (input: PlanInput, taintedIds: ReadonlySet<string>): FieldHistory[] => {
    const fieldRecords = [...input.records]
        .filter(hasTransition)
        .sort((left, right) => left.occurredAt - right.occurredAt || left.id.localeCompare(right.id));

    const isForeign = (record: ChangeRecord): boolean => {
        return !taintedIds.has(record.id) && classifyActor(record.actor, input.accounts) !== 'blackbox';
    };

    const byField = Map.groupBy(fieldRecords, (record) => `${record.issueId}\u0000${record.transition.fieldId}`);

    return [...byField.values()].flatMap((history): FieldHistory[] => {
        const tainted = history.filter((record) => taintedIds.has(record.id));
        const first = tainted[0];

        if (first === undefined) {
            return [];
        }

        return [
            {
                issueId: first.issueId,
                issueKey: first.issueKey,
                fieldId: first.transition.fieldId,
                fieldName: first.transition.fieldName,
                tainted,
                foreignAfter: history.filter((record) => record.occurredAt >= first.occurredAt && isForeign(record)),
            },
        ];
    });
};

const skipFor = (history: FieldHistory, reason: SkipReason, detail: string, blocker: ChangeRecord | null): SkippedChange => {
    return {
        issueKey: history.issueKey,
        fieldName: history.fieldName,
        reason,
        detail,
        blockingActor: blocker?.actor ?? null,
        blockingAt: blocker?.occurredAt ?? null,
        sourceChangeIds: history.tainted.map((record) => record.id),
    };
};

const planScalar = (
    history: FieldHistory,
    strategy: Extract<FieldStrategy, { kind: 'scalar' | 'status' }>,
    live: LiveValue | undefined,
    session: Session,
): RevertOperation | SkippedChange => {
    const first = history.tainted[0];
    const last = history.tainted.at(-1);
    const blocker = history.foreignAfter[0];

    if (first === undefined || last === undefined) {
        throw new Error('A field history always holds at least one tainted change.');
    }

    if (blocker !== undefined) {
        return skipFor(history, 'edited-after', describeActorEdit(blocker, history.fieldName, session), blocker);
    }

    const liveRaw = live?.kind === 'scalar' ? live.raw : null;
    const targetRaw = strategy.kind === 'status' ? first.transition.from : (first.transition.from ?? first.transition.fromText);
    const expectedRaw = strategy.kind === 'status' ? last.transition.to : (last.transition.to ?? last.transition.toText);

    if (liveRaw === targetRaw) {
        return skipFor(history, 'already-restored', `${history.fieldName} already holds its earlier value.`, null);
    }

    if (liveRaw !== expectedRaw) {
        return skipFor(
            history,
            'drifted',
            `${history.fieldName} changed after the agent in a way Black Box did not record. It is left as it is.`,
            null,
        );
    }

    const target = {
        issueId: history.issueId,
        issueKey: history.issueKey,
        sourceChangeIds: history.tainted.map((record) => record.id),
    };

    if (strategy.kind === 'status') {
        if (first.transition.from === null) {
            return skipFor(history, 'unsupported', 'The earlier status is not recorded.', null);
        }

        return {
            ...target,
            kind: 'transition',
            expectedStatusId: last.transition.to,
            targetStatusId: first.transition.from,
            targetStatusName: first.transition.fromText ?? first.transition.from,
            replacedStatusName: last.transition.toText,
        };
    }

    return {
        ...target,
        kind: 'set-field',
        fieldId: history.fieldId,
        usesWikiMarkup: strategy.usesWikiMarkup,
        fieldName: history.fieldName,
        payload: strategy.toPayload(first.transition.from, first.transition.fromText),
        expectedRaw,
        restoredRaw: targetRaw,
        restoredDisplay: first.transition.fromText,
        replacedDisplay: last.transition.toText,
    };
};

const planSet = (
    history: FieldHistory,
    strategy: Extract<FieldStrategy, { kind: 'set' }>,
    live: LiveValue | undefined,
    session: Session,
): (RevertOperation | SkippedChange)[] => {
    const netChange = history.tainted.reduce(
        (net, record) => {
            const before = new Set(strategy.parseMembers(record.transition, 'from'));
            const after = new Set(strategy.parseMembers(record.transition, 'to'));
            const added = [...after].filter((member) => !before.has(member));
            const removed = [...before].filter((member) => !after.has(member));

            return {
                added: new Set([
                    ...[...net.added].filter((member) => !removed.includes(member)),
                    ...added.filter((member) => !net.removed.has(member)),
                ]),
                removed: new Set([
                    ...[...net.removed].filter((member) => !added.includes(member)),
                    ...removed.filter((member) => !net.added.has(member)),
                ]),
            };
        },
        { added: new Set<string>(), removed: new Set<string>() },
    );

    const foreignTouches = (member: string): ChangeRecord | undefined => {
        return history.foreignAfter.find((record) => {
            const before = strategy.parseMembers(record.transition, 'from');
            const after = strategy.parseMembers(record.transition, 'to');

            return before.includes(member) !== after.includes(member);
        });
    };

    const liveMembers = new Set(live?.kind === 'set' ? live.members : []);
    const blocked = [...netChange.added, ...netChange.removed].flatMap((member) => {
        const blocker = foreignTouches(member);

        return blocker === undefined ? [] : [{ member, blocker }];
    });
    const blockedMembers = new Set(blocked.map((entry) => entry.member));

    const removeMembers = [...netChange.added].filter((member) => !blockedMembers.has(member) && liveMembers.has(member));
    const addMembers = [...netChange.removed].filter((member) => !blockedMembers.has(member) && !liveMembers.has(member));

    const skipped = blocked.map(({ member, blocker }) => {
        return skipFor(
            { ...history, fieldName: `${history.fieldName} "${member}"` },
            'edited-after',
            describeActorEdit(blocker, `${history.fieldName} "${member}"`, session),
            blocker,
        );
    });

    if (removeMembers.length === 0 && addMembers.length === 0) {
        return skipped.length > 0 ? skipped : [skipFor(history, 'already-restored', `${history.fieldName} already matches.`, null)];
    }

    return [
        {
            kind: 'update-set',
            issueId: history.issueId,
            issueKey: history.issueKey,
            sourceChangeIds: history.tainted.map((record) => record.id),
            fieldId: history.fieldId,
            fieldName: history.fieldName,
            addOperations: addMembers.map(strategy.toOperation),
            removeOperations: removeMembers.map(strategy.toOperation),
            addMembers,
            removeMembers,
        },
        ...skipped,
    ];
};

const planCreations = (input: PlanInput, taintedIds: ReadonlySet<string>): (RevertOperation | SkippedChange)[] => {
    return input.records
        .filter((record) => taintedIds.has(record.id) && record.kind !== 'field')
        .flatMap((record): (RevertOperation | SkippedChange)[] => {
            const target = { issueId: record.issueId, issueKey: record.issueKey, sourceChangeIds: [record.id] };

            if (record.kind === 'comment-created' && record.commentId !== null) {
                return [{ ...target, kind: 'delete-comment', commentId: record.commentId }];
            }

            if (record.kind !== 'issue-created' || !input.shouldDeleteCreatedIssues) {
                return [];
            }

            const laterForeign = input.records.find((candidate) => {
                return (
                    candidate.issueId === record.issueId &&
                    candidate.occurredAt >= record.occurredAt &&
                    !taintedIds.has(candidate.id) &&
                    classifyActor(candidate.actor, input.accounts) !== 'blackbox'
                );
            });

            if (laterForeign !== undefined) {
                return [
                    {
                        issueKey: record.issueKey,
                        fieldName: 'Work item',
                        reason: 'edited-after',
                        detail: `${laterForeign.actor.displayName} worked on ${record.issueKey} after the agent created it, so it is kept.`,
                        blockingActor: laterForeign.actor,
                        blockingAt: laterForeign.occurredAt,
                        sourceChangeIds: [record.id],
                    },
                ];
            }

            return [{ ...target, kind: 'delete-issue' }];
        });
};

const explainHeldBack = (input: PlanInput, explained: readonly SkippedChange[], maxAt: number): SkippedChange[] => {
    const session = input.incident.session;
    const heldBackIds = new Set(session.heldBackIds);

    return input.records
        .filter((record) => heldBackIds.has(record.id) && record.occurredAt <= maxAt)
        .filter((record) => {
            return !explained.some(
                (skip) => skip.issueKey === record.issueKey && skip.blockingAt === record.occurredAt && skip.blockingActor !== null,
            );
        })
        .map((record): SkippedChange => {
            const fieldName = record.transition?.fieldName ?? (record.kind === 'comment-created' ? 'Comment' : 'Work item');

            return {
                issueKey: record.issueKey,
                fieldName,
                reason: 'edited-after',
                detail: describeActorEdit(record, fieldName, session),
                blockingActor: record.actor,
                blockingAt: record.occurredAt,
                sourceChangeIds: [],
            };
        });
};

const isOperation = (entry: RevertOperation | SkippedChange): entry is RevertOperation => {
    return 'kind' in entry;
};

/**
 * Works out, field by field, how to put every work item the incident touched back the way it was,
 * without overwriting anything a person did afterwards. Scalar fields are restored whole; set-valued
 * fields have only the incident's own additions and removals reversed.
 */
export const planRevert = (input: PlanInput): RevertPlan => {
    const taintedIds = new Set([...input.incident.session.changeIds, ...input.incident.cascadeIds]);
    const deletedIssueIds = new Set(
        planCreations(input, taintedIds)
            .filter(isOperation)
            .filter((operation) => operation.kind === 'delete-issue')
            .map((operation) => operation.issueId),
    );

    const fieldEntries = buildFieldHistories(input, taintedIds)
        .filter((history) => !deletedIssueIds.has(history.issueId))
        .flatMap((history): (RevertOperation | SkippedChange)[] => {
            const liveFields = input.live.get(history.issueId);

            if (liveFields === undefined) {
                return [skipFor(history, 'issue-gone', `${history.issueKey} no longer exists.`, null)];
            }

            const strategy = findFieldStrategy(history.fieldId, input.numericFieldIds);

            if (strategy === null) {
                return [skipFor(history, 'unsupported', `Black Box cannot restore ${history.fieldName} yet.`, null)];
            }

            const live = liveFields.get(history.fieldId);

            return strategy.kind === 'set'
                ? planSet(history, strategy, live, input.incident.session)
                : [planScalar(history, strategy, live, input.incident.session)];
        });

    const plannedEntries = [...fieldEntries, ...planCreations(input, taintedIds)];
    const heldBackEntries = explainHeldBack(
        input,
        plannedEntries.filter((entry): entry is SkippedChange => !isOperation(entry)),
        input.incident.session.endedAt + input.heldBackDisplayMs,
    );
    const entries = [...plannedEntries, ...heldBackEntries];

    return {
        incidentId: input.incident.session.id,
        operations: entries.filter(isOperation),
        skipped: entries.filter((entry): entry is SkippedChange => !isOperation(entry)),
    };
};
