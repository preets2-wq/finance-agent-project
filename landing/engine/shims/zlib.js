// inflateRawSync for browsers: a small DEFLATE decoder (RFC 1951) with the same result as Node's zlib.inflateRawSync.
import { Bytes } from "./bytes.js";

const LBASE = [3, 4, 5, 6, 7, 8, 9, 10, 11, 13, 15, 17, 19, 23, 27, 31, 35, 43, 51, 59, 67, 83, 99, 115, 131, 163, 195, 227, 258];
const LEXT = [0, 0, 0, 0, 0, 0, 0, 0, 1, 1, 1, 1, 2, 2, 2, 2, 3, 3, 3, 3, 4, 4, 4, 4, 5, 5, 5, 5, 0];
const DBASE = [1, 2, 3, 4, 5, 7, 9, 13, 17, 25, 33, 49, 65, 97, 129, 193, 257, 385, 513, 769, 1025, 1537, 2049, 3073, 4097, 6145, 8193, 12289, 16385, 24577];
const DEXT = [0, 0, 0, 0, 1, 1, 2, 2, 3, 3, 4, 4, 5, 5, 6, 6, 7, 7, 8, 8, 9, 9, 10, 10, 11, 11, 12, 12, 13, 13];
const ORDER = [16, 17, 18, 0, 8, 7, 9, 6, 10, 5, 11, 4, 12, 3, 13, 2, 14, 1, 15];

function table(lengths) {
  const count = new Uint16Array(16), symbol = new Uint16Array(lengths.length), offs = new Uint16Array(16);
  for (const l of lengths) count[l]++;
  count[0] = 0;
  for (let i = 1; i < 16; i++) offs[i] = offs[i - 1] + count[i - 1];
  for (let s = 0; s < lengths.length; s++) if (lengths[s]) symbol[offs[lengths[s]]++] = s;
  return { count, symbol };
}

let fixed = null;
const fixedTables = () => fixed ??= {
  lit: table([...Array(144).fill(8), ...Array(112).fill(9), ...Array(24).fill(7), ...Array(8).fill(8)]),
  dist: table(Array(30).fill(5)),
};

export function inflateRawSync(data, { maxOutputLength = Infinity } = {}) {
  let pos = 0, bitBuf = 0, bitCnt = 0, out = new Uint8Array(Math.min(Math.max(data.length * 4, 1024), maxOutputLength)), n = 0;
  const bits = (need) => {
    while (bitCnt < need) {
      if (pos >= data.length) throw new Error("unexpected end of data");
      bitBuf |= data[pos++] << bitCnt;
      bitCnt += 8;
    }
    const v = bitBuf & ((1 << need) - 1);
    bitBuf >>>= need; bitCnt -= need;
    return v;
  };
  const decode = (h) => {
    let code = 0, first = 0, index = 0;
    for (let len = 1; len < 16; len++) {
      code |= bits(1);
      const c = h.count[len];
      if (code - c < first) return h.symbol[index + (code - first)];
      index += c; first += c; first <<= 1; code <<= 1;
    }
    throw new Error("invalid code");
  };
  const put = (byte) => {
    if (n >= out.length) {
      if (out.length >= maxOutputLength) throw new RangeError("output too large");
      const bigger = new Uint8Array(Math.min(out.length * 2, maxOutputLength));
      bigger.set(out); out = bigger;
    }
    out[n++] = byte;
  };
  const codes = (lit, dist) => {
    for (;;) {
      const sym = decode(lit);
      if (sym < 256) put(sym);
      else if (sym === 256) return;
      else {
        const s = sym - 257;
        if (s >= 29) throw new Error("invalid length");
        const len = LBASE[s] + bits(LEXT[s]);
        const d = decode(dist);
        if (d >= 30) throw new Error("invalid distance");
        const back = DBASE[d] + bits(DEXT[d]);
        if (back > n) throw new Error("distance too far");
        for (let i = 0; i < len; i++) put(out[n - back]);
      }
    }
  };
  let last;
  do {
    last = bits(1);
    const type = bits(2);
    if (type === 0) {
      bitBuf = 0; bitCnt = 0;
      if (pos + 4 > data.length) throw new Error("unexpected end of data");
      const len = data[pos] | (data[pos + 1] << 8), nlen = data[pos + 2] | (data[pos + 3] << 8);
      if (len !== (~nlen & 0xffff)) throw new Error("invalid stored block");
      pos += 4;
      if (pos + len > data.length) throw new Error("unexpected end of data");
      for (let i = 0; i < len; i++) put(data[pos++]);
    } else if (type === 1) {
      const t = fixedTables();
      codes(t.lit, t.dist);
    } else if (type === 2) {
      const nlen = bits(5) + 257, ndist = bits(5) + 1, ncode = bits(4) + 4;
      const lengths = Array(19).fill(0);
      for (let i = 0; i < ncode; i++) lengths[ORDER[i]] = bits(3);
      const clTable = table(lengths);
      const all = [];
      while (all.length < nlen + ndist) {
        const sym = decode(clTable);
        if (sym < 16) all.push(sym);
        else {
          let prev = 0, rep;
          if (sym === 16) { if (!all.length) throw new Error("invalid repeat"); prev = all[all.length - 1]; rep = 3 + bits(2); }
          else if (sym === 17) rep = 3 + bits(3);
          else rep = 11 + bits(7);
          if (all.length + rep > nlen + ndist) throw new Error("invalid repeat");
          for (let i = 0; i < rep; i++) all.push(prev);
        }
      }
      codes(table(all.slice(0, nlen)), table(all.slice(nlen)));
    } else throw new Error("invalid block type");
  } while (!last);
  const result = new Bytes(n);
  result.set(out.subarray(0, n));
  return result;
}
