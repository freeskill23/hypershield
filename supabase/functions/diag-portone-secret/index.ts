// Public diagnostics disabled; use authorized transaction reconciliation instead.
Deno.serve(() => new Response(null, { status: 410 }));
