import { describe, expect, it } from 'vitest';

import { traceCascade } from '../src/domain/cascade';
import { planRevert, type LiveState, type LiveValue } from '../src/domain/revert-plan';
import { detectSessions } from '../src/domain/sessions';
import type { ChangeRecord, Session } from '../src/domain/types';
import { ACCOUNTS, AGENT, APP_AGENT, AUTOMATION, BLACK_BOX, CASCADE_POLICY, DANA, SESSION_POLICY, createRecorder } from './scenario';

const NO_RELATIONS = new Map<string, ReadonlySet<string>>();

const buildLiveState = (entries: [string, [string, LiveValue][]][]): LiveState => {
    return new Map(entries.map(([issueId, fields]) => [issueId, new Map(fields)]));
};

const findAgentSession = (sessions: readonly Session[], accountId: string): Session => {
    const session = sessions.find((candidate) => candidate.actor.accountId === accountId && candidate.confidence !== 'unlikely');

    if (session === undefined) {
        throw new Error(`No agent session for ${accountId}`);
    }

    return session;
};

/**
 * The demo incident: an agent acting as a person bumps six bugs to Highest and tags them, automation
 * reacts by assigning on-call and moving them to In Progress, then people keep working on two of them.
 */
const buildBacklogWreck = () => {
    const recorder = createRecorder();
    const records: ChangeRecord[] = [];
    const issues = [1, 2, 3, 4, 5, 6];

    records.push(recorder.recordField(AUTOMATION, 4, -600, { fieldId: 'labels', fromText: '', toText: 'triaged' }));

    issues.forEach((issueNumber, index) => {
        const offset = index * 6;

        records.push(
            recorder.recordField(AGENT, issueNumber, offset, {
                fieldId: 'priority',
                from: '3',
                fromText: 'Medium',
                to: '1',
                toText: 'Highest',
            }),
        );
        records.push(
            recorder.recordField(AGENT, issueNumber, offset + 1, {
                fieldId: 'labels',
                fromText: issueNumber === 4 ? 'triaged' : '',
                toText: issueNumber === 4 ? 'triaged urgent' : 'urgent',
            }),
        );
        records.push(
            recorder.recordField(AUTOMATION, issueNumber, offset + 4, {
                fieldId: 'assignee',
                from: null,
                to: 'user-oncall',
                toText: 'On-call Lead',
            }),
        );
        records.push(
            recorder.recordField(AUTOMATION, issueNumber, offset + 5, {
                fieldId: 'status',
                from: '10000',
                fromText: 'To Do',
                to: '3',
                toText: 'In Progress',
            }),
        );
    });

    records.push(recorder.recordField(DANA, 3, 300, { fieldId: 'priority', from: '1', fromText: 'Highest', to: '5', toText: 'Lowest' }));
    records.push(recorder.recordField(DANA, 2, 320, { fieldId: 'labels', fromText: 'urgent', toText: 'urgent customer' }));

    const live = buildLiveState(
        issues.map((issueNumber) => [
            `100${issueNumber}`,
            [
                ['priority', { kind: 'scalar', raw: issueNumber === 3 ? '5' : '1' }],
                ['assignee', { kind: 'scalar', raw: 'user-oncall' }],
                ['status', { kind: 'scalar', raw: '3' }],
                [
                    'labels',
                    {
                        kind: 'set',
                        members: issueNumber === 2 ? ['urgent', 'customer'] : issueNumber === 4 ? ['triaged', 'urgent'] : ['urgent'],
                    },
                ],
            ],
        ]),
    );

    return { records, live };
};

describe('session detection', () => {
    it('flags a machine-speed burst by a person account as a likely agent and leaves slow edits alone', () => {
        const { records } = buildBacklogWreck();
        const sessions = detectSessions(records, ACCOUNTS, SESSION_POLICY);

        const agentSession = findAgentSession(sessions, AGENT.accountId);
        const danaSessions = sessions.filter((session) => session.actor.accountId === DANA.accountId);

        expect(agentSession.confidence).toBe('likely');
        expect(agentSession.changeIds).toHaveLength(12);
        expect(agentSession.issueKeys).toEqual(['BB-1', 'BB-2', 'BB-3', 'BB-4', 'BB-5', 'BB-6']);
        expect(danaSessions.every((session) => session.confidence === 'unlikely')).toBe(true);
        expect(sessions.some((session) => session.actor.accountId === AUTOMATION.accountId)).toBe(false);
    });

    it('treats any app account as an agent with certainty, even when it is slow', () => {
        const recorder = createRecorder();
        const records = [recorder.recordField(APP_AGENT, 1, 0, { fieldId: 'summary', fromText: 'Old', toText: 'New' })];

        const sessions = detectSessions(records, ACCOUNTS, SESSION_POLICY);

        expect(sessions[0]?.confidence).toBe('certain');
    });

    it('splits one actor into separate sessions at a quiet gap', () => {
        const recorder = createRecorder();
        const records = [
            recorder.recordField(APP_AGENT, 1, 0, { fieldId: 'summary' }),
            recorder.recordField(APP_AGENT, 2, 30, { fieldId: 'summary' }),
            recorder.recordField(APP_AGENT, 3, 400, { fieldId: 'summary' }),
        ];

        const sessions = detectSessions(records, ACCOUNTS, SESSION_POLICY);

        expect(sessions.map((session) => session.changeIds.length)).toEqual([1, 2]);
    });

    it('never treats Black Box or Automation as the author of a session', () => {
        const recorder = createRecorder();
        const records = [
            recorder.recordField(BLACK_BOX, 1, 0, { fieldId: 'summary' }),
            recorder.recordField(AUTOMATION, 1, 1, { fieldId: 'summary' }),
        ];

        expect(detectSessions(records, ACCOUNTS, SESSION_POLICY)).toEqual([]);
    });
});

describe('cascade tracing', () => {
    it('attributes automation reactions to the session and ignores automation that ran before it', () => {
        const { records } = buildBacklogWreck();
        const session = findAgentSession(detectSessions(records, ACCOUNTS, SESSION_POLICY), AGENT.accountId);

        const incident = traceCascade(session, records, ACCOUNTS, NO_RELATIONS, CASCADE_POLICY);

        expect(incident.cascadeIds).toHaveLength(12);
        expect(incident.links.every((link) => link.lagMs >= 0 && link.lagMs <= CASCADE_POLICY.reactionWindowMs)).toBe(true);
        expect(incident.cascadeIds).not.toContain('chg-1');
    });

    it('follows automation that reacts to automation on a related work item', () => {
        const recorder = createRecorder();
        const agentEdit = recorder.recordField(APP_AGENT, 1, 0, { fieldId: 'priority', from: '3', to: '1' });
        const firstReaction = recorder.recordField(AUTOMATION, 1, 5, { fieldId: 'labels', fromText: '', toText: 'hot' });
        const parentReaction = recorder.recordField(AUTOMATION, 9, 9, { fieldId: 'priority', from: '3', to: '2' });
        const late = recorder.recordField(AUTOMATION, 9, 900, { fieldId: 'summary' });
        const records = [agentEdit, firstReaction, parentReaction, late];
        const session = findAgentSession(detectSessions(records, ACCOUNTS, SESSION_POLICY), APP_AGENT.accountId);

        const incident = traceCascade(session, records, ACCOUNTS, new Map([['1009', new Set(['1001'])]]), CASCADE_POLICY);

        expect(incident.cascadeIds).toEqual([firstReaction.id, parentReaction.id]);
    });
});

describe('revert planning', () => {
    const planWreck = () => {
        const { records, live } = buildBacklogWreck();
        const session = findAgentSession(detectSessions(records, ACCOUNTS, SESSION_POLICY), AGENT.accountId);
        const incident = traceCascade(session, records, ACCOUNTS, NO_RELATIONS, CASCADE_POLICY);

        return planRevert({
            incident,
            records,
            live,
            accounts: ACCOUNTS,
            numericFieldIds: new Set(),
            shouldDeleteCreatedIssues: false,
            heldBackDisplayMs: 90_000,
        });
    };

    it('restores priority, assignee and status on every untouched work item', () => {
        const plan = planWreck();

        const priorityResets = plan.operations.filter((operation) => operation.kind === 'set-field' && operation.fieldId === 'priority');
        const statusResets = plan.operations.filter((operation) => operation.kind === 'transition');
        const assigneeResets = plan.operations.filter((operation) => operation.kind === 'set-field' && operation.fieldId === 'assignee');

        expect(priorityResets.map((operation) => operation.issueKey)).toEqual(['BB-1', 'BB-2', 'BB-4', 'BB-5', 'BB-6']);
        expect(priorityResets[0]).toMatchObject({ payload: { id: '3' }, expectedRaw: '1' });
        expect(statusResets).toHaveLength(6);
        expect(statusResets[0]).toMatchObject({ targetStatusId: '10000', targetStatusName: 'To Do' });
        expect(assigneeResets[0]).toMatchObject({ payload: null });
    });

    it("keeps a person's later edit and explains why", () => {
        const plan = planWreck();

        const kept = plan.skipped.find((skip) => skip.issueKey === 'BB-3' && skip.fieldName === 'priority');

        expect(kept).toMatchObject({ reason: 'edited-after', blockingActor: DANA });
    });

    it('removes only the label the agent added and keeps labels people or earlier automation added', () => {
        const plan = planWreck();

        const labelOperations = plan.operations.filter((operation) => operation.kind === 'update-set');
        const forBb2 = labelOperations.find((operation) => operation.issueKey === 'BB-2');
        const forBb4 = labelOperations.find((operation) => operation.issueKey === 'BB-4');

        expect(labelOperations).toHaveLength(6);
        expect(forBb2).toMatchObject({ removeMembers: ['urgent'], addMembers: [] });
        expect(forBb4).toMatchObject({ removeMembers: ['urgent'], addMembers: [] });
    });

    it('refuses to write when the live value moved without a recorded change', () => {
        const { records, live } = buildBacklogWreck();
        const session = findAgentSession(detectSessions(records, ACCOUNTS, SESSION_POLICY), AGENT.accountId);
        const incident = traceCascade(session, records, ACCOUNTS, NO_RELATIONS, CASCADE_POLICY);
        const drifted = new Map(live).set('1001', new Map(live.get('1001')).set('priority', { kind: 'scalar', raw: '2' }));

        const plan = planRevert({
            incident,
            records,
            live: drifted,
            accounts: ACCOUNTS,
            numericFieldIds: new Set(),
            shouldDeleteCreatedIssues: false,
            heldBackDisplayMs: 90_000,
        });

        expect(plan.skipped.find((skip) => skip.issueKey === 'BB-1' && skip.fieldName === 'priority')?.reason).toBe('drifted');
    });

    it('is idempotent: a field already back at its earlier value produces no write', () => {
        const { records, live } = buildBacklogWreck();
        const session = findAgentSession(detectSessions(records, ACCOUNTS, SESSION_POLICY), AGENT.accountId);
        const incident = traceCascade(session, records, ACCOUNTS, NO_RELATIONS, CASCADE_POLICY);
        const restored = new Map(live).set('1001', new Map(live.get('1001')).set('priority', { kind: 'scalar', raw: '3' }));

        const plan = planRevert({
            incident,
            records,
            live: restored,
            accounts: ACCOUNTS,
            numericFieldIds: new Set(),
            shouldDeleteCreatedIssues: false,
            heldBackDisplayMs: 90_000,
        });

        expect(
            plan.operations.some(
                (operation) => operation.issueKey === 'BB-1' && operation.kind === 'set-field' && operation.fieldId === 'priority',
            ),
        ).toBe(false);
        expect(plan.skipped.find((skip) => skip.issueKey === 'BB-1' && skip.fieldName === 'priority')?.reason).toBe('already-restored');
    });

    it("ignores Black Box's own earlier writes when looking for later edits", () => {
        const { records, live } = buildBacklogWreck();
        const recorder = createRecorder();
        const session = findAgentSession(detectSessions(records, ACCOUNTS, SESSION_POLICY), AGENT.accountId);
        const incident = traceCascade(session, records, ACCOUNTS, NO_RELATIONS, CASCADE_POLICY);
        const withOwnWrite = [
            ...records,
            { ...recorder.recordField(BLACK_BOX, 1, 600, { fieldId: 'priority', from: '1', to: '1' }), id: 'own-1' },
        ];

        const plan = planRevert({
            incident,
            records: withOwnWrite,
            live,
            accounts: ACCOUNTS,
            numericFieldIds: new Set(),
            shouldDeleteCreatedIssues: false,
            heldBackDisplayMs: 90_000,
        });

        expect(
            plan.operations.some(
                (operation) => operation.issueKey === 'BB-1' && operation.kind === 'set-field' && operation.fieldId === 'priority',
            ),
        ).toBe(true);
    });

    it('deletes comments the agent wrote and only deletes created work items on request and when nobody else touched them', () => {
        const recorder = createRecorder();
        const comment = recorder.recordCreation(APP_AGENT, 1, 0, 'comment-created');
        const created = recorder.recordCreation(APP_AGENT, 7, 2, 'issue-created');
        const createdThenEdited = recorder.recordCreation(APP_AGENT, 8, 3, 'issue-created');
        const danaEdit = recorder.recordField(DANA, 8, 400, { fieldId: 'summary', fromText: 'a', toText: 'b' });
        const records = [comment, created, createdThenEdited, danaEdit];
        const session = findAgentSession(detectSessions(records, ACCOUNTS, SESSION_POLICY), APP_AGENT.accountId);
        const incident = traceCascade(session, records, ACCOUNTS, NO_RELATIONS, CASCADE_POLICY);
        const live = buildLiveState([
            ['1001', []],
            ['1007', []],
            ['1008', []],
        ]);

        const cautious = planRevert({
            incident,
            records,
            live,
            accounts: ACCOUNTS,
            numericFieldIds: new Set(),
            shouldDeleteCreatedIssues: false,
            heldBackDisplayMs: 90_000,
        });
        const thorough = planRevert({
            incident,
            records,
            live,
            accounts: ACCOUNTS,
            numericFieldIds: new Set(),
            shouldDeleteCreatedIssues: true,
            heldBackDisplayMs: 90_000,
        });

        expect(cautious.operations.map((operation) => operation.kind)).toEqual(['delete-comment']);
        expect(thorough.operations.map((operation) => `${operation.kind}:${operation.issueKey}`)).toEqual([
            'delete-comment:BB-1',
            'delete-issue:BB-7',
        ]);
        expect(thorough.skipped[0]).toMatchObject({ issueKey: 'BB-8', reason: 'edited-after', blockingActor: DANA });
    });
});
