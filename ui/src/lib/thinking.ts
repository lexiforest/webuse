export const thinkingLevels = ["off", "low", "medium", "high"] as const;
export type ThinkingLevel = typeof thinkingLevels[number];

export function isThinkingLevel(value: unknown): value is ThinkingLevel {
  return typeof value === "string" && thinkingLevels.includes(value as ThinkingLevel);
}
