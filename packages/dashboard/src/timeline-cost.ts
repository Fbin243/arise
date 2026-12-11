export function formatTimelineCost(cost: number | undefined): string {
  if (cost === undefined) return "Cost not recorded";
  if (cost > 0 && cost < 0.001) return "<$0.001";
  return `$${cost.toFixed(3)}`;
}
