---
"@uppy/core": patch
---

`retryUpload()` now emits `complete` with the upload result when the retried file finishes, matching `upload()`, `retryAll()`, and `restore()`.
