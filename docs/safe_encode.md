> [!WARNING]
> **Safe mode:** `encode(…)` optimizes performance and memory by encoding bytes
> into a pooled buffer, and returning a `Uint8Array` pointer. Each format rotates through
> 50 buffers, so bytes are overwritten by the 50th `encode(…)` after them. This is unsuitable
> for asyncronous workflows (e.g. Promises, Web Workers).
>
> Change the pool size with `setTinybufConfig({ poolSize: 50 })`. It also applies to `decodeInPlace` parser handlers.
>
> Enable safe encode to automatically copy bytes to a safe buffer instead:
> - `myFormat.encode({ /*…*/ }, true )`
> - `setTinybufConfig({ safe: true })`
