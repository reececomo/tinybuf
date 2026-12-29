> [!WARNING]
> **Safe mode:** `encode(…)` optimizes performance and memory by encoding bytes
> into a pooled buffer, and returning a `Uint8Array` pointer. Each format rotates through
> 50 buffers by default, so bytes are overwritten by the 50th `encode(…)` after them. This is unsuitable
> for asyncronous workflows (e.g. Promises, Web Workers).
>
> Change the pool size (also used by `decodeInPlace` parser handlers):
> - `myFormat.setPoolSize(10)` for one format
> - `setTinybufConfig({ poolSize: 50 })` for all others
>
> Enable safe encode to automatically copy bytes to a safe buffer instead:
> - `myFormat.encode({ /*…*/ }, true )`
> - `setTinybufConfig({ safe: true })`
