import { Controller, Get, HttpException, HttpStatus, Logger } from "@nestjs/common";
import { CheckResult, ReadinessService } from "./readiness";

export interface HealthResponse {
  status: "ok";
  service: "api";
  uptimeSeconds: number;
}

export interface ReadinessResponse {
  ready: boolean;
  checks: Array<Omit<CheckResult, "error">>;
}

const logger = new Logger("Readiness");

/**
 * Two probes, two questions:
 * - `/health` (liveness): "is the process up?" Never touches a dependency, so a
 *   database outage can't make Kubernetes restart a healthy pod.
 * - `/ready` (readiness): "can it serve a search right now?" 503 takes the pod out
 *   of rotation without killing it. The response says which check failed, the log says why.
 */
@Controller()
export class HealthController {
  constructor(private readonly readiness: ReadinessService) {}

  @Get("health")
  check(): HealthResponse {
    return { status: "ok", service: "api", uptimeSeconds: Math.round(process.uptime()) };
  }

  @Get("ready")
  async ready(): Promise<ReadinessResponse> {
    const { ready, checks } = await this.readiness.check();
    const body = {
      ready,
      checks: checks.map(({ error, ...check }) => {
        if (error) logger.warn(`not ready, ${check.name}: ${error}`);
        return check;
      }),
    };
    // An object body is sent as-is, so callers still see which check failed on 503.
    if (!ready) throw new HttpException(body, HttpStatus.SERVICE_UNAVAILABLE);
    return body;
  }
}
