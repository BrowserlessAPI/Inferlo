/**
 * Public exports that are deprecated: internal helpers that were exported by mistake. Each keeps working and logs
 * one warning per process naming its replacement, until it is removed before 1.0 (listed in docs/support.md).
 * The AI module's deprecated exports are in src/ai/deprecated.ts. Inferlo's own code imports the implementations from their modules, never these wrappers.
 */
import { docsUrl as docsUrlImpl } from "./errors.ts";
import { retryDelayMs as retryDelayMsImpl } from "./jobs.ts";
import { columnName as columnNameImpl } from "./model.ts";
import { warnDeprecated } from "./warn-deprecated.ts";

/**
 * @deprecated Internal helper, removed before 1.0. A failed job's retry delay is fixed: 10 seconds, doubling, at most
 * one hour (see docs/jobs.md); read `job.runAt` from `app.jobs.get(id)` to see when a retry runs.
 */
export function retryDelayMs(attempt: number): number {
  warnDeprecated("retryDelayMs", "Read a job's runAt from app.jobs.get(id) to see when its retry runs.");
  return retryDelayMsImpl(attempt);
}

/**
 * @deprecated Internal helper, removed before 1.0. `app.describe().models[i].fields[name].column` gives the column of
 * each field, as the database adapters name it.
 */
export function columnName(field: string): string {
  warnDeprecated("columnName", "Use the column of each field in app.describe().models.");
  return columnNameImpl(field);
}

/** @deprecated Internal helper, removed before 1.0. Use `error.docs` on an `InferloError`. */
export function docsUrl(code: string): string {
  warnDeprecated("docsUrl", "Use error.docs on an InferloError.");
  return docsUrlImpl(code);
}

