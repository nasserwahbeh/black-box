import { useQuery } from '@tanstack/react-query';
import { useState } from 'react';

import type { IncidentView } from '../../../../src/contract';
import { overviewQuery } from '../api';
import { formatDay, formatRelative, pluralize } from '../format';
import { ConfidenceLozenge, IncidentDetail } from '../incident/incident-detail';
import { ActorAvatar, EmptyState, ErrorState, SkeletonRows, Stat } from '../shared/primitives';

const WINDOWS: { hours: number; label: string }[] = [
    { hours: 6, label: '6 hours' },
    { hours: 24, label: '24 hours' },
    { hours: 72, label: '3 days' },
    { hours: 168, label: '7 days' },
];

function IncidentList({
    incidents,
    selectedId,
    onSelect,
    now,
}: {
    incidents: IncidentView[];
    selectedId: string | null;
    onSelect: (incidentId: string) => void;
    now: number;
}) {
    return (
        <ul className="incident-list" aria-label="Agent incidents">
            {incidents.map((incident) => (
                <li key={incident.id}>
                    <button
                        type="button"
                        className={`incident-card ${incident.id === selectedId ? 'incident-card-selected' : ''}`}
                        aria-current={incident.id === selectedId}
                        onClick={() => {
                            onSelect(incident.id);
                        }}
                    >
                        <ActorAvatar actor={incident.actor} size="small" />
                        <span className="incident-card-body">
                            <span className="incident-card-title">
                                {incident.actor.displayName} <ConfidenceLozenge confidence={incident.confidence} />
                            </span>
                            <span className="muted">
                                {pluralize(incident.issues.length, 'work item')} · {pluralize(incident.agentChangeCount, 'change')} ·{' '}
                                {pluralize(incident.cascadeChangeCount, 'reaction')}
                            </span>
                            <span className="muted" title={formatDay(incident.startedAt)}>
                                {formatRelative(incident.startedAt, now)}
                            </span>
                        </span>
                    </button>
                </li>
            ))}
        </ul>
    );
}

/** Black Box's own Jira page: every agent incident in a time window, and the selected one in full. */
export function ConsolePage() {
    const [hours, setHours] = useState(24);
    const [selectedId, setSelectedId] = useState<string | null>(null);
    const overview = useQuery(overviewQuery(hours));
    const incidents = overview.data?.incidents ?? [];
    const selected = incidents.find((incident) => incident.id === selectedId) ?? incidents[0] ?? null;

    return (
        <main className="console">
            <header className="console-header">
                <div className="brand">
                    <img src="./icon.svg" alt="" className="brand-icon" />
                    <div>
                        <h1 className="brand-title">Flight recorder for AI agents</h1>
                        <p className="muted">
                            Find what an agent and its automation chain changed in Jira, and undo it without touching anyone else's work.
                        </p>
                    </div>
                </div>
                <div className="toolbar" role="group" aria-label="Time window">
                    {WINDOWS.map((window) => (
                        <button
                            key={window.hours}
                            type="button"
                            className={`button ${hours === window.hours ? 'button-selected' : 'button-subtle'}`}
                            aria-pressed={hours === window.hours}
                            onClick={() => {
                                setHours(window.hours);
                            }}
                        >
                            {window.label}
                        </button>
                    ))}
                    <button
                        type="button"
                        className="button button-subtle"
                        onClick={() => void overview.refetch()}
                        disabled={overview.isFetching}
                    >
                        {overview.isFetching ? 'Scanning…' : 'Refresh'}
                    </button>
                </div>
            </header>

            {overview.data === undefined ? null : (
                <section className="stats" aria-label="Summary">
                    <Stat value={overview.data.incidents.length} label="agent incidents" />
                    <Stat
                        value={new Set(overview.data.incidents.flatMap((incident) => incident.issues.map((issue) => issue.id))).size}
                        label="work items touched"
                    />
                    <Stat
                        value={overview.data.incidents.reduce((total, incident) => total + incident.cascadeChangeCount, 0)}
                        label="automation reactions"
                    />
                    <Stat
                        value={overview.data.scannedIssueCount}
                        label={overview.data.isTruncated ? 'work items scanned (limit reached)' : 'work items scanned'}
                    />
                </section>
            )}

            {overview.isError ? <ErrorState error={overview.error} onRetry={() => void overview.refetch()} /> : null}

            {overview.isPending ? (
                <div className="console-grid">
                    <SkeletonRows count={4} label="Reading Jira history" />
                    <SkeletonRows count={8} label="Reading Jira history" />
                </div>
            ) : null}

            {overview.isSuccess && incidents.length === 0 ? (
                <EmptyState title="No agent activity in this window">
                    <p>
                        Black Box read the history of {pluralize(overview.data.scannedIssueCount, 'recently updated work item')} and found
                        no bursts of changes faster than a person works, and no app accounts editing work items.
                    </p>
                    <p>Try a longer window, or come back after an agent has worked on your backlog.</p>
                </EmptyState>
            ) : null}

            {selected === null ? null : (
                <div className="console-grid">
                    <IncidentList
                        incidents={incidents}
                        selectedId={selected.id}
                        onSelect={setSelectedId}
                        now={overview.data?.generatedAt ?? 0}
                    />
                    <IncidentDetail key={selected.id} incident={selected} />
                </div>
            )}
        </main>
    );
}
