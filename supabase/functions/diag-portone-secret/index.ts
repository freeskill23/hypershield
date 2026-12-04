const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Methods": "GET, POST, PUT, DELETE, OPTIONS",
  "Access-Control-Allow-Headers": "Content-Type, Authorization, X-Client-Info, Apikey",
};

const PORTONE_API_SECRET = Deno.env.get("PORTONE_API_SECRET") ?? "";
const PAYMENT_ID = "sub-dcbdf7a8-fd61-42e4-b04d-7179d66cfba0";

Deno.serve(async (req: Request) => {
  if (req.method === "OPTIONS") {
    return new Response(null, { status: 200, headers: corsHeaders });
  }

  const s = PORTONE_API_SECRET;
  const url = `https://api.portone.io/v2/payments/${PAYMENT_ID}`;

  // Try every plausible header shape; report status only for each.
  const variants: Array<[string, string]> = [
    ["PortOne <secret> (표준)", `PortOne ${s}`],
    ["Bearer <secret>", `Bearer ${s}`],
    ["Raw <secret>", s],
    ["portone lowercase", `portone ${s}`],
  ];

  const results: Array<{ name: string; status: number | null; body: string }> = [];
  for (const [name, value] of variants) {
    try {
      const res = await fetch(url, { headers: { "Authorization": value, "Accept": "application/json" } });
      results.push({ name, status: res.status, body: (await res.text()).slice(0, 200) });
    } catch (e) {
      results.push({ name, status: null, body: `network error: ${e.message}` });
    }
  }

  return new Response(JSON.stringify({ secretLength: s.length, results }), {
    headers: { ...corsHeaders, "Content-Type": "application/json" },
  });
});
