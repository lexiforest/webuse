export type CreatedHomeProject = { requestMessageId: number; projectId: number; sessionId: number };

// Only the tab that submitted the request should follow a new handoff.
export function createdProjectHref(messages: { metadata?: { projectCreated?: CreatedHomeProject } }[], submittedMessageIds: ReadonlySet<number>) {
  for (const message of messages) {
    const created = message.metadata?.projectCreated;
    if (created && submittedMessageIds.has(created.requestMessageId)) return `/projects/${created.projectId}/threads/${created.sessionId}`;
  }
}
