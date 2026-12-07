import { Module } from "@nestjs/common";
import type { Pool } from "pg";
import { APP_CONFIG, AppConfig } from "../config/app-config";
import { PG_POOL, RetrievalModule } from "../retrieval/retrieval.module";
import { QUERY_EMBEDDER, QueryEmbedder } from "../retrieval/types";
import { HealthController } from "./health.controller";
import {
  READINESS_CHECKS,
  ReadinessCheck,
  ReadinessService,
  embeddingModelCheck,
  opensearchCheck,
  postgresCheck,
} from "./readiness";

@Module({
  imports: [RetrievalModule],
  controllers: [HealthController],
  providers: [
    {
      // Reuses the retrieval module's pool and embedder, so /ready probes the
      // very connections and model instance that real queries use.
      provide: READINESS_CHECKS,
      inject: [APP_CONFIG, PG_POOL, QUERY_EMBEDDER],
      useFactory: (cfg: AppConfig, pool: Pool, embedder: QueryEmbedder): ReadinessCheck[] => [
        opensearchCheck(cfg.opensearchHost, cfg.opensearchIndex),
        postgresCheck(pool),
        embeddingModelCheck(embedder),
      ],
    },
    {
      provide: ReadinessService,
      inject: [READINESS_CHECKS],
      useFactory: (checks: ReadinessCheck[]) => new ReadinessService(checks),
    },
  ],
})
export class HealthModule {}
