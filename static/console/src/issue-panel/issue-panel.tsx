import { useQuery } from '@tanstack/react-query';

import { issueActivityQuery } from '../api';
import { IncidentDetail } from '../incident/incident-detail';
import { EmptyState, ErrorState, SkeletonRows } from '../shared/primitives';

/** The panel on a work item: agent incidents from the last week that touched it, each with its own undo. */
export function IssuePanel() {
    const activity = useQuery(issueActivityQuery());

    if (activity.isError) {
        return <ErrorState error={activity.error} onRetry={() => void activity.refetch()} />;
    }

    if (activity.data === undefined) {
        return <SkeletonRows count={3} label="Reading this work item's history" />;
    }

    if (activity.data.incidents.length === 0) {
        return (
            <EmptyState title="No agent changes this week">
                <p>Nothing changed {activity.data.issueKey} at machine speed or from an app account in the last 7 days.</p>
            </EmptyState>
        );
    }

    return (
        <div className="issue-panel">
            {activity.data.incidents.map((incident) => (
                <IncidentDetail key={incident.id} incident={incident} focusIssueKey={activity.data.issueKey} />
            ))}
        </div>
    );
}
