/**
 * The Worker: reads a request into the rules and writes their answer.
 * The only folder that may import anything of Cloudflare's.
 */

import { HEALTH_ROUTE, SPEAKS } from "../../src/contracts/index.js";
import { health } from "../rules/health.js";

function answer(status: number, body?: unknown, more?: Record<string, string>): Response {
  const headers = new Headers({ [SPEAKS]: "1", "Cache-Control": "no-store", ...more });
  if (body === undefined) return new Response(null, { status, headers });
  headers.set("Content-Type", "application/json");
  return new Response(JSON.stringify(body), { status, headers });
}

export default {
  fetch(request: Request): Response {
    const { pathname } = new URL(request.url);
    if (pathname !== HEALTH_ROUTE) return answer(404);
    if (request.method !== "GET") return answer(405, undefined, { Allow: "GET" });
    return answer(200, health());
  },
};
