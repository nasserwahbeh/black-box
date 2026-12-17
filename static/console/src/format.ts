const TIME_FORMAT = new Intl.DateTimeFormat(undefined, { hour: '2-digit', minute: '2-digit', second: '2-digit' });

const DAY_FORMAT = new Intl.DateTimeFormat(undefined, {
    weekday: 'short',
    month: 'short',
    day: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
});

const RELATIVE_FORMAT = new Intl.RelativeTimeFormat(undefined, { numeric: 'auto' });

const RELATIVE_STEPS: [Intl.RelativeTimeFormatUnit, number][] = [
    ['day', 86_400_000],
    ['hour', 3_600_000],
    ['minute', 60_000],
];

/** `14:03:22` in the viewer's locale. */
export const formatClock = (epochMs: number): string => TIME_FORMAT.format(epochMs);

/** `Thu, Dec 17, 14:03` in the viewer's locale. */
export const formatDay = (epochMs: number): string => DAY_FORMAT.format(epochMs);

/** `5 minutes ago`, `yesterday`. */
export const formatRelative = (epochMs: number, now: number): string => {
    const elapsed = epochMs - now;
    const step = RELATIVE_STEPS.find(([, size]) => Math.abs(elapsed) >= size);

    return step === undefined ? 'just now' : RELATIVE_FORMAT.format(Math.round(elapsed / step[1]), step[0]);
};

/** `42s`, `3m 10s`. */
export const formatDuration = (durationMs: number): string => {
    const seconds = Math.max(0, Math.round(durationMs / 1000));

    return seconds < 60 ? `${String(seconds)}s` : `${String(Math.floor(seconds / 60))}m ${String(seconds % 60)}s`;
};

/** Two-letter initials for an avatar. */
export const getInitials = (displayName: string): string => {
    return displayName
        .split(/\s+/)
        .filter((part) => /^[\p{L}\p{N}]/u.test(part))
        .slice(0, 2)
        .map((part) => part[0]?.toUpperCase() ?? '')
        .join('');
};

/** Keeps long values such as descriptions to one readable line. */
export const truncateText = (text: string | null, maxLength: number): string => {
    if (text === null || text === '') {
        return 'empty';
    }

    const singleLine = text.replace(/\s+/g, ' ').trim();

    return singleLine.length > maxLength ? `${singleLine.slice(0, maxLength - 1)}…` : singleLine;
};

/** `1 change`, `3 changes`. */
export const pluralize = (count: number, singular: string, plural = `${singular}s`): string =>
    `${String(count)} ${count === 1 ? singular : plural}`;
