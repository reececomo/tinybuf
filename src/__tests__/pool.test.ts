import { bufferParser, defineFormat, setTinybufConfig } from "../index";
import { BufferFormat } from "../core/BufferFormat";
import { Type } from "../core/Type";

const define = (): BufferFormat<{ n: "u16" }> => defineFormat(1, { n: Type.UInt16 });
const range = (n: number): number[] => Array.from({ length: n }, (_, i) => i);

describe("pools", () => {
  afterEach(() => setTinybufConfig({ poolSize: 50, useGlobalEncodingBuffer: false, safe: false }));

  describe("encode()", () => {
    it("keeps the last 50 views intact by default", () => {
      const F = define();
      const views = range(50).map(n => F.encode({ n }));
      expect(views.map(v => F.decode(v).n)).toEqual(range(50));

      expect(F.encode({ n: 99 })).toBe(views[0]);
      expect(F.decode(views[0]).n).toBe(99);
      expect(F.decode(views[1]).n).toBe(1);
    });

    it("follows poolSize when it changes", () => {
      const F = define();
      setTinybufConfig({ poolSize: 3 });
      const views = range(7).map(n => F.encode({ n }));
      expect(new Set(views).size).toBe(3);

      setTinybufConfig({ poolSize: 1 });
      expect(F.encode({ n: 1 })).toBe(F.encode({ n: 2 }));

      setTinybufConfig({ poolSize: 4 });
      expect(new Set(range(8).map(n => F.encode({ n }))).size).toBe(4);
    });

    it("does not use up entries when copying", () => {
      const F = define();
      setTinybufConfig({ poolSize: 2 });
      const view = F.encode({ n: 1 });
      const copies = range(5).map(n => F.encode({ n }, true));
      expect(F.decode(view).n).toBe(1);
      expect(copies.map(v => F.decode(v).n)).toEqual(range(5));
    });

    it("isolates formats, unless they share a global pool", () => {
      const [A, B] = [define(), define()];
      setTinybufConfig({ poolSize: 1 });
      expect(A.encode({ n: 1 }).buffer).not.toBe(B.encode({ n: 2 }).buffer);

      setTinybufConfig({ useGlobalEncodingBuffer: true });
      expect(A.encode({ n: 1 }).buffer).toBe(B.encode({ n: 2 }).buffer);
    });

    it.each([false, true])("survives encoding inside a transform (safe: %s)", (safe) => {
      setTinybufConfig({ safe, useGlobalEncodingBuffer: true });
      const Inner = define();
      const Outer = defineFormat(2, { a: Type.UInt8, b: Type.UInt8 })
        .setTransforms({ b: v => Inner.encode({ n: 0xffff }) && v });
      expect([...Outer.encode({ a: 1, b: 2 })]).toEqual([0, 2, 1, 2]);
    });
  });

  describe("bufferParser() with decodeInPlace", () => {
    it("rotates through poolSize objects per format", () => {
      setTinybufConfig({ poolSize: 3 });
      const F = define();
      const seen: any[] = [];
      const parser = bufferParser().on(F, data => seen.push(data), { decodeInPlace: true });

      range(3).forEach(n => parser.processBuffer(F.encode({ n })));
      expect(seen).toEqual([{ n: 0 }, { n: 1 }, { n: 2 }]);

      parser.processBuffer(F.encode({ n: 9 }));
      expect(seen[3]).toBe(seen[0]);
      expect(seen).toEqual([{ n: 9 }, { n: 1 }, { n: 2 }, { n: 9 }]);
    });
  });
});
