/** Jira's own classification of an account, as returned on changelog authors and users. */
export type AccountType = 'atlassian' | 'app' | 'customer' | 'unknown';

/** Who a change is attributed to once Black Box has classified it. */
export type ActorRole = 'person' | 'app' | 'automation' | 'blackbox';

/** The account that made a change. */
export interface Actor {
    accountId: string;
    displayName: string;
    accountType: AccountType;
}

/** One field transition taken from a Jira changelog item. Ids live in `from`/`to`, labels in the `*String` pair. */
export interface FieldTransition {
    fieldId: string;
    fieldName: string;
    from: string | null;
    fromText: string | null;
    to: string | null;
    toText: string | null;
}

/** A recorded change. `kind` separates changelog field edits from events Jira keeps outside the changelog. */
export type ChangeKind = 'field' | 'issue-created' | 'comment-created';

/** One atomic, immutable entry in the flight recorder. */
export interface ChangeRecord {
    /** Deterministic id derived from Jira ids, so replaying the same event never creates a duplicate. */
    id: string;
    kind: ChangeKind;
    issueId: string;
    issueKey: string;
    projectKey: string;
    actor: Actor;
    occurredAt: number;
    /** Present when `kind` is `field`. */
    transition: FieldTransition | null;
    /** Present when `kind` is `comment-created`. */
    commentId: string | null;
}

/** How sure Black Box is that a burst of changes came from an agent and not a person at a keyboard. */
export type SessionConfidence = 'certain' | 'likely' | 'unlikely';

/** A burst of changes made by one actor, separated from its neighbours by a quiet gap. */
export interface Session {
    id: string;
    actor: Actor;
    startedAt: number;
    endedAt: number;
    changeIds: string[];
    issueKeys: string[];
    peakChangesPerMinute: number;
    confidence: SessionConfidence;
    reason: string;
    /** Changes the same account made around an agent run that look like the person's own work. They are never undone. */
    heldBackIds: string[];
}

/** A causal edge: `effectId` was most likely made by automation reacting to `causeId`. */
export interface CausalLink {
    causeId: string;
    effectId: string;
    lagMs: number;
}

/** A session together with every automation change it set off, directly or through other automation. */
export interface Incident {
    session: Session;
    cascadeIds: string[];
    links: CausalLink[];
}
