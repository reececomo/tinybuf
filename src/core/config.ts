/** Default maximum transmission unit in networking */
const MTU = 1500;

/** Set Tinybuf global config */
export const setTinybufConfig = (c: Partial<TinybufConfig>): void => {
  cfg = { ...cfg, ...c };
};

export type TinybufConfig = {
  /**
   * (default: false)
   *
   * This sets the default value for `preserveBytes` on
   * `encode(data, preserveBytes?)`.
   *
   * By default, `encode()` returns its encoded bytes as a `Uint8Array`
   * view of the bytes in a pooled encoding buffer.
   *
   * This is suitable for synchronous use (e.g. high-performance applications)
   * as it avoids slow and expensive memory allocation and fragmentation on
   * each call to `encode()`.
   *
   * However, the bytes are overwritten after `poolSize` more calls, so
   * for asynchronous uses (e.g. Promises, Workers, long-lived storage), set
   * `preserveBytes` to `true`.
   */
  safe: boolean,

  /**
   * (default: 50)
   * The default for formats without their own `setPoolSize()`.
   *
   * How many entries each format rotates through before reusing the oldest, for:
   * - bytes returned by `encode()` (unless `safe`)
   * - objects passed to `bufferParser()` handlers with `decodeInPlace`
   *
   * Entries are created on demand. Set to 1 to always reuse the same one.
   */
  poolSize: number,

  /**
   * (default: false)
   * By default, each format has its own pool of encoding buffers.
   *
   * Set to true to share one pool between all formats. This uses less memory,
   * but any format's `encode()` can then overwrite another's bytes, and
   * `setPoolSize()` does not apply to `encode()`.
   */
  useGlobalEncodingBuffer: boolean,

  /**
   * (default: 1500)
   * The maximum bytes that can be allocated to an encoding buffer.
   *
   * Default is 1500 bytes, the standard "Maximum Transmission Unit".
   */
  encodingBufferMaxSize: number,

  /**
   * (default: 256)
   * Initial bytes to allocate for an encoding buffer.
   */
  encodingBufferInitialSize: number,

  /**
   * (default: 256)
   * Additional bytes to allocated when dynamically increasing the size of an encoding buffer.
   */
  encodingBufferIncrement: number,
};

/** @internal */
export let cfg: TinybufConfig = {
  safe: false,
  poolSize: 50,
  useGlobalEncodingBuffer: false,
  encodingBufferMaxSize: MTU,
  encodingBufferInitialSize: 256,
  encodingBufferIncrement: 256,
};
