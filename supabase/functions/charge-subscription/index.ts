// Automatic recurring billing is intentionally disabled.
Deno.serve(() => new Response(JSON.stringify({ error: "자동결제를 사용하지 않습니다." }), {
  status: 410, headers: { "Content-Type": "application/json" },
}));
