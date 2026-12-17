import { describe, expect, it } from 'vitest';

import { traceCascade } from '../src/domain/cascade';
import { planRevert, type LiveState, type LiveValue } from '../src/domain/revert-plan';
import { detectSessions, locateSession } from '../src/domain/sessions';
import type { ChangeRecord, FieldTransition } from '../src/domain/types';
import { ACCOUNTS, AGENT, AUTOMATION, CASCADE_POLICY, SESSION_POLICY, START, createRecorder } from './scenario';

const NO_RELATIONS = new Map<string, ReadonlySet<string>>();

const RAISE = { fieldId: 'priority', from: '3', fromText: 'Medium', to: '1', toText: 'Highest' };
const HAND = { fieldId: 'priority', from: '1', fromText: 'Highest', to: '2', toText: 'High' };

const ISSUES = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10];

/** An agent raising the priority of ten work items, one a second, as the signed-in person. */
const buildFastBurst = () => {
    const recorder = createRecorder();
    const records = ISSUES.map((issueNumber, index) => recorder.recordField(AGENT, issueNumber, index, RAISE));

    return { recorder, records };
};

const buildLive = (priorities: Record<number, string>, extra: [number, string, LiveValue][] = []): LiveState => {
    return new Map(
        ISSUES.map((issueNumber) => {
            const fields = new Map<string, LiveValue>([['priority', { kind: 'scalar', raw: priorities[issueNumber] ?? '1' }]]);

            extra
                .filter(([target]) => target === issueNumber)
                .forEach(([, fieldId, value]) => {
                    fields.set(fieldId, value);
                });

            return [`100${String(issueNumber)}`, fields];
        }),
    );
};

const planFor = (records: readonly ChangeRecord[], live: LiveState) => {
    const session = detectSessions(records, ACCOUNTS, SESSION_POLICY).find((candidate) => candidate.confidence !== 'unlikely');

    if (session === undefined) {
        throw new Error('No agent session detected');
    }

    const incident = traceCascade(session, records, ACCOUNTS, NO_RELATIONS, CASCADE_POLICY);
    const plan = planRevert({
        incident,
        records,
        live,
        accounts: ACCOUNTS,
        numericFieldIds: new Set(),
        shouldDeleteCreatedIssues: false,
        heldBackDisplayMs: 90_000,
    });

    return { session, incident, plan };
};

const restoredKeys = (plan: ReturnType<typeof planFor>['plan'], fieldId: string): string[] => {
    return plan.operations.flatMap((operation) => {
        return operation.kind === 'set-field' && operation.fieldId === fieldId ? [operation.issueKey] : [];
    });
};

describe("a person's own edits around an agent run on their account", () => {
    it.each([30, 80, 120])('keeps a re-edit of an agent-touched field made %i seconds in', (offset) => {
        const { recorder, records } = buildFastBurst();
        const hand = recorder.recordField(AGENT, 3, offset, HAND);

        const { session, plan } = planFor([...records, hand], buildLive({ 3: '2' }));

        expect(session.changeIds).not.toContain(hand.id);
        expect(restoredKeys(plan, 'priority')).toHaveLength(9);
        expect(restoredKeys(plan, 'priority')).not.toContain('BB-3');
        expect(plan.skipped.filter((skip) => skip.issueKey === 'BB-3')).toEqual([
            expect.objectContaining({ reason: 'edited-after', blockingActor: AGENT, blockingAt: hand.occurredAt }),
        ]);
    });

    it.each([30, 80])('explains that the edit at %i seconds looks like their own', (offset) => {
        const { recorder, records } = buildFastBurst();
        const hand = recorder.recordField(AGENT, 3, offset, HAND);

        const { plan } = planFor([...records, hand], buildLive({ 3: '2' }));

        expect(plan.skipped[0]?.detail).toMatch(/looks like their own edit/);
    });

    it('keeps and lists an edit to a field the agent never touched', () => {
        const { recorder, records } = buildFastBurst();
        const transition: Partial<FieldTransition> & Pick<FieldTransition, 'fieldId'> = {
            fieldId: 'summary',
            fromText: 'Checkout broken',
            toText: 'Checkout broken on Safari',
        };
        const hand = recorder.recordField(AGENT, 3, 30, transition);
        const live = buildLive({}, [[3, 'summary', { kind: 'scalar', raw: 'Checkout broken on Safari' }]]);

        const { plan } = planFor([...records, hand], live);

        expect(restoredKeys(plan, 'summary')).toEqual([]);
        expect(restoredKeys(plan, 'priority')).toHaveLength(10);
        expect(plan.skipped).toEqual([
            expect.objectContaining({ issueKey: 'BB-3', fieldName: 'summary', reason: 'edited-after', blockingAt: hand.occurredAt }),
        ]);
    });

    it('does not delete a comment the person wrote right after the run', () => {
        const { recorder, records } = buildFastBurst();
        const hand = recorder.recordCreation(AGENT, 3, 40, 'comment-created');

        const { plan } = planFor([...records, hand], buildLive({}));

        expect(plan.operations.some((operation) => operation.kind === 'delete-comment')).toBe(false);
        expect(plan.skipped).toEqual([expect.objectContaining({ issueKey: 'BB-3', fieldName: 'Comment', reason: 'edited-after' })]);
    });

    it('keeps a shorter pause too when it is far longer than the burst cadence', () => {
        const { recorder, records } = buildFastBurst();
        const hand = recorder.recordField(AGENT, 3, 24, HAND);

        const { session } = planFor([...records, hand], buildLive({ 3: '2' }));

        expect(session.changeIds).not.toContain(hand.id);
    });

    it('keeps several unhurried fixes by hand', () => {
        const { recorder, records } = buildFastBurst();
        const hands = [1, 2, 3, 4, 5].map((issueNumber, index) => recorder.recordField(AGENT, issueNumber, 25 + index * 7, HAND));

        const { session, plan } = planFor([...records, ...hands], buildLive({ 1: '2', 2: '2', 3: '2', 4: '2', 5: '2' }));

        expect(session.changeIds).toHaveLength(10);
        expect(restoredKeys(plan, 'priority').sort()).toEqual(['BB-10', 'BB-6', 'BB-7', 'BB-8', 'BB-9']);
    });

    it.each([15, 30, 80])('keeps an edit made %i seconds before the burst and does not let it start the session', (lead) => {
        const recorder = createRecorder();
        const hand = recorder.recordField(AGENT, 3, -lead, { fieldId: 'summary', fromText: 'a', toText: 'b' });
        const records = ISSUES.map((issueNumber, index) => recorder.recordField(AGENT, issueNumber, index, RAISE));

        const { session, plan } = planFor([hand, ...records], buildLive({}, [[3, 'summary', { kind: 'scalar', raw: 'b' }]]));

        expect(session.startedAt).toBe(START);
        expect(session.changeIds).not.toContain(hand.id);
        expect(restoredKeys(plan, 'summary')).toEqual([]);
        expect(plan.skipped).toEqual([expect.objectContaining({ issueKey: 'BB-3', fieldName: 'summary', reason: 'edited-after' })]);
        expect(plan.skipped[0]?.detail).toMatch(/before the agent/);
    });

    it('does not attribute automation that reacted to the hand edit, or to that reaction', () => {
        const { recorder, records } = buildFastBurst();
        const agentReaction = recorder.recordField(AUTOMATION, 3, 6, { fieldId: 'assignee', to: 'user-oncall' });
        const hand = recorder.recordField(AGENT, 3, 40, HAND);
        const handReaction = recorder.recordField(AUTOMATION, 3, 43, { fieldId: 'labels', fromText: '', toText: 'escalated' });
        const chained = recorder.recordField(AUTOMATION, 3, 46, { fieldId: 'duedate', to: '2026-12-20' });
        const all = [...records, agentReaction, hand, handReaction, chained];

        const { incident } = planFor(all, buildLive({ 3: '2' }));

        expect(incident.cascadeIds).toEqual([agentReaction.id]);
    });

    it('does not attribute automation that reacted to a hand edit made just before the burst', () => {
        const recorder = createRecorder();
        const hand = recorder.recordField(AGENT, 10, -30, { fieldId: 'summary', fromText: 'a', toText: 'b' });
        const records = ISSUES.map((issueNumber, index) => recorder.recordField(AGENT, issueNumber, index, RAISE));
        const handReaction = recorder.recordField(AUTOMATION, 10, 5, { fieldId: 'labels', fromText: '', toText: 'renamed' });

        const { incident } = planFor([hand, ...records, handReaction], buildLive({}));

        expect(incident.cascadeIds).not.toContain(handReaction.id);
    });

    it('keeps a label added by hand 30 seconds later and still removes the agent label', () => {
        const recorder = createRecorder();
        const records = ISSUES.map((issueNumber, index) =>
            recorder.recordField(AGENT, issueNumber, index, { fieldId: 'labels', fromText: '', toText: 'urgent' }),
        );
        const hand = recorder.recordField(AGENT, 3, 30, { fieldId: 'labels', fromText: 'urgent', toText: 'urgent customer' });
        const live: LiveState = new Map(
            ISSUES.map((issueNumber) => [
                `100${String(issueNumber)}`,
                new Map<string, LiveValue>([['labels', { kind: 'set', members: issueNumber === 3 ? ['urgent', 'customer'] : ['urgent'] }]]),
            ]),
        );

        const { plan } = planFor([...records, hand], live);

        const onBb3 = plan.operations.find((operation) => operation.issueKey === 'BB-3');

        expect(onBb3).toMatchObject({ kind: 'update-set', removeMembers: ['urgent'], addMembers: [] });
        expect(plan.skipped).toEqual([
            expect.objectContaining({ issueKey: 'BB-3', fieldName: 'labels', reason: 'edited-after', blockingAt: hand.occurredAt }),
        ]);
    });

    it('blocks only the label the person touched', () => {
        const recorder = createRecorder();
        const records = ISSUES.map((issueNumber, index) =>
            recorder.recordField(AGENT, issueNumber, index, { fieldId: 'labels', fromText: '', toText: 'urgent hot' }),
        );
        const hand = recorder.recordField(AGENT, 3, 30, { fieldId: 'labels', fromText: 'urgent hot', toText: 'urgent' });
        const live: LiveState = new Map(
            ISSUES.map((issueNumber) => [
                `100${String(issueNumber)}`,
                new Map<string, LiveValue>([['labels', { kind: 'set', members: issueNumber === 3 ? ['urgent'] : ['urgent', 'hot'] }]]),
            ]),
        );

        const { plan } = planFor([...records, hand], live);

        expect(plan.operations.find((operation) => operation.issueKey === 'BB-3')).toMatchObject({ removeMembers: ['urgent'] });
        expect(plan.skipped).toEqual([expect.objectContaining({ fieldName: 'labels "hot"', reason: 'edited-after' })]);
    });
});

describe('agents that are not perfectly steady', () => {
    it('detects and fully undoes a slow agent that pauses 8 to 15 seconds between tool calls', () => {
        const recorder = createRecorder();
        const offsets = [0, 8, 20, 35, 44, 55, 69, 79, 87, 100];
        const records = ISSUES.flatMap((issueNumber, index) => {
            const offset = offsets[index] ?? 0;

            return [
                recorder.recordField(AGENT, issueNumber, offset, RAISE),
                recorder.recordField(AGENT, issueNumber, offset, { fieldId: 'summary', fromText: 'old', toText: 'new' }),
            ];
        });
        const summaries = ISSUES.map((issueNumber): [number, string, LiveValue] => [
            issueNumber,
            'summary',
            { kind: 'scalar', raw: 'new' },
        ]);

        const { session, plan } = planFor(records, buildLive({}, summaries));

        expect(session.changeIds).toHaveLength(20);
        expect(plan.operations).toHaveLength(20);
        expect(plan.skipped).toEqual([]);
    });

    it('keeps a fast agent whole across one 18 second pause in the middle', () => {
        const recorder = createRecorder();
        const records = ISSUES.map((issueNumber, index) => recorder.recordField(AGENT, issueNumber, index < 5 ? index : index + 17, RAISE));

        const { session, plan } = planFor(records, buildLive({}));

        expect(session.changeIds).toHaveLength(10);
        expect(restoredKeys(plan, 'priority')).toHaveLength(10);
    });
});

describe('finding the same incident again in a fresh read', () => {
    const buildTimeline = () => {
        const recorder = createRecorder();
        const leading = recorder.recordField(AGENT, 3, -30, { fieldId: 'summary', fromText: 'a', toText: 'b' });
        const burst = ISSUES.map((issueNumber, index) => recorder.recordField(AGENT, issueNumber, index, RAISE));
        const later = [30, 80, 140, 400].map((offset, index) => recorder.recordField(AGENT, index + 1, offset, HAND));

        return { leading, burst, later };
    };

    const id = `${AGENT.accountId}@${String(START)}`;

    it('keeps the id and the session changes as later hand edits arrive', () => {
        const { leading, burst, later } = buildTimeline();

        [0, 1, 2, 3, 4].forEach((count) => {
            const records = [leading, ...burst, ...later.slice(0, count)];
            const session = detectSessions(records, ACCOUNTS, SESSION_POLICY).find((candidate) => candidate.confidence === 'likely');

            expect(session?.id).toBe(id);
            expect(session?.changeIds).toEqual(burst.map((record) => record.id));
        });
    });

    it('finds the same session whether or not the read includes what came before it', () => {
        const { leading, burst, later } = buildTimeline();

        const wide = locateSession([leading, ...burst, ...later], id, START, ACCOUNTS, SESSION_POLICY);
        const narrow = locateSession([...burst, ...later], id, START, ACCOUNTS, SESSION_POLICY);

        expect(wide?.changeIds).toEqual(narrow?.changeIds);
        expect(wide?.heldBackIds).toContain(leading.id);
        expect(narrow?.heldBackIds).not.toContain(leading.id);
    });

    it('does not count the end of an earlier agent run as the person’s own work', () => {
        const recorder = createRecorder();
        const earlier = ISSUES.map((issueNumber, index) => recorder.recordField(AGENT, issueNumber, index - 60, RAISE));
        const burst = ISSUES.map((issueNumber, index) => recorder.recordField(AGENT, issueNumber, index, RAISE));

        const session = locateSession([...earlier, ...burst], id, START, ACCOUNTS, SESSION_POLICY);

        expect(session?.changeIds).toEqual(burst.map((record) => record.id));
        expect(session?.heldBackIds).toEqual([]);
    });
});
