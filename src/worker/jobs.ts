import type { Db } from '../db/client.ts';

export type JobOutcome<T> = { ok: true; result: T } | { ok: false; error: unknown };

/**
 * Run `fn` as a named job and record its outcome in job_runs for the status page.
 * Never throws: a failure is recorded and returned, so one job can't stop the others.
 */
export async function runJob<T>(sql: Db, job: string, fn: () => Promise<{ result: T; message: string }>): Promise<JobOutcome<T>> {
  const [run] = await sql<{ id: number }[]>`insert into job_runs (job, started_at) values (${job}, now()) returning id`;
  try {
    const { result, message } = await fn();
    await sql`update job_runs set finished_at = now(), ok = true, message = ${message} where id = ${run?.id ?? 0}`;
    return { ok: true, result };
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    console.error(`${job} failed: ${message}`);
    await sql`update job_runs set finished_at = now(), ok = false, message = ${message} where id = ${run?.id ?? 0}`;
    return { ok: false, error };
  }
}
