import type {
  ChartKey,
  ChartResult,
  DailyResult,
  ProvisionalCoveragePolicy,
} from "@endercharts/chart-engine";

export type JsonValue =
  | null
  | boolean
  | number
  | string
  | readonly JsonValue[]
  | { readonly [key: string]: JsonValue };

export interface DayBasis {
  periodId: string;
  date: string;
  result: DailyResult;
  lineage: JsonValue;
  mayPublish: boolean;
  policy: ProvisionalCoveragePolicy | undefined;
}

export interface Candidate {
  chartKey: ChartKey;
  periodId: string;
  date: string;
  inputDigest: string;
  state: ChartResult["status"];
  entries: ChartResult["entries"];
  coverage: ChartResult["coverage"];
  basis: JsonValue;
}

export type AuthoritativeState = "finalized" | "corrected";

export type StoredEdition = Omit<Candidate, "state"> & {
  id: string;
  state: Candidate["state"] | AuthoritativeState;
};

export interface ChartTimeline {
  days: readonly DayBasis[];
  published: readonly StoredEdition[];
}

export interface PublicationItem {
  periodId: string;
  editionId: string;
  date: string;
  state: AuthoritativeState;
}

export interface PublicationCommand {
  chartKey: ChartKey;
  fromDate: string;
  kind: "publish" | "correct";
  actor: string;
  reason: string;
  requestKey: string;
  requestDigest: string;
  expectedHeads: readonly { periodId: string; editionId: string | null }[];
}

export type PublicationRecord = Omit<PublicationCommand, "expectedHeads"> & {
  editions: readonly PublicationItem[];
};

export interface ChartTransaction {
  loadTimeline(chartKey: ChartKey, through?: string): Promise<ChartTimeline>;
  saveEdition(candidate: Candidate): Promise<StoredEdition>;
  getEdition(id: string): Promise<StoredEdition | null>;
  getPublicationByRequest(
    requestKey: string,
  ): Promise<PublicationRecord | null>;

  // Verify expected heads, update the affected pointers, and record the request in this transaction.
  // An empty correction is valid and records a replayable request without pointer or edition events.
  publishBatch(
    items: readonly PublicationItem[],
    command: PublicationCommand,
  ): Promise<PublicationRecord>;
}

export interface ChartStore {
  transaction<Result>(
    run: (transaction: ChartTransaction) => Promise<Result>,
  ): Promise<Result>;
}
