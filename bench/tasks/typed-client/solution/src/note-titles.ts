import { ApiError, createClient, type ClientOptions } from "./client.ts";

export async function noteTitles(options: ClientOptions, limit: number): Promise<string[]> {
  const api = createClient(options);
  try {
    const notes = await api.listNotes({ query: { limit } });
    return notes.map((note) => note.title);
  } catch (error) {
    if (error instanceof ApiError && error.status === 401) return [];
    throw error;
  }
}
