import { defineCloudflareConfig } from '@opennextjs/cloudflare';

// No incremental cache, queue or tag cache is configured: the pages are static or per-request, and nothing
// caches personal data. Add an R2/KV cache here only with a decision about what may be cached (ADR-0010).
export default defineCloudflareConfig({});
