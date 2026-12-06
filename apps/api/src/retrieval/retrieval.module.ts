import { Module } from "@nestjs/common";
import { APP_CONFIG, AppConfig } from "../config/app-config";
import { OpenSearchLexicalRetriever } from "./opensearch-lexical.retriever";
import { LEXICAL_RETRIEVER } from "./types";

@Module({
  providers: [
    {
      provide: LEXICAL_RETRIEVER,
      inject: [APP_CONFIG],
      useFactory: (cfg: AppConfig) =>
        new OpenSearchLexicalRetriever(cfg.opensearchHost, cfg.opensearchIndex),
    },
  ],
  exports: [LEXICAL_RETRIEVER],
})
export class RetrievalModule {}
