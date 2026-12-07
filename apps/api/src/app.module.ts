import { Module } from "@nestjs/common";
import { ConfigModule } from "./config/config.module";
import { HealthModule } from "./health/health.module";
import { RetrievalModule } from "./retrieval/retrieval.module";
import { SearchController } from "./search/search.controller";
import { SearchService } from "./search/search.service";

@Module({
  imports: [ConfigModule, RetrievalModule, HealthModule],
  controllers: [SearchController],
  providers: [SearchService],
})
export class AppModule {}
