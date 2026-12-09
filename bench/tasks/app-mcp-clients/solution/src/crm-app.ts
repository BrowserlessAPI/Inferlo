import { createApp, mcpTools } from "@browserlessapi/inferlo";

export async function buildCrmApp(options: { url: string; token: string; fetch?: (input: string | URL | Request, init?: RequestInit) => Promise<Response> }) {
  const crm = await mcpTools({ url: options.url, headers: { authorization: `Bearer ${options.token}` }, allow: ["findCustomer"], fetch: options.fetch });
  return createApp({ health: true, mcpClients: [crm] });
}
