/**
 * Test databases on the local dev Postgres (`pnpm db:up`), never anywhere else.
 *
 * The URL is built here from fixed parts and never read from DATABASE_URL or
 * .env, so a test can't create or drop a database on a shared server.
 */
import { randomBytes } from 'node:crypto';
import { connect, type Db } from '../src/db/client.ts';

const HOST = '127.0.0.1';
const PORT = Number(process.env.TF_TEST_PG_PORT ?? 54329);
const USER = 'tf';
const PASSWORD = 'tf';

/** Name prefix of every test database; the pid after it says which run owns it. */
export const PREFIX = 'tf_test_';

export function templateName(pid = process.pid): string {
  return `${PREFIX}${pid}_template`;
}

export function localUrl(database: string): string {
  return `postgres://${USER}:${PASSWORD}@${HOST}:${PORT}/${database}`;
}

export function adminConnection(): Db {
  return connect(localUrl('postgres'), { max: 1 });
}

export interface TestDb {
  sql: Db;
  url: string;
  name: string;
  drop: () => Promise<void>;
}

/**
 * A fresh, migrated database copied from the run's template (see global-setup.ts).
 * `template` comes from `inject('templateDb')` in the test file.
 */
export async function createTestDb(template: string): Promise<TestDb> {
  const owner = /^tf_test_(\d+)_template$/.exec(template)?.[1];
  if (!owner) throw new Error(`not a test template: ${template}`);
  const name = `${PREFIX}${owner}_${randomBytes(4).toString('hex')}`;
  const admin = adminConnection();
  try {
    await admin.unsafe(`create database ${name} template ${template}`);
  } finally {
    await admin.end();
  }
  const url = localUrl(name);
  const sql = connect(url, { max: 4 });
  return {
    sql,
    url,
    name,
    drop: async () => {
      await sql.end();
      const a = adminConnection();
      try {
        await a.unsafe(`drop database if exists ${name} with (force)`);
      } finally {
        await a.end();
      }
    },
  };
}
