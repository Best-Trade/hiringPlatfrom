# Batch 10: verification documents

The company owner uploads the commercial register and tax card; an admin downloads them before deciding. Files live in a private
R2 bucket (binding `DOCUMENTS` on the API Worker); the database keeps only the key. No database changes.

| #   | Criterion                                                                                                           |
| --- | ------------------------------------------------------------------------------------------------------------------- |
| E70 | The owner uploads a PDF, JPG or PNG up to 5 MB. The type is read from the file's content; anything else is refused. |
| E71 | An admin downloads a pending company's documents. Every download is written to the audit log.                       |

## Switching it on

Done for Preview on 2026-12-12: the bucket `hiring-preview-documents` exists and is bound. The steps, for Production later:

1. Enable R2 in the Cloudflare dashboard (the account owner).
2. `npx wrangler r2 bucket create hiring-preview-documents` (private by default; do not turn on public access).
3. Add to `apps/api/wrangler.jsonc` and merge:
   `"r2_buckets": [{ "binding": "DOCUMENTS", "bucket_name": "hiring-preview-documents" }],`

Until then uploads and downloads answer `files_unavailable`. Adding the binding before the bucket exists fails the deploy.

## Not covered

Virus scanning of uploaded files, and deleting a company's files when the company is deleted.
