import type { CascadePolicy } from '../domain/cascade';
import type { SessionPolicy } from '../domain/sessions';

/** A burst ends after 90 quiet seconds; 10 changes a minute across 3 work items is faster than anyone edits by hand. */
export const SESSION_POLICY: SessionPolicy = {
    maxGapMs: 90_000,
    agentChangesPerMinute: 10,
    minIssuesForSpeedSignal: 3,
};

/** Jira Automation usually reacts within seconds; two minutes covers queued and chained rules. */
export const CASCADE_POLICY: CascadePolicy = {
    reactionWindowMs: 120_000,
};

/** How far back the console looks by default, and the most it will look. */
export const DEFAULT_LOOKBACK_HOURS = 24;

export const MAX_LOOKBACK_HOURS = 24 * 7;

/** The most operations one revert may carry; keeps a job inside one queue invocation and one storage value. */
export const MAX_OPERATIONS_PER_REVERT = 400;
