import { Module } from "@nestjs/common";
import { ConfigModule } from "./config/config.module";
import { HealthController } from "./health/health.controller";
import { RetrievalModule } from "./retrieval/retrieval.module";
import { SearchController } from "./search/search.controller";

@Module({
  imports: [ConfigModule, RetrievalModule],
  controllers: [HealthController, SearchController],
})
export class AppModule {}
