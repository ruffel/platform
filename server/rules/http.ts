/**
 * The rules over HTTP: reads a request into an {@link Ask} and writes the
 * rules' {@link Answer} back (specs/sync.md § The server). It uses only what
 * every runtime with `fetch` has, so the contract runs through here in Node
 * over a database in memory and over D1.
 */

import {
  HEALTH_ROUTE,
  LIMITS,
  type Limits,
  SPEAKS,
  SYNC_ROUTE,
} from "../../src/contracts/index.js";
import { health } from "./health.js";
import { type Answer, answer, type StreamDb } from "./streams.js";

/** The log's path: the id is exactly one segment under the route. */
const PATH = new RegExp(`^${SYNC_ROUTE}/([^/]+)$`);

/** An answer of the server's own, carrying the header that says so. */
export function written(result: Answer, more?: Record<string, string>): Response {
  return new Response(result.body === undefined ? null : JSON.stringify(result.body), {
    status: result.status,
    headers: {
      "Content-Type": "application/json",
      // A cached page of the log is a device told nothing is new.
      "Cache-Control": "no-store",
      "X-Content-Type-Options": "nosniff",
      [SPEAKS]: "1",
      ...more,
    },
  });
}

/** A request's body as text, or nothing once it runs past `most` bytes. */
async function bodyText(request: Request, most: number): Promise<string | null> {
  if (!request.body) return "";
  const reader = request.body.getReader();
  const decoder = new TextDecoder();
  let text = "";
  let read = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    read += value.byteLength;
    if (read > most) {
      await reader.cancel();
      return null;
    }
    text += decoder.decode(value, { stream: true });
  }
  return text + decoder.decode();
}

export interface RespondOptions {
  limits?: Partial<Limits>;
  now?: () => number;
}

/**
 * Answer a request for the log or for the server's health, or nothing
 * where the path is neither.
 */
export async function respond(
  request: Request,
  db: StreamDb,
  options: RespondOptions = {},
): Promise<Response | null> {
  const url = new URL(request.url);
  if (url.pathname === HEALTH_ROUTE) {
    if (request.method !== "GET") return written({ status: 405 }, { Allow: "GET" });
    return written({ status: 200, body: health() });
  }
  const match = PATH.exec(url.pathname);
  if (!match?.[1]) return null;
  // An id is base64url and never escaped; one that does not decode is no
  // request a device makes, and decoding it would throw.
  let stream: string;
  try {
    stream = decodeURIComponent(match[1]);
  } catch {
    return written({ status: 400 });
  }
  const limits = { ...LIMITS, ...options.limits };

  let body: unknown = null;
  if (request.method === "POST" || request.method === "PUT") {
    // Refused by its length before it is read: a host takes bodies far
    // past this, and parsing one costs time only to be refused after.
    const length = Number(request.headers.get("Content-Length") ?? "");
    if (Number.isFinite(length) && length > limits.body + 1024) {
      return written({ status: 413 });
    }
    // And held to it as it is read: a body need not say its length first.
    const text = await bodyText(request, limits.body + 1024);
    if (text === null) return written({ status: 413 });
    try {
      body = JSON.parse(text);
    } catch {
      // Not JSON: the rules refuse a body that is nothing.
    }
  }

  const after = url.searchParams.get("after");
  const place = after !== null && /^\d{1,15}$/.test(after) ? Number(after) : null;

  return written(
    await answer(
      db,
      {
        method: request.method,
        stream,
        bearer: (request.headers.get("Authorization") ?? "").replace(/^Bearer\s+/i, ""),
        after: place,
        body,
      },
      { limits, now: options.now ?? Date.now },
    ),
  );
}
