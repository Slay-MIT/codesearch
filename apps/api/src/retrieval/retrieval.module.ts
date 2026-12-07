import { Inject, Module, OnModuleDestroy } from "@nestjs/common";
import { Pool } from "pg";
import { APP_CONFIG, AppConfig } from "../config/app-config";
import { OpenSearchFacetSource } from "./opensearch-facets";
import { OpenSearchLexicalRetriever } from "./opensearch-lexical.retriever";
import { PgvectorSemanticRetriever } from "./pgvector-semantic.retriever";
import { TransformersQueryEmbedder } from "./transformers-query-embedder";
import {
  FACET_SOURCE,
  LEXICAL_RETRIEVER,
  QUERY_EMBEDDER,
  QueryEmbedder,
  SEMANTIC_RETRIEVER,
} from "./types";

export const PG_POOL = Symbol("PG_POOL");
const DB_TIMEOUT_MS = 5000;

@Module({
  providers: [
    {
      provide: LEXICAL_RETRIEVER,
      inject: [APP_CONFIG],
      useFactory: (cfg: AppConfig) =>
        new OpenSearchLexicalRetriever(cfg.opensearchHost, cfg.opensearchIndex),
    },
    {
      provide: FACET_SOURCE,
      inject: [APP_CONFIG],
      useFactory: (cfg: AppConfig) => new OpenSearchFacetSource(cfg.opensearchHost, cfg.opensearchIndex),
    },
    {
      // Connects lazily on first query, so booting never needs Postgres up.
      provide: PG_POOL,
      inject: [APP_CONFIG],
      useFactory: (cfg: AppConfig) =>
        new Pool({
          connectionString: cfg.postgresDsn,
          max: 10,
          connectionTimeoutMillis: DB_TIMEOUT_MS,
          statement_timeout: DB_TIMEOUT_MS,
        }),
    },
    // One embedder per process: the model is loaded once, on the first query.
    { provide: QUERY_EMBEDDER, useFactory: () => new TransformersQueryEmbedder() },
    {
      provide: SEMANTIC_RETRIEVER,
      inject: [PG_POOL, QUERY_EMBEDDER],
      useFactory: (pool: Pool, embedder: QueryEmbedder) => new PgvectorSemanticRetriever(pool, embedder),
    },
  ],
  exports: [LEXICAL_RETRIEVER, SEMANTIC_RETRIEVER, QUERY_EMBEDDER, FACET_SOURCE, PG_POOL],
})
export class RetrievalModule implements OnModuleDestroy {
  constructor(@Inject(PG_POOL) private readonly pool: Pool) {}

  /** Release DB connections on shutdown (and between e2e test apps). */
  async onModuleDestroy(): Promise<void> {
    await this.pool.end();
  }
}
