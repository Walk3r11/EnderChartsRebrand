import { PrismaPg } from "@prisma/adapter-pg";
import { PrismaClient, type Prisma } from "./generated/prisma/client.js";

export { Prisma } from "./generated/prisma/client.js";

export interface DatabaseOptions {
  url: string;
  maxConnections: number;
  connectionTimeoutMs: number;
  statementTimeoutMs: number;
}

export type DatabaseClient = PrismaClient;
export type TransactionAccessCheck = (
  tx: Prisma.TransactionClient,
) => Promise<void>;

export function createDatabase(options: DatabaseOptions): DatabaseClient {
  const adapter = new PrismaPg({
    connectionString: options.url,
    max: options.maxConnections,
    connectionTimeoutMillis: options.connectionTimeoutMs,
    // Pin Prisma's timestamp decoder to the server connection's UTC TimeZone.
    options: "-c timezone=UTC",
    // A client deadline works with both direct and transaction-pooled endpoints.
    query_timeout: options.statementTimeoutMs,
  });

  return new PrismaClient({ adapter, errorFormat: "minimal" });
}

export async function checkDatabase(
  client: Pick<DatabaseClient, "$queryRaw">,
): Promise<boolean> {
  const [result] = await client.$queryRaw<Array<{ ready: boolean }>>`
    SELECT to_regclass('public.chart_definitions') IS NOT NULL
      AND to_regclass('public.track_recording_assignments') IS NOT NULL AS ready
  `;
  return result?.ready === true;
}
export {
  appendObservation,
  appendObservationInTransaction,
  selectObservation,
  selectObservationInTransaction,
} from "./phase3-observations.js";
export type { AppendObservationInput } from "./phase3-observations.js";
