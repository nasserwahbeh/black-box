import { router } from '@forge/bridge';

import type { ChangeView, IncidentView } from '../../../../src/contract';
import { formatClock, formatDuration, truncateText } from '../format';
import { Lozenge } from '../shared/primitives';

const describeValues = (change: ChangeView) => {
    if (change.kind !== 'field') {
        return null;
    }

    return (
        <span className="change-values">
            <span className="value-before">{truncateText(change.fromText, 60)}</span>
            <span aria-hidden="true"> → </span>
            <span className="visually-hidden">changed to</span>
            <span className="value-after">{truncateText(change.toText, 60)}</span>
        </span>
    );
};

/**
 * Every change in the incident, grouped by work item, in the order it happened. With focusIssueKey (the work
 * item panel) only that item's changes are listed, with a count of the rest.
 */
export function ChangeLog({ incident, focusIssueKey }: { incident: IncidentView; focusIssueKey?: string | undefined }) {
    const byIssue = Map.groupBy(incident.changes, (change) => change.issueKey);
    const summaries = new Map(incident.issues.map((issue) => [issue.key, issue.summary]));
    const groups = [...byIssue].filter(([issueKey]) => focusIssueKey === undefined || issueKey === focusIssueKey);
    const otherCount = byIssue.size - groups.length;

    return (
        <div className="change-log">
            {groups.map(([issueKey, changes]) => (
                <section key={issueKey} className="change-group" aria-label={`Changes to ${issueKey}`}>
                    <header className="change-group-header">
                        <button type="button" className="issue-link" onClick={() => void router.open(`/browse/${issueKey}`)}>
                            {issueKey}
                        </button>
                        <span className="issue-summary">{summaries.get(issueKey) ?? ''}</span>
                    </header>
                    <ol className="change-rows">
                        {changes.map((change) => (
                            <li key={change.id} className="change-row">
                                <span className="change-time">{formatClock(change.occurredAt)}</span>
                                {change.origin === 'cascade' ? (
                                    <Lozenge tone="discovery">Automation +{formatDuration(change.lagMs ?? 0)}</Lozenge>
                                ) : (
                                    <Lozenge tone="warning">Agent</Lozenge>
                                )}
                                <span className="change-field">{change.fieldName}</span>
                                {describeValues(change)}
                            </li>
                        ))}
                    </ol>
                </section>
            ))}
            {otherCount > 0 ? (
                <p className="muted">The same incident also changed {otherCount} other work items. Undo restores all of them.</p>
            ) : null}
        </div>
    );
}
