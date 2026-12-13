import { defineTool } from "@earendil-works/pi-coding-agent";
import { Type } from "typebox";
import { cancelMonitorFollowUp, monitorStatus, requestMonitorCheck, scheduleMonitorFollowUp } from "./monitor-store";

const result = (value: unknown) => ({ content: [{ type: "text" as const, text: JSON.stringify(value) }], details: {} });
export function createMonitorTools() {
  return [
    defineTool({ name: "monitor_status", label: "Monitor findings", description: "Read the monitoring agent's saved findings, pending checks, follow-ups and monitor settings for up to 20 projects; filter by projectId to inspect a particular project. Stored findings may be stale; inspect current execution evidence before repeating them.", parameters: Type.Object({ projectId: Type.Optional(Type.Integer({ minimum: 1 })) }), async execute(_id, args) { return result(monitorStatus(args.projectId, 20)); } }),
    defineTool({ name: "monitor_project", label: "Monitor project", description: "At the user's request, queue a read-only background investigation now, schedule a follow-up, or cancel that project's follow-up. This never starts a crawler or edits a project. A next_run follow-up fires after the next new execution finishes, or at the deadline. Do not schedule without the user's instruction.", parameters: Type.Object({
      projectId: Type.Integer({ minimum: 1 }), action: Type.Union([Type.Literal("now"), Type.Literal("follow_up"), Type.Literal("next_run"), Type.Literal("cancel_follow_up")]),
      minutes: Type.Optional(Type.Integer({ minimum: 1, maximum: 10080 })), reason: Type.Optional(Type.String({ minLength: 1, maxLength: 500 })),
    }), async execute(_id, args) {
      if (args.action === "now") requestMonitorCheck(args.projectId);
      else if (args.action === "cancel_follow_up") cancelMonitorFollowUp(args.projectId);
      else scheduleMonitorFollowUp(args.projectId, args.minutes ?? 1440, args.action === "next_run", args.reason || "Review the project's next execution.");
      return result({ projectId: args.projectId, action: args.action, saved: true });
    } }),
  ];
}
