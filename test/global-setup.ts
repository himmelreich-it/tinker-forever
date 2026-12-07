import type { TestProject } from 'vitest/node';
import { connect } from '../src/db/client.ts';
import { migrate } from '../src/db/migrate.ts';
import { adminConnection, localUrl, PREFIX, templateName } from './pg.ts';

declare module 'vitest' {
  export interface ProvidedContext {
    templateDb: string;
  }
}

function alive(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
}

/**
 * Build this run's migrated template database; every test database is copied from it.
 * Drops databases left behind by earlier runs whose process is gone.
 */
export default async function setup(project: TestProject): Promise<() => Promise<void>> {
  const admin = adminConnection();
  try {
    await admin`select 1`;
  } catch (error) {
    await admin.end();
    throw new Error(`No dev Postgres on localhost: run \`pnpm db:up\` first. (${(error as Error).message})`);
  }
  const template = templateName();
  try {
    const existing = await admin<{ datname: string }[]>`
      select datname from pg_database where starts_with(datname, ${PREFIX})`;
    for (const { datname } of existing) {
      const pid = Number(datname.slice(PREFIX.length).split('_')[0]);
      if (!alive(pid) || datname === template) {
        await admin.unsafe(`drop database if exists ${datname} with (force)`);
      }
    }
    await admin.unsafe(`create database ${template}`);
  } finally {
    await admin.end();
  }

  const sql = connect(localUrl(template), { max: 1 });
  try {
    await migrate(sql);
  } finally {
    await sql.end();
  }
  project.provide('templateDb', template);

  return async () => {
    const a = adminConnection();
    try {
      await a.unsafe(`drop database if exists ${template} with (force)`);
    } finally {
      await a.end();
    }
  };
}
