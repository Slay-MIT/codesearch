import { Module } from "@nestjs/common";
import { ConfigModule } from "./config/config.module";
import { HealthController } from "./health/health.controller";
import { RetrievalModule } from "./retrieval/retrieval.module";
import { SearchController } from "./search/search.controller";
import { SearchService } from "./search/search.service";

@Module({
  imports: [ConfigModule, RetrievalModule],
  controllers: [HealthController, SearchController],
  providers: [SearchService],
})
export class AppModule {}
