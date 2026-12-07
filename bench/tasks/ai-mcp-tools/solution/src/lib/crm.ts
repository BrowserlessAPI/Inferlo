import { mcpTools, type AI } from "@browserlessapi/inferlo/ai";

export async function askCrm(
  ai: AI,
  question: string,
  options: { url: string; token: string; fetch?: (input: string | URL | Request, init?: RequestInit) => Promise<Response> },
): Promise<string> {
  const crm = await mcpTools({
    url: options.url,
    headers: { authorization: `Bearer ${options.token}` },
    allow: ["findCustomer"],
    ...(options.fetch ? { fetch: options.fetch } : {}),
  });
  try {
    const { text } = await ai.generate({ model: "fast", prompt: question, tools: crm.tools, maxSteps: 4 });
    return text;
  } finally {
    await crm.close();
  }
}
