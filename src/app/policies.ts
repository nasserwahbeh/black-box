import type { CascadePolicy } from '../domain/cascade';
import type { SessionPolicy } from '../domain/sessions';

/**
 * 10 changes a minute across 3 work items is faster than anyone edits by hand. A person's run ends at a pause of
 * 25 to 45 seconds, depending on its own cadence, and gives up a few trailing or leading changes set apart by a
 * shorter pause that is still far longer than that cadence. App accounts only split after 90 quiet seconds.
 */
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

/** Jira Automation usually reacts within seconds; two minutes covers queued and chained rules. */
export const CASCADE_POLICY: CascadePolicy = {
    reactionWindowMs: 120_000,
};

/** How far back the console looks by default, and the most it will look. */
export const DEFAULT_LOOKBACK_HOURS = 24;

export const MAX_LOOKBACK_HOURS = 24 * 7;

/** The most operations one revert may carry; keeps a job inside one queue invocation and one storage value. */
export const MAX_OPERATIONS_PER_REVERT = 400;
