import { Controller, Get } from "@nestjs/common";

export interface HealthResponse {
  status: "ok";
  service: "api";
  uptimeSeconds: number;
}

/**
 * Liveness only: "the process is up and serving HTTP". A readiness check
 * (OpenSearch/Postgres/Redis reachable) is added alongside the retrieval
 * clients, so it can reuse their connections.
 */
@Controller("health")
export class HealthController {
  @Get()
  check(): HealthResponse {
    return { status: "ok", service: "api", uptimeSeconds: Math.round(process.uptime()) };
  }
}
