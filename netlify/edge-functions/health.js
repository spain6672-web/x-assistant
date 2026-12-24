export default function handler() {
  return Response.json({
    status: "ok",
    configured: Boolean(Deno.env.get("GEMINI_API_KEY")),
  }, {
    headers: { "Cache-Control": "no-store" },
  });
}
