import "reflect-metadata";
import { NestFactory } from "@nestjs/core";
import { AppModule } from "./app.module";
import { APP_CONFIG, AppConfig } from "./config/app-config";
import { QUERY_EMBEDDER, QueryEmbedder } from "./retrieval/types";
import { warmUpEmbedder } from "./retrieval/warm-up";

async function bootstrap(): Promise<void> {
  const app = await NestFactory.create(AppModule);
  app.enableShutdownHooks();
  const config = app.get<AppConfig>(APP_CONFIG);
  await app.listen(config.port);
  console.log(`api listening on http://localhost:${config.port}`);
  // After listen(), not before: the api answers /health at once while the model loads.
  void warmUpEmbedder(app.get<QueryEmbedder>(QUERY_EMBEDDER));
}

void bootstrap();
