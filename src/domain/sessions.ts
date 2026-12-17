import type { Actor, ActorRole, ChangeRecord, Session, SessionConfidence } from './types';

const MINUTE_MS = 60_000;

/** The well-known account Jira Cloud Automation acts as on every site. */
export const AUTOMATION_ACCOUNT_ID = '557058:f58131cb-b67d-43c7-b30d-6b58d40bd077';

/** Thresholds that decide what counts as one burst and what counts as machine speed. Supplied by the caller. */
export interface SessionPolicy {
    /** A quiet gap longer than this ends a session. */
    maxGapMs: number;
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
        return splitIntoBursts(ownRecords, policy.maxGapMs).map((burst): Session => {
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
            };
        });
    });

    return sessions.sort((left, right) => right.startedAt - left.startedAt);
};
