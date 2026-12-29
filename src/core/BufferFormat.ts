/* eslint-disable @typescript-eslint/unified-signatures */
import { writers, readers } from "./lib/coders";
import * as coders from "./lib/coders";
import { $hashCode, $strToHashCode } from "./lib/hashCode";
import { peekHeader, peekHeaderStr } from "./lib/peek";
import { BufferWriter } from "./lib/BufferWriter";
import { BufferReader } from "./lib/BufferReader";
import {
  DecodedType,
  EncoderDefinition,
  FieldDefinition,
  TransformConfig,
  ValidationConfig,
  MaybeType,
  OneOf,
  Transforms,
  Type,
  TypeLiteral,
  ValidationFn,
  ValidTypes,
} from "./Type";
import { cfg } from "./config";

const MAX_SPARES = 1024;
const definedHeaders = new Set<number>();
const spareArrayElements = new WeakMap<any[], any[]>();

export type FormatHeader = string | number;

/**
 * Utility to get the decoded type of a buffer format
 * @example type Format = Decoded<typeof MyBufferFormat>
 */
export type Decoded<TBufferFormat> = TBufferFormat extends BufferFormat<infer Format, any>
  ? DecodedType<Format>
  : never;

/**
 * Defines a format for encoding/decoding binary buffers.
 *
 * Optionally customize the identifier, either as a 2-byte string, an unsigned integer (0 -> 65,535), or as `null` to disable entirely.
 *
 * @example
 * const MyFormat = defineFormat({ ... });
 * const MyFormat = defineFormat('ab', { ... });
 * const MyFormat = defineFormat(1234, { ... });
 * const MyFormat = defineFormat(null, { ... });
 */
export function defineFormat<T extends EncoderDefinition, HeaderType extends FormatHeader = number>(def: T): BufferFormat<T, HeaderType>;
/**
 * Defines a format for encoding/decoding binary buffers.
 *
 * Optionally customize the identifier, either as a 2-byte string, an unsigned integer (0 -> 65,535), or as `null` to disable entirely.
 *
 * @example
 * const MyFormat = defineFormat({ ... });
 * const MyFormat = defineFormat('ab', { ... });
 * const MyFormat = defineFormat(1234, { ... });
 * const MyFormat = defineFormat(null, { ... });
 */
export function defineFormat<T extends EncoderDefinition, HeaderType extends FormatHeader = number>(h: HeaderType | null, def: T): BufferFormat<T, HeaderType>;
export function defineFormat<T extends EncoderDefinition, HeaderType extends FormatHeader = number>(a?: HeaderType | T, b?: T): BufferFormat<T, HeaderType> {
  return a !== null && typeof a === "object"
    ? new BufferFormat<T, HeaderType>(a as T)
    : new BufferFormat<T, HeaderType>(b as T, a as HeaderType);
}

function isValidHeader(h: FormatHeader): boolean {
  if (typeof h === "number") return Number.isInteger(h) && h >= 0 && h <= 65_535;
  if (typeof h === "string") return new TextEncoder().encode(h).byteLength === 2;
  return false;
}

/**
 * BufferFormat is a utility class for encoding and decoding binary data based
 * on a provided encoding format.
 *
 * @see {header}
 * @see {encode(data)}
 * @see {decode(binary)}
 */
export class BufferFormat<EncoderType extends EncoderDefinition, HeaderType extends FormatHeader = number> {
  /** @internal */
  private static _$globalWriter?: BufferWriter;

  /**
   * A unique identifier encoded as the first 2 bytes (or `undefined` if headerless).
   *
   * @see {peekHeader(...)}
   * @see {peekHeaderStr(...)}
   */
  public header!: HeaderType;

  /** @internal */
  private _$header!: number; // always uint16 vesion
  /** @internal */
  private _$type!: TypeLiteral;
  /** @internal */
  private _$fields!: Field[];
  /** @internal */
  private _$fieldsMap!: Map<string, Field>;

  /** @internal */
  private _$format?: string;
  /** @internal */
  private _$transforms?: Transforms<any> | undefined;
  /** @internal */
  private _$validate?: ValidationFn<any> | undefined;
  /** @internal */
  private _$hasValidationOrTransforms = false;
  /** @internal */
  private _$writer?: BufferWriter;
  /** @internal */
  private _$intoWriter?: BufferWriter;
  /** @internal */
  private _$reader?: BufferReader;

  public constructor(
    def: EncoderType,
    header?: HeaderType | null,
  ) {
    // set definition
    if (typeof def === "string" && ValidTypes.includes(def)) {
      this._$type = def;
    }
    else if (def instanceof MaybeType) {
      throw new TypeError("Format cannot be optional");
    }
    else if (def instanceof Object) {
      this._$type = undefined; // object
      this._$fieldsMap = new Map();
      this._$fields = Object.keys(def).map((name) => {
        const f = new Field(name, def[name]);
        this._$fieldsMap.set(name, f); // also set map entry
        return f;
      });

      // set headers
      if (header === undefined) {
        this.header = $hashCode(this.f) as HeaderType; // automatic
        this._$header = this.header as number;
      }
      else if (header === null) {
        this.header = undefined; // headerless
        this._$header = undefined;
      }
      else if (isValidHeader(header)) {
        this.header = header; // manual
        this._$header = typeof header === "number" ? header : $strToHashCode(header);
      }
      else {
        throw new TypeError("Header must be 2-byte string, uint16, or null.");
      }

      if (this._$header !== undefined) {
        if (!cfg.allowDuplicateHeaders && definedHeaders.has(this._$header)) {
          console.warn(`[tinybuf] Duplicate format header: ${this.header}. Set a unique header, or enable allowDuplicateHeaders`);
        }
        definedHeaders.add(this._$header);
      }
    }
    else {
      throw new TypeError("Format must be object or Type");
    }
  }

  // ----- Static methods: -----

  /**
   * Read the header of a buffer as a number.
   *
   * @see {header}
   * @throws {RangeError} if buffer size < 2
   */
  public static peekHeader = peekHeader;

  /**
   * Read the header of a buffer as a string.
   *
   * @see {header}
   * @throws {RangeError} if buffer size < 2
   */
  public static peekHeaderStr = peekHeaderStr;

  // ----- Accessors: -----

  /**
   * @example "{uint8,str[]?}"
   * @internal
   */
  // eslint-disable-next-line @typescript-eslint/naming-convention
  private get f(): string {
    if (this._$format === undefined) {
      this._$format = this._$fields !== undefined
        ? `{${this._$fields.map(v => v.f).join(",")}}`
        : `${this._$type}`;
    }

    return this._$format;
  }

  /** @internal */
  private static _$initWriter(): BufferWriter {
    if (cfg.useGlobalEncodingBuffer) {
      if (!BufferFormat._$globalWriter) {
        this._$globalWriter = new BufferWriter(cfg.encodingBufferMaxSize);
      }

      return this._$globalWriter;
    }

    return new BufferWriter(cfg.encodingBufferInitialSize);
  }

  /**
   * Encode an object into an existing byte array.
   *
   * **Warning:** Returns an unsafe view into the encoding buffer. Pass this reference to preserve
   * performance, and to minimize memory allocation and fragmentation.
   */
  public encodeInto<TDecodedType extends DecodedType<EncoderType>>(
    data: TDecodedType,
    bytes: Uint8Array,
  ): Uint8Array {
    this.encodeIntoLength(data, bytes);

    return this._$intoWriter!.$viewBytes();
  }

  /**
   * Encode an object into an existing byte array, without allocating a view.
   *
   * @returns the number of bytes written to the start of `bytes`
   * @throws if fails to encode value to schema, or `bytes` is too small
   */
  public encodeIntoLength<TDecodedType extends DecodedType<EncoderType>>(
    data: TDecodedType,
    bytes: Uint8Array,
  ): number {
    if (this._$hasValidationOrTransforms) {
      data = this._$preprocess(data);
    }

    const writer = this._$intoWriter?.$reset(bytes) ?? new BufferWriter(bytes);
    this._$intoWriter = undefined;

    try {
      if (this._$header !== undefined) writer.$writeUint16(this._$header);
      this._$write(data, writer);

      return writer.$byteLength;
    }
    finally {
      this._$intoWriter = writer;
    }
  }

  /**
   * Encode an object to bytes.
   *
   * **Warning:** Returns an unsafe view into the encoding buffer. Pass this reference to preserve
   * performance, and to minimize memory allocation and fragmentation.
   *
   * @param data - data to encode
   * @param preserveBytes - (default: `setTinybufConfig().safe`) When set to true, copies encoded
   * bytes to a new buffer. When set to false, returns an unsafe view of bytes but prevents
   * unnnecessary memory allocation and fragmentation.
   *
   * @returns a copy of encoded bytes
   * @throws if fails to encode value to schema
   */
  public encode<TDecodedType extends DecodedType<EncoderType>>(
    data: TDecodedType,
    preserveBytes?: boolean,
  ): Uint8Array {
    if (!this._$writer) {
      // lazy init
      this._$writer = BufferFormat._$initWriter();
    }

    // reset
    this._$writer.$byteLength = 0;

    if (this._$hasValidationOrTransforms) {
      data = this._$preprocess(data);
    }

    if (this._$header !== undefined) this._$writer.$writeUint16(this._$header);
    this._$write(data, this._$writer);

    return (preserveBytes ?? cfg.safe)
      ? this._$writer.$copyBytes()
      : this._$writer.$viewBytes();
  }

  /**
   * Decode binary data into an existing object instance.
   * @throws if fails to decode bytes to schema.
   */
  public decodeInto<TDecodedType = DecodedType<EncoderType>>(
    bytes: Uint8Array | ArrayBufferView | ArrayBuffer,
    obj: Partial<TDecodedType>,
  ): TDecodedType {
    return this._$decode(bytes, obj);
  }
  /**
   * Decode binary data to an object.
   * @throws if fails to decode bytes to schema.
   */
  public decode<TDecodedType = DecodedType<EncoderType>>(
    bytes: Uint8Array | ArrayBufferView | ArrayBuffer
  ): TDecodedType;
  /**
   * @deprecated use decodeInto() instead
   */
  public decode<TDecodedType = DecodedType<EncoderType>>(
    bytes: Uint8Array | ArrayBufferView | ArrayBuffer,
    decodeInto: Partial<TDecodedType>,
  ): TDecodedType;
  /**
   * Decode binary data to an object.
   * @throws if fails to decode bytes to schema.
   */
  public decode<TDecodedType = DecodedType<EncoderType>>(
    bytes: Uint8Array | ArrayBufferView | ArrayBuffer,
    decodeInto?: Partial<TDecodedType> | undefined,
  ): TDecodedType {
    return this._$decode(bytes, decodeInto);
  }

  /**
   * Set additional transform functions to apply before encoding and after decoding.
   */
  public setTransforms(transforms: TransformConfig<EncoderType> | Transforms<any>): this {
    this._$hasValidationOrTransforms = true;
    this._$read = BufferFormat.prototype._$read; // recompile

    if (typeof transforms === "function" || Array.isArray(transforms)) {
      this._$transforms = transforms;
    }
    else {
      for (const name of Object.keys(transforms)) {
        const field = this._$fieldsMap.get(name);
        if (!field) {
          throw new TypeError(`Failed to set transforms for field '${name}'`);
        }

        // Set validation for object.
        field.$ownCoder.setTransforms(transforms[name]);
      }
    }

    return this;
  }

  /**
   * Set additional validation rules which are applied on encode() and decode().
   *
   * - Validation functions should throw an error, return an error, or return boolean false.
   * - Anything else is treated as successfully passing validation.
   */
  public setValidation(validations: ValidationConfig<EncoderType> | ValidationFn<any>): this {
    this._$hasValidationOrTransforms = true;
    this._$read = BufferFormat.prototype._$read; // recompile

    if (typeof validations === "function") {
      this._$validate = validations;
    }
    else {
      for (const name of Object.keys(validations)) {
        const field = this._$fieldsMap.get(name);
        if (!field) {
          throw new TypeError(`Failed to set validation function for field '${name}'`);
        }

        field.$ownCoder.setValidation(validations[name]);
      }
    }

    return this;
  }

  // ----- Implementation: -----

  /** @internal */
  private _$decode<TDecodedType>(
    bytes: Uint8Array | ArrayBufferView | ArrayBuffer,
    obj: Partial<TDecodedType> | undefined,
  ): TDecodedType {
    const headerBytes = this.header === undefined ? 0 : 2;

    const reader = this._$reader?.$reset(bytes, headerBytes) ?? new BufferReader(bytes, headerBytes);
    this._$reader = undefined;

    try {
      return this._$read(reader, obj);
    }
    finally {
      this._$reader = reader;
    }
  }

  /**
   * @param value
   * @param bw
   * @throws if the value is invalid
   *
   * @internal
   */
  private _$write(value: any, bw: BufferWriter): void {
    // write scalar
    if (this._$type !== undefined) {
      return writers[this._$type](value, bw);
    }

    // check for object type
    if (typeof value !== "object" || !value) {
      throw new TypeError("expected object type");
    }

    // write each field
    const fields = this._$fields;
    for (let i = 0; i < fields.length; i++) {
      const field = fields[i];
      const subValue = value[field.$name];

      if (field.$isOptional) {
        if (subValue === undefined || subValue === null) {
          coders.boolCoder.$write(false, bw);
          continue; // skip
        }
        else {
          coders.boolCoder.$write(true, bw);
        }
      }
      else if (subValue == null) {
        throw new Error(`missing required value: ${field.$name}`);
      }

      if (field.$isArray) {
        // array
        this._$writeArray(subValue, bw, field.$coder);
        continue;
      }

      // scalar/object field
      field.$coder._$writeNested(subValue, bw);
    }
  }

  /** @internal */
  public _$writeNested(value: any, bw: BufferWriter): void {
    if (this._$hasValidationOrTransforms) value = this._$preprocess(value);
    this._$write(value, bw);
  }

  /** @internal */
  public get _$uint16Header(): number | undefined {
    return this._$header;
  }

  /** @internal */
  public _$requiredKeys(): string[] {
    return this._$fields.filter(f => !f.$isOptional).map(f => f.$name);
  }

  /** @internal */
  public _$hasKeys(keys: string[]): boolean {
    return keys.every(k => this._$fieldsMap.has(k));
  }

  /**
   * pre-process: validation and/or transforms
   * @internal
   */
  private _$preprocess<T extends Record<string, any>>(data: T): T {
    if (this._$validate) this._$processValidation(data);

    if (typeof this._$transforms === "function") {
      return this._$transforms(data);
    }
    else if (Array.isArray(this._$transforms) && typeof this._$transforms[0] === "function") {
      return this._$transforms[0](data);
    }

    return data;
  }

  /**
   * post-process: validation and/or transforms
   * @internal
   */
  private _$postprocess<T extends Record<string, any>>(data: T): T {
    if (Array.isArray(this._$transforms) && typeof this._$transforms[1] === "function") {
      data = this._$transforms[1](data);
    }

    if (this._$validate) this._$processValidation(data);

    return data;
  }

  private _$processValidation(data: any): void {
    if (!this._$validate) return;
    const res = this._$validate(data);
    if (res instanceof Error) throw res;
    if (res === false) throw new Error("failed validation");
  }

  /**
   * This function will be executed only the first time
   * After that, we'll compile the read routine and add it directly to the instance
   * @param state
   * @returns
   * @throws if fails
   *
   * @internal
   */
  private _$read<TDecodedType = DecodedType<EncoderType>>(state: BufferReader, obj?: Partial<TDecodedType>): TDecodedType {
    // This function will be executed only the first time to compile the read routine.
    // After that, we'll compile the read routine and add it directly to the instance

    // Update the read method implementation.
    this._$read = this._$compileFormatReadFn();

    return this._$read(state, obj);
  }

  /**
   * Generate the read function for this coder. Plain scalars call their reader
   * directly, as going through `_$readField()` boxes floats.
   *
   * @example
   * let v=o??{};
   * v.scalar=r0(s);
   * v.other=this._$readField(1,s,v.other);
   * return v
   *
   * @internal
   */
  private _$compileObjectRead(): any {
    const direct = this._$fields.map(({ $coder: c, $isArray, $isOptional }) =>
      $isArray || $isOptional || c._$hasValidationOrTransforms || c._$type === Type.Bools ? undefined : readers[c._$type]);
    const body = this._$fields
      .map(({ $name: n }, i) => `v.${n}=${direct[i] ? `r${i}(s)` : `this.${this._$readField.name}(${i},s,v.${n})`}`)
      .join(";");

    return new Function(...direct.map((_, i) => `r${i}`), `return function(s,o){let v=o??{};${body};return v}`)(...direct);
  }

  /**
   * Read an individual field.
   * @internal
   */
  private _$readField(fieldIndex: number, state: BufferReader, obj?: any): any {
    const field = this._$fields[fieldIndex];

    if (field.$isOptional && !coders.boolCoder.$read(state)) {
      return undefined;
    }

    if (field.$isArray) {
      return this._$readArray(field.$coder, state, obj);
    }

    return field.$coder._$read(state, obj);
  }

  /**
   * Compile the decode() method for this object.
   *
   * @internal
   */
  private _$compileFormatReadFn<TDecodedType = DecodedType<EncoderType>>(): (state: BufferReader, obj: Partial<TDecodedType> | undefined) => TDecodedType {
    if (this._$type !== undefined) {
      // scalar type
      return this._$hasValidationOrTransforms
        ? (s) => this._$postprocess(readers[this._$type](s))
        : readers[this._$type];
    }

    // object type
    const read = this._$compileObjectRead();

    return this._$hasValidationOrTransforms
      // a transformed value is not a valid decode target
      ? (s, o) => this._$postprocess(read.call(this, s, Array.isArray(this._$transforms) && this._$transforms[1] ? undefined : o))
      : read;
  }

  /**
   * @internal
   */
  private _$writeArray(value: any[], bw: BufferWriter, type: BufferFormat<any, any>): void {
    if (!Array.isArray(value)) {
      throw new TypeError(`expected array, instead got: ${value}`);
    }

    coders.uintCoder.$write(value.length, bw);
    for (let i = 0; i < value.length; i++) {
      type._$writeNested(value[i], bw);
    }
  }

  /**
   * @throws if invalid data
   * @internal
   */
  private _$readArray<T extends EncoderDefinition>(type: BufferFormat<T, any>, state: any, obj?: Array<T>): Array<T> {
    const len = coders.uintCoder.$read(state);
    state.$require(len); // elements are 1+ bytes; check before a bad length can stick to a reused array
    const arr = Array.isArray(obj) ? obj : new Array(len);
    const prevLen = Array.isArray(obj) ? arr.length : 0;
    let spare: any[] | undefined;

    if (prevLen !== len && type._$type === undefined) {
      spare = spareArrayElements.get(arr);

      if (len < prevLen) {
        if (spare === undefined) spareArrayElements.set(arr, spare = []);
        for (let j = prevLen - 1; j >= len; j--) {
          if (arr[j] != null) spare.push(arr[j]);
        }
      }
    }

    if (arr.length !== len) arr.length = len;
    for (let j = 0; j < len; j++) {
      arr[j] = type._$read(state, j < prevLen ? arr[j] : spare?.pop());
    }
    return arr;
  }
}

/**
 * Parses and represents an object field.
 *
 * @internal
 */
class Field {
  public $name: string;
  public $coder: BufferFormat<any>;
  public $isOptional: boolean;
  public $isArray: boolean;

  private _$formatString?: string;
  private _$isNested: boolean;

  public constructor(name: string, rawType: FieldDefinition) {
    this.$isOptional = rawType instanceof MaybeType;
    let type = rawType instanceof MaybeType ? rawType.type : rawType;

    this.$name = name;

    if (Array.isArray(type)) {
      if (type.length !== 1) {
        throw new TypeError("Array type must contain exactly one format");
      }

      type = type[0];
      this.$isArray = true;
    }
    else {
      this.$isArray = false;
    }

    this._$isNested = type instanceof BufferFormat || type instanceof OneOf;
    this.$coder = type instanceof OneOf ? new UnionCoder(type.formats) as any
      : type instanceof BufferFormat ? type
        : new BufferFormat<any>(type as EncoderDefinition, null);
  }

  /** @throws TypeError if the coder is shared with another format */
  public get $ownCoder(): BufferFormat<any> {
    if (this._$isNested) throw new TypeError(`Configure nested format '${this.$name}' directly`);
    return this.$coder;
  }

  // eslint-disable-next-line @typescript-eslint/naming-convention
  public get f(): string {
    if (this._$formatString === undefined) {
      this._$formatString = `${(this.$coder as any).f}${this.$isArray ? "[]" : ""}${this.$isOptional ? "?" : ""}`;
    }

    return this._$formatString;
  }
}

/**
 * Encodes one of several formats, prefixed with its header.
 *
 * @internal
 */
class UnionCoder {
  private _$formats: BufferFormat<any, any>[]; // most required fields first
  private _$keys: string[][];
  private _$headers: number[];
  private _$spares: any[][];

  public constructor(formats: BufferFormat<any, any>[]) {
    if (!formats.length || !formats.every(f => f instanceof BufferFormat)) {
      throw new TypeError("oneOf() expects formats");
    }

    this._$formats = [...formats].sort((a, b) => b._$requiredKeys().length - a._$requiredKeys().length);
    this._$headers = this._$formats.map(f => f._$uint16Header);
    this._$spares = this._$formats.map(() => []);
    if (this._$headers.includes(undefined) || new Set(this._$headers).size !== formats.length) {
      throw new TypeError("Each oneOf() format needs a unique header");
    }

    this._$keys = this._$formats.map(f => f._$requiredKeys());
    if (this._$keys.some((keys, i) => !keys.length || this._$formats.some((f, j) => j > i && f._$hasKeys(keys)))) {
      throw new TypeError("oneOf() formats must be distinguishable by their required fields");
    }
  }

  // eslint-disable-next-line @typescript-eslint/naming-convention
  public get f(): string {
    return `(${this._$formats.map(f => (f as any).f).join("|")})`;
  }

  public _$writeNested(value: any, bw: BufferWriter): void {
    const i = this._$match(value, false);
    if (i < 0) throw new TypeError("value matches no oneOf() format");
    bw.$writeUint16(this._$headers[i]);
    this._$formats[i]._$writeNested(value, bw);
  }

  public _$read(state: BufferReader, obj?: any): any {
    const header = state.$readUint16();
    const i = this._$headers.indexOf(header);
    if (i < 0) throw new TypeError(`unknown oneOf() header: ${header}`);
    const format = this._$formats[i] as any;

    const prev = this._$match(obj, true);
    if (prev === i) return format._$read(state, obj);
    if (prev < 0) return format._$read(state);

    const res = format._$read(state, this._$spares[i].pop());
    const spares = this._$spares[prev];
    if (spares.length < MAX_SPARES) spares.push(obj); // after the read, so a throw cannot alias it

    return res;
  }

  /**
   * @param value - object to match
   * @param isDecoded - test with `in`, as loading a float to compare it would box it
   * @returns index of the first format whose required fields are all present, or -1
   */
  private _$match(value: any, isDecoded: boolean): number {
    if (value === null || typeof value !== "object") return -1;

    const formats = this._$keys;
    for (let i = 0; i < formats.length; i++) {
      const keys = formats[i];
      let k = 0;
      while (k < keys.length && (isDecoded ? keys[k] in value : value[keys[k]] != null)) k++;
      if (k === keys.length) return i;
    }

    return -1;
  }
}
