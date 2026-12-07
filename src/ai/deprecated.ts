/**
 * Deprecated exports of the AI module: internal helpers that were exported by mistake. Each keeps working and logs
 * one warning per process naming its replacement, until it is removed before 1.0 (listed in docs/support.md).
 */
import { warnDeprecated } from "../warn-deprecated.ts";
import { extractJson as extractJsonImpl } from "./index.ts";

/**
 * @deprecated Internal helper, removed before 1.0. Use structured output, `ai.generate({ output: t.object({...}) })`,
 * which validates the answer, or `JSON.parse` for text you know is JSON.
 */
export function extractJson(text: string): unknown {
  warnDeprecated("extractJson", "Use ai.generate({ output }) for structured output, or JSON.parse.");
  return extractJsonImpl(text);
}
