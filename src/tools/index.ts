// The logic behind each MCP tool. These functions take a ChurchMetricsClient and plain
// arguments and return plain objects, so they can be tested without a Worker or MCP, and
// reused by other front ends.

export * from "./compare";
export * from "./health";
export * from "./records";
export * from "./reference";
export { seriesSummary, weeklyTrend, comparePeriods, calculateRatio, MAX_PERIOD_WEEKS, MAX_TREND_WEEKS } from "./trends";
export { ToolInputError, MAX_RANGE_DAYS } from "./shared";
