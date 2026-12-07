import { Controller, Get, HttpException, HttpStatus } from "@nestjs/common";
import { ReadinessReport, ReadinessService } from "./readiness";

export interface HealthResponse {
  status: "ok";
  service: "api";
  uptimeSeconds: number;
}

/**
 * Two probes, two questions:
 * - `/health` (liveness): "is the process up?" Never touches a dependency, so a
 *   database outage can't make Kubernetes restart a healthy pod.
 * - `/ready` (readiness): "can it serve a search right now?" 503 takes the pod out
 *   of rotation without killing it.
 */
@Controller()
export class HealthController {
  constructor(private readonly readiness: ReadinessService) {}

  @Get("health")
  check(): HealthResponse {
    return { status: "ok", service: "api", uptimeSeconds: Math.round(process.uptime()) };
  }

  @Get("ready")
  async ready(): Promise<ReadinessReport> {
    const report = await this.readiness.check();
    // An object body is sent as-is, so callers still get the per-check detail on 503.
    if (!report.ready) throw new HttpException(report, HttpStatus.SERVICE_UNAVAILABLE);
    return report;
  }
}
