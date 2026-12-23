import type { TenantContext } from "../../ai-business-director-core/src/ports";
import { evaluateForecasts, type ForecastLearningReport } from "../../ai-business-director-learning/src/forecast-learning";
import { PostgresForecastRepository } from "./forecasts";

/**
 * Computes forecast accuracy from persisted, tenant-scoped forecasts and actuals.
 * Evaluation is descriptive only: it never changes historical forecasts or trains
 * a model. Missing legacy evidence is surfaced as an exclusion count.
 */
export class PostgresForecastLearningService {
  constructor(private readonly forecasts: PostgresForecastRepository) {}

  async evaluate(context: TenantContext, evaluatedAt = context.now): Promise<ForecastLearningReport & {
    excludedLegacyForecasts: number;
  }> {
    const inputs = await this.forecasts.loadEvaluationInputs(context, evaluatedAt);
    const report = evaluateForecasts(context.tenantId, inputs.forecasts, inputs.observations, evaluatedAt);
    return { ...report, excludedLegacyForecasts: inputs.excludedLegacyForecasts };
  }
}
