import { agent, createApp, t } from "@browserlessapi/inferlo";
import { mysql } from "@browserlessapi/inferlo/mysql";

export const summarize = agent("summarize", {
  model: "fast",
  input: t.object({ text: t.string() }),
});

export function createSupportApp(databaseUrl: string) {
  return createApp({ name: "support", db: mysql({ url: databaseUrl }), agents: [summarize], jobQueue: { store: "database" } });
}
