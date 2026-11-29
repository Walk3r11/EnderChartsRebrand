import type { CatalogueProvider } from "./catalogue.js";
import type { StreamingProvider } from "./index.js";

/**
 * Replaceable boundary for a specifically permitted public source. Source
 * approval, request limits and data-use rights are checked before registration.
 * Phase 7.1 intentionally registers no scraper implementation.
 */
export interface PermittedPublicScraperAdapter
  extends CatalogueProvider, StreamingProvider {
  readonly key: "spotify" | "soundcloud";
  readonly authorizationRef: string;
}
