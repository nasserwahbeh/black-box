/**
 * The shapes the resolvers return to the Black Box UI. Both sides import these types, so a change here
 * fails the typecheck on whichever side has not caught up.
 */

/** Who did a change, as the UI shows it. */
export interface ActorView {
    accountId: string;
    displayName: string;
    isApp: boolean;
}

/** One change inside an incident. */
export interface ChangeView {
    id: string;
    issueId: string;
    issueKey: string;
    kind: 'field' | 'issue-created' | 'comment-created';
    fieldName: string;
    fromText: string | null;
    toText: string | null;
    occurredAt: number;
    actor: ActorView;
    /** `agent` for the session's own changes, `cascade` for automation it set off. */
    origin: 'agent' | 'cascade';
    /** For a cascade change, the change that set it off. */
    causeId: string | null;
    lagMs: number | null;
}

/** A detected agent session and everything it set off. */
export interface IncidentView {
    id: string;
    actor: ActorView;
    startedAt: number;
    endedAt: number;
    confidence: 'certain' | 'likely' | 'unlikely';
    reason: string;
    peakChangesPerMinute: number;
    issues: { id: string; key: string; summary: string }[];
    agentChangeCount: number;
    cascadeChangeCount: number;
    changes: ChangeView[];
    /** People who edited the same work items after the session. */
    laterEditors: ActorView[];
    /** When a Black Box revert of this incident last finished, if one has. */
    revertedAt: number | null;
}

/** The console's main list. */
export interface OverviewView {
    windowHours: number;
    scannedIssueCount: number;
    isTruncated: boolean;
    incidents: IncidentView[];
    /** Bursts that look like a person working; shown only when asked for. */
    humanSessionCount: number;
    generatedAt: number;
}

/** One write a revert will make, in words. */
export interface PlannedOperationView {
    issueKey: string;
    issueId: string;
    kind: 'set-field' | 'update-set' | 'transition' | 'delete-comment' | 'delete-issue';
    fieldName: string;
    currentText: string | null;
    restoredText: string | null;
    sourceChangeIds: string[];
}

/** One change a revert leaves alone, and why. */
export interface SkippedView {
    issueKey: string;
    fieldName: string;
    reason: 'edited-after' | 'drifted' | 'unsupported' | 'already-restored' | 'issue-gone' | 'no-permission';
    detail: string;
    blockingActor: ActorView | null;
    blockingAt: number | null;
    sourceChangeIds: string[];
}

/** The preview shown before anything is written. */
export interface RevertPlanView {
    incidentId: string;
    operations: PlannedOperationView[];
    skipped: SkippedView[];
    isOverLimit: boolean;
    shouldDeleteCreatedIssues: boolean;
}

/** Progress and outcome of a revert. */
export interface RevertJobView {
    id: string;
    incidentId: string;
    requestedBy: string;
    createdAt: number;
    finishedAt: number | null;
    status: 'queued' | 'running' | 'done' | 'failed';
    total: number;
    results: { issueKey: string; fieldName: string; outcome: 'applied' | 'skipped' | 'failed'; detail: string }[];
}

/** What the work item panel shows. */
export interface IssueActivityView {
    issueKey: string;
    incidents: IncidentView[];
}

/** Why a revert did not start. */
export type StartRevertOutcome = { job: RevertJobView } | { failure: 'not-found' | 'nothing-to-do' | 'over-limit' };

/** Every resolver the UI may call, with its payload and result. The UI's typed `invoke` is built from this. */
export type BlackBoxResolvers = {
    getOverview: (input: { hours: number }) => OverviewView;
    getIssueActivity: () => IssueActivityView;
    getRevertPlan: (input: { incidentId: string; shouldDeleteCreatedIssues: boolean }) => RevertPlanView | null;
    startRevert: (input: { incidentId: string; shouldDeleteCreatedIssues: boolean }) => StartRevertOutcome;
    getRevertJob: (input: { jobId: string }) => RevertJobView | null;
    listRevertJobs: () => RevertJobView[];
};
