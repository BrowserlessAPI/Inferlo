import { agent, createApp, t, type RedisClient } from "@browserlessapi/inferlo";

export const summarize = agent("summarize", {
  model: "fast",
  input: t.object({ text: t.string() }),
});

export function createSupportApp(redis: RedisClient) {
  return createApp({ name: "support", redis, agents: [summarize], jobQueue: { store: "redis" } });
}
