import { confirm } from "../_shared/payment.ts";
Deno.serve((req) => confirm(req, true));
