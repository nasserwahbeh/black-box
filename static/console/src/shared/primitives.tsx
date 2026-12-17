import type { ReactNode } from 'react';

import type { ActorView } from '../../../../src/contract';
import { getInitials } from '../format';

/** Tone of a status badge, mapped to Atlassian design tokens in CSS. */
export type LozengeTone = 'danger' | 'warning' | 'success' | 'information' | 'neutral' | 'discovery';

/** A small all-caps status badge. */
export function Lozenge({ tone, children }: { tone: LozengeTone; children: ReactNode }) {
    return <span className={`lozenge lozenge-${tone}`}>{children}</span>;
}

/** Initials avatar; apps get a square one so agents and people read differently at a glance. */
export function ActorAvatar({ actor, size = 'medium' }: { actor: ActorView; size?: 'small' | 'medium' }) {
    return (
        <span className={`avatar avatar-${size} ${actor.isApp ? 'avatar-app' : ''}`} aria-hidden="true">
            {getInitials(actor.displayName) || '?'}
        </span>
    );
}

/** Placeholder blocks shaped like the content that is loading. */
export function SkeletonRows({ count, label }: { count: number; label: string }) {
    return (
        <div className="skeleton-rows" role="status" aria-label={label}>
            {Array.from({ length: count }, (_unused, index) => (
                <div key={index} className="skeleton-row" />
            ))}
        </div>
    );
}

/** A deliberate empty state: what is missing, and why that is fine or what to do. */
export function EmptyState({ title, children }: { title: string; children: ReactNode }) {
    return (
        <div className="empty-state">
            <h3 className="empty-state-title">{title}</h3>
            <div className="empty-state-body">{children}</div>
        </div>
    );
}

/** A failure the person can act on. */
export function ErrorState({ error, onRetry }: { error: unknown; onRetry: () => void }) {
    const message = error instanceof Error ? error.message : 'Something went wrong.';

    return (
        <div className="error-state" role="alert">
            <p>{message}</p>
            <button type="button" className="button button-subtle" onClick={onRetry}>
                Try again
            </button>
        </div>
    );
}

/** A number with a caption, for the summary row. */
export function Stat({ value, label }: { value: number | string; label: string }) {
    return (
        <div className="stat">
            <span className="stat-value">{value}</span>
            <span className="stat-label">{label}</span>
        </div>
    );
}
