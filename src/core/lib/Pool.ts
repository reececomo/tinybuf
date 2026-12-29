import { cfg } from "../config";

/**
 * Rotates through up to `size` lazily created entries.
 *
 * @internal
 */
export class Pool<T> {
  public $index: number = 0;
  private _$entries: T[] = [];

  public constructor(private _$create: () => T) {}

  public $next(size: number = cfg.poolSize): T {
    const i = this.$index < size ? this.$index : 0;
    this.$index = i + 1;

    return this._$entries[i] ??= this._$create();
  }
}
