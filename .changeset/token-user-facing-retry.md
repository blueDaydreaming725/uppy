---
"@uppy/core": patch
---

Token requests that return a non-retryable 4xx with a user-facing message now fail immediately instead of being retried, while retryable responses such as 429 keep their existing behavior.
