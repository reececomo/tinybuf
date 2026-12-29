import {
  bufferParser,
  Decoded,
  defineFormat,
  oneOf,
  optional,
  setTinybufConfig,
  Type,
} from "../index";

const Entity = defineFormat(6, { id: Type.String });
const OtherData = defineFormat(7, { x: Type.Float32, y: Type.Float32 });
const entities = [{ id: "e1" }, { id: "e2" }, { id: "e3" }];

describe("nested formats", () => {
  const GameState = defineFormat(8, { entities: [Entity] });

  it("round-trips with the same bytes as an inline definition", () => {
    const inline = defineFormat(null, { entities: [{ id: Type.String }] });
    const bytes = GameState.encode({ entities }, true);
    expect(bytes.slice(2)).toEqual(inline.encode({ entities }, true));
    expect(bytes.byteLength).toBe(12);
    const out: Decoded<typeof GameState> = GameState.decode(bytes);
    const id: string = out.entities[0].id;
    expect(id).toBe("e1");
    expect(out).toEqual({ entities });
  });

  it("still works standalone, single and optional", () => {
    expect(Entity.decode(Entity.encode({ id: "a" }))).toEqual({ id: "a" });
    const F = defineFormat(null, { one: Entity, maybe: optional(Entity), many: optional([Entity]) });
    const data: Decoded<typeof F> = { one: { id: "a" }, many: [{ id: "b" }] };
    expect(F.decode(F.encode(data))).toEqual(data);
  });

  it("runs nested validation and refuses to configure it from the parent", () => {
    const V = defineFormat(null, { id: Type.String }).setValidation({ id: v => v !== "bad" });
    const W = defineFormat(null, { id: Type.String }).setValidation(v => v.id !== "bad");
    expect(() => defineFormat(null, { v: [V] }).encode({ v: [{ id: "bad" }] })).toThrow("validation");
    expect(() => defineFormat(null, { v: [W] }).encode({ v: [{ id: "bad" }] })).toThrow("validation");
    expect(() => GameState.setValidation({ entities: { id: () => true } } as any)).toThrow("directly");
  });

  it("runs object-level transforms and validation both ways", () => {
    const x10 = [(v: any) => ({ x: v.x * 10 }), (v: any) => ({ x: v.x / 10 })];
    const N = defineFormat(null, { x: Type.Int }).setTransforms(x10 as any);
    const F = defineFormat(null, { n: N, a: [N] });
    const data = { n: { x: 1 }, a: [{ x: 2 }] };
    expect(F.decode(F.encode(data))).toEqual(data);

    const Inline = defineFormat(null, { p: { x: Type.Int } }).setTransforms({ p: x10 } as any);
    expect(Inline.decode(Inline.encode({ p: { x: 1 } }))).toEqual({ p: { x: 1 } });

    const Raw = defineFormat(null, { v: { x: Type.Int } });
    const Checked = defineFormat(null, { v: defineFormat(null, { x: Type.Int }).setValidation(v => v.x < 5) });
    expect(() => Checked.decode(Raw.encode({ v: { x: 9 } }))).toThrow("validation");
    const Top = defineFormat(null, { x: Type.Int }).setValidation(v => v.x < 5);
    expect(() => Top.decode(new Uint8Array([9]))).toThrow("validation");
  });

  it("decodes transformed values in place", () => {
    for (const post of [(v: any) => String(v.x), (v: any) => Object.freeze({ s: v.x })]) {
      const N = defineFormat(null, { x: Type.Int }).setTransforms([(v: any) => ({ x: +v }), post] as any);
      const F = defineFormat(null, { a: [N] });
      const target = F.decode(F.encode({ a: ["1"] } as any));
      expect(F.decodeInto(F.encode({ a: ["2"] } as any), target)).toEqual({ a: [post({ x: 2 })] });
    }
  });

  it("applies validation and transforms set after the first decode", () => {
    const N = defineFormat(null, { x: Type.Int, y: Type.Int });
    const F = defineFormat(null, { n: N });
    const bytes = F.encode({ n: { x: 9, y: 1 } }, true);
    F.decode(bytes);

    N.setTransforms({ y: [undefined, v => v + 1] });
    expect(F.decode(bytes)).toEqual({ n: { x: 9, y: 2 } });
    N.setValidation({ x: v => v < 5 });
    expect(() => F.decode(bytes)).toThrow("validation");
  });

  it("does not mistake an inline object with a formats field for oneOf", () => {
    const F = defineFormat(null, { a: { formats: [Type.String], other: Type.Int } });
    const data: Decoded<typeof F> = { a: { formats: ["x"], other: 1 } };
    expect(F.decode(F.encode(data))).toEqual(data);
  });

  it("rejects wrong types", () => {
    // @ts-expect-error wrong entity shape
    expect(() => GameState.encode({ entities: [{ nope: 1 }] })).toThrow();
  });
});

describe("oneOf", () => {
  const GameState = defineFormat(80, { entities: [oneOf(Entity, OtherData)] });
  const mixed = { entities: [{ id: "e1" }, { id: "e2" }, { x: 1.5, y: -2 }] };

  it("round-trips mixed formats", () => {
    const bytes = GameState.encode(mixed, true);
    expect(bytes.byteLength).toBe(23);
    const out: Decoded<typeof GameState> = GameState.decode(bytes);
    const last = out.entities[2];
    const x: number | undefined = "x" in last ? last.x : undefined;
    expect(x).toBe(1.5);
    expect(out).toEqual(mixed);
  });

  it("decodes regardless of the order formats are listed in, or formats added later", () => {
    const Extra = defineFormat(9, { extra: Type.Bool });
    const Later = defineFormat(null, { entities: [oneOf(Extra, OtherData, Entity)] });
    expect(Later.decode(GameState.encode(mixed).subarray(2))).toEqual(mixed);
  });

  it("does not leak fields when decoding in place over another variant", () => {
    const target: any = { entities: [{ x: 9, y: 9 }, { id: "z" }, { id: "z" }] };
    expect(GameState.decodeInto(GameState.encode(mixed), target)).toStrictEqual(mixed);
  });

  it("supports single, optional and nested fields", () => {
    const Inner = defineFormat(20, { items: [oneOf(Entity, OtherData)] });
    const F = defineFormat(null, {
      one: oneOf(Entity, OtherData),
      maybe: optional(oneOf(Entity, OtherData)),
      many: optional([oneOf(Entity, Inner)]),
    });
    const data: Decoded<typeof F> = { one: { x: 1, y: 2 }, many: [{ id: "a" }, { items: [{ id: "b" }] }] };
    expect(F.decode(F.encode(data))).toEqual(data);
    expect(F.decode(F.encode({ one: { id: "a" } }))).toEqual({ one: { id: "a" } });
  });

  it("picks the most specific format, in any order", () => {
    const Player = defineFormat(30, { id: Type.String, x: Type.Float32, health: Type.UInt8 });
    const Other = defineFormat(31, { id: Type.String, x: Type.Float32 });
    const data = { entities: [{ id: "p", x: 0, health: 0 }, { id: "o", x: -2 }] };

    for (const F of [
      defineFormat(null, { entities: [oneOf(Player, Other)] }),
      defineFormat(null, { entities: [oneOf(Other, Player)] }),
    ]) {
      expect(F.decode(F.encode(data))).toStrictEqual(data);
      const target: any = { entities: [{ id: "o", x: 1 }, { id: "p", x: 1, health: 9 }] };
      expect(F.decodeInto(F.encode(data), target)).toStrictEqual(data);
    }
  });

  it("rejects formats made ambiguous by an optional field", () => {
    const A = defineFormat(34, { id: Type.String, x: optional(Type.Int), z: optional(Type.Int) });
    const B = defineFormat(35, { id: Type.String, x: Type.Int });
    expect(() => defineFormat(null, { a: oneOf(A, B) })).toThrow("distinguishable");
  });

  it("reuses elements in place when the format matches", () => {
    const target = GameState.decode(GameState.encode(mixed));
    const [first, , last] = target.entities;
    GameState.decodeInto(GameState.encode({ entities: [{ id: "n" }, { x: 1, y: 1 }, { x: 3, y: 4 }] }), target);
    expect(target.entities[0]).toBe(first);
    expect(target.entities[2]).toBe(last);
    expect(target).toEqual({ entities: [{ id: "n" }, { x: 1, y: 1 }, { x: 3, y: 4 }] });
  });

  it("reuses elements when an array shrinks and regrows", () => {
    const target = GameState.decode(GameState.encode(mixed));
    const elements = [...target.entities];
    GameState.decodeInto(GameState.encode({ entities: [] }), target);
    GameState.decodeInto(GameState.encode(mixed), target);
    target.entities.forEach((e, i) => expect(e).toBe(elements[i]));
  });

  it("reuses elements when formats change position", () => {
    const frames = [
      [{ id: "a" }, { x: 1, y: 1 }, { id: "b" }, { x: 2, y: 2 }],
      [{ x: 1, y: 1 }, { id: "b" }, { x: 2, y: 2 }, { id: "a" }],
    ].map(list => ({ data: { entities: list }, bytes: GameState.encode({ entities: list }, true) }));
    const target = GameState.decode(frames[0].bytes);
    const seen = new Set<any>();

    for (let i = 0; i < 100; i++) {
      const { data, bytes } = frames[i % 2];
      expect(GameState.decodeInto(bytes, target)).toStrictEqual(data);
      target.entities.forEach(e => seen.add(e));
    }
    expect(seen.size).toBeLessThanOrEqual(6);
  });

  it("never aliases elements after a failed decodeInto()", () => {
    const bytes = GameState.encode({ entities: [{ x: 1, y: 1 }, { id: "a" }, { x: 2, y: 2 }] }, true);
    const target = GameState.decode(GameState.encode(mixed));

    for (let len = 3; len < bytes.byteLength; len++) {
      expect(() => GameState.decodeInto(bytes.subarray(0, len), target)).toThrow();
      const { entities } = GameState.decodeInto(GameState.encode(mixed), target);
      expect(entities).toStrictEqual(mixed.entities);
      expect(new Set(entities).size).toBe(entities.length);
    }
  });

  it("works with encodeIntoLength() and bufferParser()", () => {
    const bytes = new Uint8Array(64);
    const len = GameState.encodeIntoLength(mixed, bytes);
    const handler = jest.fn();
    bufferParser().on(GameState, handler, { decodeInPlace: true }).processBuffer(bytes.subarray(0, len));
    expect(handler).toHaveBeenCalledWith(mixed);
  });

  it("runs validation and transforms of the matched format", () => {
    const Upper = defineFormat(21, { name: Type.String })
      .setTransforms({ name: [v => v.toUpperCase(), v => `${v}!`] })
      .setValidation({ name: v => v !== "BAD!" && v !== "bad" });
    const F = defineFormat(null, { a: [oneOf(Upper, Entity)] });
    expect(F.decode(F.encode({ a: [{ name: "x" }, { id: "x" }] }))).toEqual({ a: [{ name: "X!" }, { id: "x" }] });
    expect(() => F.encode({ a: [{ name: "bad" }] })).toThrow("validation");
    expect(() => F.setTransforms({ a: { name: (v: any) => v } } as any)).toThrow("directly");
  });

  it("supports 2-byte string headers", () => {
    const F = defineFormat(null, { a: oneOf(defineFormat("Aa", { p: Type.Bool }), defineFormat("Bb", { q: Type.Bool })) });
    const bytes = F.encode({ a: { q: true } }, true);
    expect([...bytes]).toEqual([0x42, 0x62, 1]);
    expect(F.decode(bytes)).toEqual({ a: { q: true } });
  });

  it("rejects formats that cannot be told apart", () => {
    const define = (...formats: any[]) => () => defineFormat(null, { a: oneOf(...formats) });
    expect(define(Entity, defineFormat(22, { id: Type.String }))).toThrow("distinguishable");
    expect(define(Entity, defineFormat(23, { z: optional(Type.String) }))).toThrow("distinguishable");
    expect(define(Entity, defineFormat(null, { z: Type.String }))).toThrow("unique header");
    expect(define(Entity, Entity)).toThrow("unique header");
    expect(define()).toThrow("expects formats");
    expect(define(Entity, undefined)).toThrow("expects formats");
  });

  it("rejects unmatched values and unknown headers", () => {
    for (const value of [{}, null, undefined, 1]) {
      expect(() => GameState.encode({ entities: [value] } as any)).toThrow("matches no");
    }
    expect(() => GameState.decode(new Uint8Array([0, 80, 1, 0, 99]))).toThrow("unknown");
  });
});

describe("allowDuplicateHeaders", () => {
  let warn: jest.SpyInstance;

  beforeEach(() => {
    warn = jest.spyOn(console, "warn").mockImplementation(() => {});
  });

  afterEach(() => {
    warn.mockRestore();
    setTinybufConfig({ allowDuplicateHeaders: false });
  });

  it("warns on duplicate explicit, string and automatic headers by default", () => {
    defineFormat(500, { a: Type.Int });
    defineFormat("Zz", { a: Type.Int });
    defineFormat({ a: Type.RegExp });
    expect(warn).not.toHaveBeenCalled();

    const dupe = defineFormat(500, { a: Type.Int });
    expect(warn).toHaveBeenLastCalledWith(expect.stringContaining("Duplicate format header: 500"));
    defineFormat("Zz", { b: Type.Bool });
    expect(warn).toHaveBeenLastCalledWith(expect.stringContaining("Duplicate format header: Zz"));
    defineFormat(0x5a7a, { b: Type.Bool });
    defineFormat({ b: Type.RegExp });
    expect(warn).toHaveBeenCalledTimes(4);
    expect(dupe.decode(dupe.encode({ a: 1 }))).toEqual({ a: 1 });
  });

  it("does not warn for headerless formats, inline objects or failed definitions", () => {
    defineFormat(null, { a: { b: Type.Date } });
    defineFormat(null, { a: { b: Type.Date } });
    defineFormat({ b: Type.Date });
    expect(() => defineFormat(502, { a: [] } as any)).toThrow("Array type");
    defineFormat(502, { a: Type.Int });
    expect(warn).not.toHaveBeenCalled();
  });

  it("is silent when enabled", () => {
    setTinybufConfig({ allowDuplicateHeaders: true });
    defineFormat(503, { a: Type.Int });
    defineFormat(503, { a: Type.Int });
    expect(warn).not.toHaveBeenCalled();
  });

  it.each([true, false])("always throws within a parser or oneOf (allowDuplicateHeaders: %s)", (allowDuplicateHeaders) => {
    setTinybufConfig({ allowDuplicateHeaders });
    const A = defineFormat(501, { a: Type.Int });
    const B = defineFormat(501, { b: Type.Int });
    expect(() => bufferParser().on(A, () => {}).on(B, () => {})).toThrow("collision");
    expect(() => defineFormat(null, { x: oneOf(A, B) })).toThrow("unique header");
  });
});
