import type { ChangeView, IncidentView } from '../../../../src/contract';
import { formatClock, formatDuration, truncateText } from '../format';

const ROW_HEIGHT = 28;

const LABEL_WIDTH = 84;

const PLOT_WIDTH = 640;

const TOP_PADDING = 24;

const MAX_ROWS = 12;

const MARK_RADIUS = 5;

const describeChange = (change: ChangeView): string => {
    const lag = change.lagMs === null ? '' : ` (+${formatDuration(change.lagMs)} after its cause)`;
    const values = change.kind === 'field' ? `: ${truncateText(change.fromText, 40)} → ${truncateText(change.toText, 40)}` : '';

    return `${formatClock(change.occurredAt)} ${change.issueKey} ${change.fieldName}${values} by ${change.actor.displayName}${lag}`;
};

/**
 * The incident as a flight path: one row per work item, time across. Circles are the agent's own changes,
 * diamonds are automation reactions, and each curve joins a reaction to the change that set it off.
 */
export function FlightPath({ incident }: { incident: IncidentView }) {
    const rowKeys = [...new Set(incident.changes.map((change) => change.issueKey))].slice(0, MAX_ROWS);
    const hiddenRows = new Set(incident.changes.map((change) => change.issueKey)).size - rowKeys.length;
    const visible = incident.changes.filter((change) => rowKeys.includes(change.issueKey));
    const span = Math.max(incident.endedAt - incident.startedAt, 1000);
    const height = TOP_PADDING + rowKeys.length * ROW_HEIGHT + 8;

    const pointOf = (change: ChangeView) => ({
        x: LABEL_WIDTH + ((change.occurredAt - incident.startedAt) / span) * (PLOT_WIDTH - 16) + 8,
        y: TOP_PADDING + rowKeys.indexOf(change.issueKey) * ROW_HEIGHT + ROW_HEIGHT / 2,
    });

    const byId = new Map(visible.map((change) => [change.id, change]));

    return (
        <figure className="flight-path">
            <svg
                viewBox={`0 0 ${String(LABEL_WIDTH + PLOT_WIDTH)} ${String(height)}`}
                role="img"
                aria-label={`Timeline of ${String(visible.length)} changes across ${String(rowKeys.length)} work items`}
            >
                <text x={LABEL_WIDTH} y={14} className="flight-axis">
                    {formatClock(incident.startedAt)}
                </text>
                <text x={LABEL_WIDTH + PLOT_WIDTH} y={14} textAnchor="end" className="flight-axis">
                    {formatClock(incident.endedAt)} · {formatDuration(span)}
                </text>
                {rowKeys.map((issueKey, index) => (
                    <g key={issueKey}>
                        <line
                            x1={LABEL_WIDTH}
                            x2={LABEL_WIDTH + PLOT_WIDTH}
                            y1={TOP_PADDING + index * ROW_HEIGHT + ROW_HEIGHT / 2}
                            y2={TOP_PADDING + index * ROW_HEIGHT + ROW_HEIGHT / 2}
                            className="flight-lane"
                        />
                        <text x={0} y={TOP_PADDING + index * ROW_HEIGHT + ROW_HEIGHT / 2 + 4} className="flight-row-label">
                            {issueKey}
                        </text>
                    </g>
                ))}
                {visible.map((change) => {
                    const cause = change.causeId === null ? undefined : byId.get(change.causeId);

                    if (cause === undefined) {
                        return null;
                    }

                    const from = pointOf(cause);
                    const target = pointOf(change);
                    const bend = Math.max(12, (target.x - from.x) / 2);

                    return (
                        <path
                            key={`link-${change.id}`}
                            d={`M ${String(from.x)} ${String(from.y)} C ${String(from.x + bend)} ${String(from.y)}, ${String(target.x - bend)} ${String(target.y)}, ${String(target.x)} ${String(target.y)}`}
                            className="flight-link"
                        />
                    );
                })}
                {visible.map((change) => {
                    const point = pointOf(change);

                    return change.origin === 'cascade' ? (
                        <rect
                            key={change.id}
                            x={point.x - MARK_RADIUS}
                            y={point.y - MARK_RADIUS}
                            width={MARK_RADIUS * 2}
                            height={MARK_RADIUS * 2}
                            transform={`rotate(45 ${String(point.x)} ${String(point.y)})`}
                            className="flight-mark flight-mark-cascade"
                        >
                            <title>{describeChange(change)}</title>
                        </rect>
                    ) : (
                        <circle key={change.id} cx={point.x} cy={point.y} r={MARK_RADIUS} className="flight-mark flight-mark-agent">
                            <title>{describeChange(change)}</title>
                        </circle>
                    );
                })}
            </svg>
            <figcaption className="flight-legend">
                <span className="legend-item">
                    <span className="legend-swatch legend-agent" /> Agent change
                </span>
                <span className="legend-item">
                    <span className="legend-swatch legend-cascade" /> Automation reaction
                </span>
                {hiddenRows > 0 ? <span className="legend-item">and {hiddenRows} more work items below</span> : null}
            </figcaption>
        </figure>
    );
}
