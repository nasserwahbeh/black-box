type LogLevel = 'debug' | 'info' | 'warn' | 'error';

type LogFields = Record<string, unknown>;

const describeError = (error: unknown): LogFields => {
    if (error instanceof Error) {
        return { errorName: error.name, errorMessage: error.message, errorStack: error.stack };
    }

    return { errorMessage: String(error) };
};

const writeLine = (level: LogLevel, event: string, fields: LogFields): void => {
    const line = JSON.stringify({ level, event, at: new Date().toISOString(), ...fields });

    // Forge only collects console output into `forge logs`; this file is the single place it is used.
    /* eslint-disable no-console */
    if (level === 'error') {
        console.error(line);

        return;
    }

    console.log(line);
    /* eslint-enable no-console */
};

/** Structured JSON logger. Every log line is one JSON object with a stable `event` name. */
export const logger = {
    debug: (event: string, fields: LogFields = {}): void => {
        writeLine('debug', event, fields);
    },
    // Standard log-level name, kept to match every log tooling's vocabulary.
    // eslint-disable-next-line id-denylist
    info: (event: string, fields: LogFields = {}): void => {
        writeLine('info', event, fields);
    },
    warn: (event: string, fields: LogFields = {}): void => {
        writeLine('warn', event, fields);
    },
    error: (event: string, error: unknown, fields: LogFields = {}): void => {
        writeLine('error', event, { ...fields, ...describeError(error) });
    },
};
