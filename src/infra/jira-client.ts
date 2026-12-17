import api, { type Route } from '@forge/api';
import type { z } from 'zod';

import { logger } from './logger';

const REQUEST_TIMEOUT_MS = 20_000;

const RETRYABLE_STATUSES: ReadonlySet<number> = new Set([429, 502, 503, 504]);

const MAX_ATTEMPTS = 3;

const BACKOFF_BASE_MS = 400;

/** A Jira REST call that failed, with the status and Jira's own error text so callers can explain it. */
export class JiraRequestError extends Error {
    public readonly status: number;
    public readonly path: string;

    public constructor(path: string, status: number, detail: string) {
        super(`Jira ${String(status)} on ${path}: ${detail}`);
        this.name = 'JiraRequestError';
        this.status = status;
        this.path = path;
    }
}

/** Who the call runs as. Reverts and reads run as the app; nothing here runs as the browser user. */
export type JiraIdentity = 'app' | 'user';

interface JiraCall {
    method?: 'GET' | 'POST' | 'PUT' | 'DELETE';
    body?: unknown;
    headers?: Record<string, string>;
}

const sleep = async (durationMs: number): Promise<void> => {
    await new Promise((resolve) => {
        setTimeout(resolve, durationMs);
    });
};

const withTimeout = async <T>(work: Promise<T>, path: string): Promise<T> => {
    const timeout = new Promise<never>((_resolve, reject) => {
        setTimeout(() => {
            reject(new JiraRequestError(path, 504, `no answer within ${String(REQUEST_TIMEOUT_MS)} ms`));
        }, REQUEST_TIMEOUT_MS);
    });

    return Promise.race([work, timeout]);
};

/**
 * The one way Black Box talks to Jira: retries throttling and gateway errors with backoff,
 * times out every call, parses the response body against a schema, and turns failures into
 * {@link JiraRequestError}s that carry Jira's message.
 */
export const requestJira = async <S extends z.ZodType>(
    path: Route,
    schema: S | null,
    call: JiraCall = {},
    identity: JiraIdentity = 'app',
    attempt = 1,
): Promise<z.infer<S> | null> => {
    const requester = identity === 'app' ? api.asApp() : api.asUser();
    const headers = {
        Accept: 'application/json',
        ...(call.body === undefined ? {} : { 'Content-Type': 'application/json' }),
        ...call.headers,
    };

    const response = await withTimeout(
        requester.requestJira(path, {
            method: call.method ?? 'GET',
            headers,
            ...(call.body === undefined ? {} : { body: JSON.stringify(call.body) }),
        }),
        path.value,
    );

    if (RETRYABLE_STATUSES.has(response.status) && attempt < MAX_ATTEMPTS) {
        const retryAfterSeconds = Number(response.headers.get('Retry-After'));
        const waitMs =
            Number.isFinite(retryAfterSeconds) && retryAfterSeconds > 0 ? retryAfterSeconds * 1000 : BACKOFF_BASE_MS * 2 ** attempt;

        logger.warn('jira.retry', { path: path.value, status: response.status, attempt, waitMs });
        await sleep(waitMs);

        return requestJira(path, schema, call, identity, attempt + 1);
    }

    if (!response.ok) {
        const detail = await response.text();

        throw new JiraRequestError(path.value, response.status, detail.slice(0, 500));
    }

    if (schema === null || response.status === 204) {
        return null;
    }

    const parsed = schema.safeParse(await response.json());

    if (!parsed.success) {
        throw new JiraRequestError(path.value, 502, `unexpected response shape: ${parsed.error.message.slice(0, 300)}`);
    }

    return parsed.data;
};

/** Like {@link requestJira}, for calls whose response must have a body. */
export const fetchJira = async <S extends z.ZodType>(
    path: Route,
    schema: S,
    call: JiraCall = {},
    identity: JiraIdentity = 'app',
): Promise<z.infer<S>> => {
    const body = await requestJira(path, schema, call, identity);

    if (body === null) {
        throw new JiraRequestError(path.value, 502, 'expected a response body');
    }

    return body;
};
