import { z } from 'zod'
// Every contract module must load this before constructing schemas.
// Otherwise the browser probes dynamic code generation under the no-eval CSP.
if (typeof window !== 'undefined') z.config({ jitless: true })
export { z }
