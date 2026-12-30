---
"@uppy/aws-s3": patch
---

Send the whole `File` unsliced when a multipart upload has a single whole-file part, avoiding `NotReadableError` in Chrome when the file's real size is smaller than its reported size.
