import { AUTOMATION_ACCOUNT_ID, type KnownAccounts, type SessionPolicy } from '../src/domain/sessions';
import type { CascadePolicy } from '../src/domain/cascade';
import type { Actor, ChangeRecord, FieldTransition } from '../src/domain/types';

export const START = Date.parse('2026-12-17T10:00:00Z');

export const AGENT: Actor = { accountId: 'user-nasser', displayName: 'Nasser (via Rovo)', accountType: 'atlassian' };
export const APP_AGENT: Actor = { accountId: 'app-groomer', displayName: 'Backlog Groomer agent', accountType: 'app' };
export const DANA: Actor = { accountId: 'user-dana', displayName: 'Dana Ortiz', accountType: 'atlassian' };
export const AUTOMATION: Actor = { accountId: AUTOMATION_ACCOUNT_ID, displayName: 'Automation for Jira', accountType: 'app' };
export const BLACK_BOX: Actor = { accountId: 'app-black-box', displayName: 'Black Box', accountType: 'app' };

export const ACCOUNTS: KnownAccounts = {
    automationAccountIds: new Set([AUTOMATION_ACCOUNT_ID]),
    blackBoxAccountId: BLACK_BOX.accountId,
};

export const SESSION_POLICY: SessionPolicy = {
    maxGapMs: 90_000,
    minPauseMs: 25_000,
    maxPauseMs: 45_000,
    pauseFactor: 3,
    minInterruptionMs: 8_000,
    interruptionFactor: 4,
    maxIsolatedSteps: 3,
    agentChangesPerMinute: 10,
    minIssuesForSpeedSignal: 3,
};
export const CASCADE_POLICY: CascadePolicy = { reactionWindowMs: 120_000 };

/** Builds change records with sequential ids so a test can describe a timeline in a few lines. */
export const createRecorder = () => {
    const state = { sequence: 0 };

    const nextId = (): string => {
        state.sequence += 1;

        return `chg-${state.sequence}`;
    };

    const recordField = (
        actor: Actor,
        issueNumber: number,
        offsetSeconds: number,
        transition: Partial<FieldTransition> & Pick<FieldTransition, 'fieldId'>,
    ): ChangeRecord => {
        return {
            id: nextId(),
            kind: 'field',
            issueId: `100${issueNumber}`,
            issueKey: `BB-${issueNumber}`,
            projectKey: 'BB',
            actor,
            occurredAt: START + offsetSeconds * 1000,
            transition: {
                fieldName: transition.fieldId,
                from: null,
                fromText: null,
                to: null,
                toText: null,
                ...transition,
            },
            commentId: null,
        };
    };

    const recordCreation = (
        actor: Actor,
        issueNumber: number,
        offsetSeconds: number,
        kind: 'issue-created' | 'comment-created',
    ): ChangeRecord => {
        return {
            id: nextId(),
            kind,
            issueId: `100${issueNumber}`,
            issueKey: `BB-${issueNumber}`,
            projectKey: 'BB',
            actor,
            occurredAt: START + offsetSeconds * 1000,
            transition: null,
            commentId: kind === 'comment-created' ? `cmt-${state.sequence + 1}` : null,
        };
    };

    return { recordField, recordCreation };
};
