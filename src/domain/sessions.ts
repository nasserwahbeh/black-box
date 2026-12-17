import type { Actor, ActorRole, ChangeRecord, Session, SessionConfidence } from './types';

const MINUTE_MS = 60_000;

/** The well-known account Jira Cloud Automation acts as on every site. */
export const AUTOMATION_ACCOUNT_ID = '557058:f58131cb-b67d-43c7-b30d-6b58d40bd077';

/** Thresholds that decide what counts as one burst and what counts as machine speed. Supplied by the caller. */
export interface SessionPolicy {
    /** A quiet gap longer than this always ends a session. For app accounts it is the only thing that does. */
    maxGapMs: number;
    /** A person account's run survives any pause up to this long, so an agent may think between tool calls. */
    minPauseMs: number;
    /** The longest pause a slow run can earn for itself. */
    maxPauseMs: number;
    /** A person account's run ends at a pause longer than this many times its median gap, within the two bounds above. */
    pauseFactor: number;
    /** A pause must be at least this long to set a few changes apart from a run. */
    minInterruptionMs: number;
    /** A pause longer than this many times the run's median gap sets the changes beyond it apart. */
    interruptionFactor: number;
    /** Changes set apart by a pause stay out of the run when they span at most this many distinct moments. */
    maxIsolatedSteps: number;
    /** Changes per rolling minute at or above which a person-account burst is treated as agent-driven. */
    agentChangesPerMinute: number;
    /** A burst must touch at least this many work items before speed alone marks it as an agent. */
    minIssuesForSpeedSignal: number;
}

/** Account ids that are not people: Jira Automation and Black Box's own app account. */
export interface KnownAccounts {
    automationAccountIds: ReadonlySet<string>;
    blackBoxAccountId: string | null;
}

/** Classifies the account behind a change. */
export const classifyActor = (actor: Actor, accounts: KnownAccounts): ActorRole => {
    if (accounts.blackBoxAccountId !== null && actor.accountId === accounts.blackBoxAccountId) {
        return 'blackbox';
    }

    if (accounts.automationAccountIds.has(actor.accountId)) {
        return 'automation';
    }

    return actor.accountType === 'app' ? 'app' : 'person';
};

const sortByTime = (records: readonly ChangeRecord[]): ChangeRecord[] => {
    return [...records].sort((left, right) => left.occurredAt - right.occurredAt || left.id.localeCompare(right.id));
};

const splitIntoBursts = (records: readonly ChangeRecord[], maxGapMs: number): ChangeRecord[][] => {
    return records.reduce<ChangeRecord[][]>((bursts, record) => {
        const current = bursts.at(-1);
        const previous = current?.at(-1);

        if (current === undefined || previous === undefined || record.occurredAt - previous.occurredAt > maxGapMs) {
            return [...bursts, [record]];
        }

        return [...bursts.slice(0, -1), [...current, record]];
    }, []);
};

const SECOND_MS = 1000;

const LEADING_LOOKAHEAD_GAPS = 5;

const measureGaps = (records: readonly ChangeRecord[]): number[] => {
    return records.slice(1).map((record, index) => record.occurredAt - (records[index]?.occurredAt ?? record.occurredAt));
};

const measureCadenceMs = (gaps: readonly number[]): number => {
    const paced = gaps.filter((gap) => gap >= SECOND_MS).sort((left, right) => left - right);

    return paced[Math.floor(paced.length / 2)] ?? 0;
};

const countSteps = (records: readonly ChangeRecord[]): number => {
    return records.length === 0 ? 0 : 1 + measureGaps(records).filter((gap) => gap >= SECOND_MS).length;
};

const findPauseEnd = (records: readonly ChangeRecord[], policy: SessionPolicy): number => {
    const gaps = measureGaps(records);
    const index = gaps.findIndex((gap, position) => {
        const earned = policy.pauseFactor * measureCadenceMs(gaps.slice(0, position));
        const limit = Math.min(policy.maxGapMs, Math.min(policy.maxPauseMs, Math.max(policy.minPauseMs, earned)));

        return gap > limit;
    });

    return index === -1 ? records.length : index + 1;
};

const isInterruption = (gap: number, cadenceMs: number, policy: SessionPolicy): boolean => {
    return gap > Math.max(policy.minInterruptionMs, policy.interruptionFactor * cadenceMs);
};

const findLeadingLength = (run: readonly ChangeRecord[], policy: SessionPolicy): number => {
    const gaps = measureGaps(run);
    const index = gaps.findIndex((gap, position) => {
        const following = gaps.slice(position + 1).filter((candidate) => candidate >= SECOND_MS);

        return (
            countSteps(run.slice(0, position + 1)) <= policy.maxIsolatedSteps &&
            countSteps(run.slice(position + 1)) > policy.maxIsolatedSteps &&
            isInterruption(gap, measureCadenceMs(following.slice(0, LEADING_LOOKAHEAD_GAPS)), policy)
        );
    });

    return index + 1;
};

const splitAtInterruptions = (run: readonly ChangeRecord[], policy: SessionPolicy): ChangeRecord[][] => {
    return run.reduce<ChangeRecord[][]>((segments, record) => {
        const current = segments.at(-1);
        const previous = current?.at(-1);

        if (current === undefined || previous === undefined) {
            return [[record]];
        }

        const cadenceMs = measureCadenceMs(measureGaps(current));

        if (cadenceMs > 0 && isInterruption(record.occurredAt - previous.occurredAt, cadenceMs, policy)) {
            return [...segments, [record]];
        }

        return [...segments.slice(0, -1), [...current, record]];
    }, []);
};

const findCoreLength = (run: readonly ChangeRecord[], policy: SessionPolicy): number => {
    const [first = [], ...later] = splitAtInterruptions(run, policy);
    const firstForeign = later.findIndex((segment) => {
        const paceLimitMs = policy.interruptionFactor * Math.max(SECOND_MS, measureCadenceMs(measureGaps(first)));

        return countSteps(segment) <= policy.maxIsolatedSteps || measureCadenceMs(measureGaps(segment)) > paceLimitMs;
    });
    const resumed = firstForeign === -1 ? later : later.slice(0, firstForeign);

    return [first, ...resumed].reduce((length, segment) => length + segment.length, 0);
};

/**
 * Splits a person account's changes into runs of one pace. Every run is decided from its own first change
 * onwards, so detecting again on the records from a run's start finds the same run.
 */
const splitPersonRuns = (records: readonly ChangeRecord[], policy: SessionPolicy): ChangeRecord[][] => {
    if (records.length === 0) {
        return [];
    }

    const run = records.slice(0, findPauseEnd(records, policy));
    const leadingLength = findLeadingLength(run, policy);
    const length = leadingLength > 0 ? leadingLength : findCoreLength(run, policy);

    return [records.slice(0, length), ...splitPersonRuns(records.slice(length), policy)];
};

/** Highest number of changes inside any rolling one-minute window of a time-sorted burst. */
export const measurePeakChangesPerMinute = (burst: readonly ChangeRecord[]): number => {
    return burst.reduce((peak, record, index) => {
        const firstInWindow = burst.findIndex((candidate) => candidate.occurredAt > record.occurredAt - MINUTE_MS);

        return Math.max(peak, index - firstInWindow + 1);
    }, 0);
};

const judgeBurst = (
    role: ActorRole,
    peakChangesPerMinute: number,
    issueCount: number,
    policy: SessionPolicy,
): { confidence: SessionConfidence; reason: string } => {
    if (role === 'app') {
        return { confidence: 'certain', reason: 'Made by an app account, which only agents and integrations use.' };
    }

    const isMachineSpeed = peakChangesPerMinute >= policy.agentChangesPerMinute;
    const isWide = issueCount >= policy.minIssuesForSpeedSignal;

    if (isMachineSpeed && isWide) {
        return {
            confidence: 'likely',
            reason: `${peakChangesPerMinute} changes in one minute across ${issueCount} work items, faster than anyone edits by hand. Agents that act as a person (Rovo, MCP clients, computer-use agents) look like this.`,
        };
    }

    return { confidence: 'unlikely', reason: 'Pace and spread match a person working by hand.' };
};

/** Groups the changes of every person or app account into bursts and judges whether each burst was an agent. */
export const detectSessions = (records: readonly ChangeRecord[], accounts: KnownAccounts, policy: SessionPolicy): Session[] => {
    const actorRecords = sortByTime(records).filter((record) => {
        const role = classifyActor(record.actor, accounts);

        return role === 'person' || role === 'app';
    });

    const recordsByActor = Map.groupBy(actorRecords, (record) => record.actor.accountId);

    const sessions = [...recordsByActor.values()].flatMap((ownRecords) => {
        const isApp = ownRecords.some((record) => classifyActor(record.actor, accounts) === 'app');
        const bursts = isApp ? splitIntoBursts(ownRecords, policy.maxGapMs) : splitPersonRuns(ownRecords, policy);

        const ownSessions = bursts.map((burst): Session => {
            const first = burst[0];
            const last = burst.at(-1) ?? first;

            if (first === undefined || last === undefined) {
                throw new Error('A burst always holds at least one change.');
            }

            const issueKeys = [...new Set(burst.map((record) => record.issueKey))];
            const peakChangesPerMinute = measurePeakChangesPerMinute(burst);
            const verdict = judgeBurst(classifyActor(first.actor, accounts), peakChangesPerMinute, issueKeys.length, policy);

            return {
                id: `${first.actor.accountId}@${first.occurredAt}`,
                actor: first.actor,
                startedAt: first.occurredAt,
                endedAt: last.occurredAt,
                changeIds: burst.map((record) => record.id),
                issueKeys,
                peakChangesPerMinute,
                confidence: verdict.confidence,
                reason: verdict.reason,
                heldBackIds: [],
            };
        });

        const unclaimed = bursts.filter((_burst, index) => ownSessions[index]?.confidence === 'unlikely').flat();

        return ownSessions.map((session): Session => {
            if (session.confidence !== 'likely') {
                return session;
            }

            const nearby = unclaimed.filter((record) => record.occurredAt >= session.startedAt - policy.maxGapMs);

            return { ...session, heldBackIds: nearby.map((record) => record.id) };
        });
    });

    return sessions.sort((left, right) => right.startedAt - left.startedAt);
};

/**
 * Finds a session again by id in a fresh read that may start before it. The session itself is detected from
 * its own start onwards, so older history cannot change it; older changes by the same person only add to
 * what is held back.
 */
export const locateSession = (
    records: readonly ChangeRecord[],
    sessionId: string,
    startedAt: number,
    accounts: KnownAccounts,
    policy: SessionPolicy,
): Session | null => {
    const since = records.filter((record) => record.occurredAt >= startedAt);
    const session = detectSessions(since, accounts, policy).find((candidate) => candidate.id === sessionId);

    if (session === undefined) {
        return null;
    }

    if (classifyActor(session.actor, accounts) !== 'person') {
        return session;
    }

    const before = records.filter((record) => {
        return (
            record.actor.accountId === session.actor.accountId &&
            record.occurredAt < startedAt &&
            record.occurredAt >= startedAt - policy.maxGapMs
        );
    });
    const earlierAgentIds = new Set(
        detectSessions(before, accounts, policy)
            .filter((candidate) => candidate.confidence !== 'unlikely')
            .flatMap((candidate) => candidate.changeIds),
    );
    const leadingIds = before.filter((record) => !earlierAgentIds.has(record.id)).map((record) => record.id);

    return { ...session, heldBackIds: [...leadingIds, ...session.heldBackIds] };
};
