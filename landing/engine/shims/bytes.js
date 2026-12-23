// A tiny stand-in for the parts of Node's Buffer that CashSight's Excel reader uses, so it runs in a browser.
const utf8 = new TextDecoder("utf-8");
export class Bytes extends Uint8Array {
  readUInt16LE(i) { return this[i] | (this[i + 1] << 8); }
  readUInt32LE(i) { return (this[i] | (this[i + 1] << 8) | (this[i + 2] << 16) | (this[i + 3] << 24)) >>> 0; }
  toString(encoding = "utf8", start = 0, end = this.length) {
    if (encoding !== "utf8" && encoding !== "utf-8") throw new Error("Only utf8 is supported here.");
    return utf8.decode(this.subarray(start, end));
  }
}
/** The only Buffer call the shared code makes: Buffer.from(base64Text, "base64"). */
export const BufferLike = {
  from(text, encoding) {
    if (encoding !== "base64") throw new Error("Only base64 is supported here.");
    const binary = atob(String(text));
    const out = new Bytes(binary.length);
    for (let i = 0; i < binary.length; i++) out[i] = binary.charCodeAt(i);
    return out;
  },
};
