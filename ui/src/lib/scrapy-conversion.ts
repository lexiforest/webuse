export type ConversionBehavior = "preserve" | "adapt";

export function conversionPrompt(behavior: ConversionBehavior) {
  return [
    "Convert this entire Scrapy project to the Webuse Python framework using the webuse-scrapy-migration skill.",
    behavior === "preserve"
      ? "Preserve existing crawl and output behavior. Report any required behavior you cannot preserve."
      : "You may adapt the implementation to Webuse conventions. Preserve the crawler's purpose and output contract, and explain all behavior changes.",
    "Convert every registered spider and its supporting settings, helpers, middleware, and pipelines. Work in this project workspace.",
    "Use source inspection, import/configuration checks, and focused tests or saved responses. Do not run a full crawl or require the original spiders to finish.",
    "Report what was converted, changed intentionally, blocked, and unverified. Do not replace missing behavior with placeholders or claim untested production equivalence.",
  ].join("\n\n");
}

export const conversionStarter = "Convert this Scrapy project to Webuse. First ask whether its existing behavior must be preserved or may be adapted. Use the webuse-scrapy-migration skill and focused validation; do not run a full crawl.";
