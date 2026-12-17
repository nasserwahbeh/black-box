import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';

import type { RevertJobView, RevertPlanView, SkippedView } from '../../../../src/contract';
import { revertJobQuery, revertPlanQuery, startRevert } from '../api';
import { formatClock, formatDay, pluralize, truncateText } from '../format';
import { ErrorState, Lozenge, SkeletonRows, type LozengeTone } from '../shared/primitives';

const SKIP_LABELS: Record<SkippedView['reason'], { label: string; tone: LozengeTone }> = {
    'edited-after': { label: 'Kept: edited by a person', tone: 'success' },
    drifted: { label: 'Kept: changed since', tone: 'neutral' },
    unsupported: { label: 'Not restorable yet', tone: 'neutral' },
    'already-restored': { label: 'Already restored', tone: 'neutral' },
    'issue-gone': { label: 'Work item gone', tone: 'neutral' },
    'no-permission': { label: 'No permission', tone: 'danger' },
};

const START_FAILURES: Record<string, string> = {
    'not-found': 'This incident could not be found any more. Refresh the list.',
    'nothing-to-do': 'Nothing left to restore: every change is already back or was edited by people afterwards.',
    'over-limit': 'This incident is too large to undo in one go.',
};

function PlanPreview({ plan }: { plan: RevertPlanView }) {
    return (
        <div className="plan-columns">
            <section aria-label="Changes that will be restored">
                <h4 className="plan-heading">Will restore · {plan.operations.length}</h4>
                <ul className="plan-list">
                    {plan.operations.map((operation, index) => (
                        <li key={`${operation.issueKey}-${operation.fieldName}-${String(index)}`} className="plan-row">
                            <span className="plan-issue">{operation.issueKey}</span>
                            <span className="plan-field">{operation.fieldName}</span>
                            <span className="change-values">
                                <span className="value-before">{truncateText(operation.currentText, 48)}</span>
                                <span aria-hidden="true"> → </span>
                                <span className="value-after">{truncateText(operation.restoredText, 48)}</span>
                            </span>
                        </li>
                    ))}
                </ul>
            </section>
            <section aria-label="Changes that will be kept">
                <h4 className="plan-heading">Will keep · {plan.skipped.length}</h4>
                {plan.skipped.length === 0 ? (
                    <p className="muted">Nobody edited these work items after the agent, so everything can be restored.</p>
                ) : (
                    <ul className="plan-list">
                        {plan.skipped.map((skip, index) => (
                            <li key={`${skip.issueKey}-${skip.fieldName}-${String(index)}`} className="plan-row plan-row-kept">
                                <span className="plan-issue">{skip.issueKey}</span>
                                <span className="plan-field">{skip.fieldName}</span>
                                <Lozenge tone={SKIP_LABELS[skip.reason].tone}>{SKIP_LABELS[skip.reason].label}</Lozenge>
                                <span className="plan-detail">
                                    {skip.detail}
                                    {skip.blockingAt === null ? null : ` (${formatDay(skip.blockingAt)})`}
                                </span>
                            </li>
                        ))}
                    </ul>
                )}
            </section>
        </div>
    );
}

function JobProgress({ jobId, onFinished }: { jobId: string; onFinished: () => void }) {
    const job = useQuery(revertJobQuery(jobId));
    const view: RevertJobView | null | undefined = job.data;

    if (job.isError) {
        return <ErrorState error={job.error} onRetry={() => void job.refetch()} />;
    }

    if (view === undefined || view === null) {
        return <SkeletonRows count={2} label="Starting the revert" />;
    }

    const count = (outcome: string): number => view.results.filter((result) => result.outcome === outcome).length;
    const percent = view.total === 0 ? 100 : Math.round((view.results.length / view.total) * 100);
    const isFinished = view.status === 'done' || view.status === 'failed';

    return (
        <div className="job" aria-live="polite">
            <div className="job-header">
                <strong>{isFinished ? (view.status === 'done' ? 'Revert finished' : 'Revert stopped') : 'Reverting…'}</strong>
                <span className="muted">
                    {view.results.length} of {view.total} · {count('applied')} restored · {count('skipped')} kept · {count('failed')} failed
                </span>
            </div>
            <div className="progress" role="progressbar" aria-valuemin={0} aria-valuemax={100} aria-valuenow={percent}>
                <div className="progress-fill" style={{ inlineSize: `${String(percent)}%` }} />
            </div>
            <ul className="plan-list">
                {view.results.map((result, index) => (
                    <li key={`${result.issueKey}-${String(index)}`} className="plan-row">
                        <span className="plan-issue">{result.issueKey}</span>
                        <span className="plan-field">{result.fieldName}</span>
                        <span className="result-outcome">
                            <Lozenge tone={result.outcome === 'applied' ? 'success' : result.outcome === 'failed' ? 'danger' : 'neutral'}>
                                {result.outcome === 'applied' ? 'Restored' : result.outcome === 'failed' ? 'Failed' : 'Kept'}
                            </Lozenge>
                            <span className="plan-detail">{result.detail}</span>
                        </span>
                    </li>
                ))}
            </ul>
            {isFinished ? (
                <div className="job-footer">
                    <span className="muted">
                        Finished {view.finishedAt === null ? '' : formatClock(view.finishedAt)}. Every write is tagged in Jira history as
                        "Reverted by Black Box".
                    </span>
                    <button type="button" className="button button-subtle" onClick={onFinished}>
                        Done
                    </button>
                </div>
            ) : null}
        </div>
    );
}

/** Preview, confirm, and watch the undo of one incident. Nothing is written until the person confirms. */
export function RevertFlow({
    incidentId,
    hasCreatedIssues,
    revertedAt,
}: {
    incidentId: string;
    hasCreatedIssues: boolean;
    revertedAt: number | null;
}) {
    const queryClient = useQueryClient();
    const [isPreviewing, setIsPreviewing] = useState(false);
    const [shouldDeleteCreatedIssues, setShouldDeleteCreatedIssues] = useState(false);
    const [jobId, setJobId] = useState<string | null>(null);
    const plan = useQuery({ ...revertPlanQuery(incidentId, shouldDeleteCreatedIssues), enabled: isPreviewing && jobId === null });

    const start = useMutation({
        mutationFn: () => startRevert(incidentId, shouldDeleteCreatedIssues),
        onSuccess: (outcome) => {
            if ('job' in outcome) {
                setJobId(outcome.job.id);
            }
        },
    });

    const finish = () => {
        setJobId(null);
        setIsPreviewing(false);
        void queryClient.invalidateQueries();
    };

    if (jobId !== null) {
        return <JobProgress jobId={jobId} onFinished={finish} />;
    }

    if (!isPreviewing) {
        return (
            <div className="revert-cta">
                <button
                    type="button"
                    className="button button-primary"
                    onClick={() => {
                        setIsPreviewing(true);
                    }}
                >
                    Preview undo
                </button>
                <span className="muted">
                    {revertedAt === null
                        ? 'See exactly what will be restored and what will be kept before anything changes.'
                        : `Undone ${formatDay(revertedAt)}. Preview again to confirm nothing is left to restore.`}
                </span>
            </div>
        );
    }

    if (plan.isError) {
        return <ErrorState error={plan.error} onRetry={() => void plan.refetch()} />;
    }

    if (plan.data === undefined) {
        return <SkeletonRows count={4} label="Working out the undo plan" />;
    }

    if (plan.data === null) {
        return <p className="muted">This incident is no longer in Jira's recent history. Refresh the list.</p>;
    }

    const failure = start.data !== undefined && 'failure' in start.data ? (START_FAILURES[start.data.failure] ?? start.data.failure) : null;

    return (
        <div className="revert-flow">
            <PlanPreview plan={plan.data} />
            {hasCreatedIssues ? (
                <label className="checkbox">
                    <input
                        type="checkbox"
                        checked={shouldDeleteCreatedIssues}
                        onChange={(event) => {
                            setShouldDeleteCreatedIssues(event.target.checked);
                        }}
                    />
                    Also delete work items the agent created, when nobody else has touched them
                </label>
            ) : null}
            {failure === null ? null : (
                <p className="inline-error" role="alert">
                    {failure}
                </p>
            )}
            {start.isError ? (
                <ErrorState
                    error={start.error}
                    onRetry={() => {
                        start.mutate();
                    }}
                />
            ) : null}
            <div className="revert-actions">
                <button
                    type="button"
                    className="button button-danger"
                    disabled={plan.data.operations.length === 0 || plan.data.isOverLimit || start.isPending}
                    onClick={() => {
                        start.mutate();
                    }}
                >
                    {start.isPending ? 'Starting…' : `Restore ${pluralize(plan.data.operations.length, 'change')}`}
                </button>
                <button
                    type="button"
                    className="button button-subtle"
                    onClick={() => {
                        setIsPreviewing(false);
                    }}
                >
                    Cancel
                </button>
                {plan.data.isOverLimit ? <span className="inline-error">More than 400 changes; narrow the incident first.</span> : null}
            </div>
        </div>
    );
}
