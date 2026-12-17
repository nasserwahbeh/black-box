import type { IncidentView } from '../../../../src/contract';
import { formatDay, formatDuration, pluralize } from '../format';
import { ActorAvatar, Lozenge } from '../shared/primitives';
import { ChangeLog } from './change-log';
import { FlightPath } from './flight-path';
import { RevertFlow } from './revert-flow';

/** Confidence lozenge shared by the list and the detail view. */
export function ConfidenceLozenge({ confidence }: { confidence: IncidentView['confidence'] }) {
    return confidence === 'certain' ? <Lozenge tone="danger">Agent account</Lozenge> : <Lozenge tone="warning">Machine speed</Lozenge>;
}

/** One incident: who and why, the flight path, every change, and the undo. */
export function IncidentDetail({ incident, focusIssueKey }: { incident: IncidentView; focusIssueKey?: string }) {
    const hasCreatedIssues = incident.changes.some((change) => change.kind === 'issue-created');

    return (
        <article className="incident-detail" aria-label={`Incident by ${incident.actor.displayName}`}>
            <header className="incident-header">
                <ActorAvatar actor={incident.actor} />
                <div className="incident-heading">
                    <h2 className="incident-title">
                        {incident.actor.displayName} <ConfidenceLozenge confidence={incident.confidence} />
                    </h2>
                    <p className="muted">
                        {formatDay(incident.startedAt)} · {formatDuration(incident.endedAt - incident.startedAt)} ·{' '}
                        {pluralize(incident.agentChangeCount, 'change')} by the agent ·{' '}
                        {pluralize(incident.cascadeChangeCount, 'automation reaction')} · {pluralize(incident.issues.length, 'work item')}
                    </p>
                </div>
            </header>
            <p className="incident-reason">{incident.reason}</p>
            {incident.laterEditors.length > 0 ? (
                <p className="callout">
                    {incident.laterEditors.map((actor) => actor.displayName).join(', ')} edited some of these work items afterwards. Black
                    Box keeps their changes and only undoes what the agent and its automation did.
                </p>
            ) : null}
            <RevertFlow incidentId={incident.id} hasCreatedIssues={hasCreatedIssues} />
            {focusIssueKey === undefined ? <FlightPath incident={incident} /> : null}
            <ChangeLog incident={incident} focusIssueKey={focusIssueKey} />
        </article>
    );
}
