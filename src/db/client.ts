import postgres, { type Sql, type TransactionSql } from 'postgres';

export type Db = Sql;
/** Anything that runs queries: the pool or an open transaction. */
export type Querier = Sql | TransactionSql;

/**
 * Connect to Postgres. int8 (bigint, count(*)) comes back as a JS number:
 * copper amounts stay far below 2^53.
 */
export function connect(url: string, options: { max?: number } = {}): Db {
  return postgres(url, {
    max: options.max ?? 10,
    onnotice: () => {},
    types: {
      bigint: {
        to: 20,
        from: [20],
        parse: (value: string) => Number(value),
        serialize: (value: number) => String(value),
      },
    },
  });
}

export function databaseUrl(): string {
  const url = process.env.DATABASE_URL;
  if (!url) {
    throw new Error('Set DATABASE_URL (see .env.example). For local development: pnpm db:up, then use the URL in .env.example.');
  }
  return url;
}
