import { httpError, notFound, route, t } from "@browserlessapi/inferlo";

const params = t.object({ name: t.string().regex(/^[a-z0-9-]{1,64}$/) });

export const uploadExport = route.put("/exports/:name", { params, summary: "Store an export from the raw request body" }).handle(async ({ params, user, storage, req }) => {
  const length = req.headers.get("content-length");
  if (length === null || !req.body) throw httpError(411, "Send the export with a Content-Length.");
  const type = (req.headers.get("content-type") ?? "application/octet-stream").split(";")[0]!.trim();
  return storage.put(`exports/${user.id}/${params.name}`, req.body, { size: Number(length), type });
});

export const downloadExport = route.get("/exports/:name", { params, summary: "Download an export" }).handle(async ({ params, user, storage }) => {
  const file = await storage.stream(`exports/${user.id}/${params.name}`);
  if (!file) throw notFound("No such export.");
  return new Response(file.body, { headers: { "content-type": file.type, "content-length": String(file.size) } });
});
