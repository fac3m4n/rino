import type { IncomingMessage, ServerResponse } from "node:http";
import { handle } from "./api/router.ts";

/** Vercel Node.js function entry: every /api/* request is rewritten here (see scripts/build-vercel.ts). */
export default function handler(req: IncomingMessage, res: ServerResponse): Promise<void> {
  return handle(req, res);
}
