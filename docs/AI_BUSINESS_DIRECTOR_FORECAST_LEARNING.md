# Forecast Learning and Calibration

## Purpose
Forecast Learning compares previously issued, evidence-backed forecasts with observations recorded after their forecast horizons. It makes forecast quality measurable without rewriting history or claiming that past accuracy guarantees future results.

## Metrics
- Mean Absolute Error (MAE) in the metric's native unit.
- Mean Absolute Percentage Error (MAPE), excluding zero actual values.
- Prediction interval coverage when both lower and upper bounds were supplied.
- Error grouped by confidence bands.

## Integrity rules
- Every forecast and observation is tenant-bound.
- Forecast IDs and canonical observations are unique.
- Metric key and unit must match.
- An observation must be timestamped after the forecast horizon and no later than evaluation time.
- Forecasts require source evidence and explicit assumptions.
- Missing observations yield null metrics, not zero accuracy.
- Historical records are evaluated, not mutated.

## Boundaries
This is a deterministic evaluation package, not model training, causal attribution, or an automated strategy optimizer. The host must persist immutable forecast records and trusted observations, enforce access control, and decide whether a measured calibration signal is statistically useful before changing future confidence estimates.
