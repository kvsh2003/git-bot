# Google Gemini AI Setup Guide

Kaishi AI DevOps uses the official `@google/genai` SDK.

## Environment Variables

```env
GEMINI_API_KEY=your-google-ai-studio-or-vertex-api-key
GEMINI_MODEL=gemini-2.5-flash
GEMINI_FALLBACK_MODEL=gemini-2.5-pro
GEMINI_MAX_INPUT_TOKENS=20000
GEMINI_DAILY_TOKEN_LIMIT=100000
AI_REVIEW_ENABLED=true
```

## Safety & Cost Controls

- **Configurable Primary & Fallback Models**: Never hardcoded; update `.env` anytime new stable models release.
- **Private Repository Gate**: Private repositories are never sent to Gemini until an Administrator explicitly approves the AI Data-Processing Policy on the organization or repository page.
- **Secret Redaction & Sensitive File Exclusion**: `.env*`, private keys, certificates, lockfiles, binaries, and repository-configured `excludedPaths` are stripped prior to AI submission.
- **Prompt Injection Defense**: All PR titles, descriptions, and code diffs are enclosed inside `<UNTRUSTED_PR_DATA>` delimiters; responses must conform to a strict Zod JSON schema.
- **Commit-Identity Caching**: Completed reviews are cached per `(pullRequestId, headSha, baseSha)` so duplicate jobs do not incur extra token spend.
- **Verification**: Run `npm run verify:integrations` or click **Test Gemini API** in `/integrations`.

