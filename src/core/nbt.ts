import { gunzipSync, gzipSync, unzlibSync } from 'fflate';

export const TAG_END = 0;
export const TAG_BYTE = 1;
export const TAG_SHORT = 2;
export const TAG_INT = 3;
export const TAG_LONG = 4;
export const TAG_FLOAT = 5;
export const TAG_DOUBLE = 6;
export const TAG_BYTE_ARRAY = 7;
export const TAG_STRING = 8;
export const TAG_LIST = 9;
export const TAG_COMPOUND = 10;
export const TAG_INT_ARRAY = 11;
export const TAG_LONG_ARRAY = 12;

export type NbtCompound = Record<string, unknown>;

export interface NbtRoot {
  name: string;
  value: NbtCompound;
}

const textDecoder = new TextDecoder('utf-8');
const textEncoder = new TextEncoder();

class NbtReader {
  private view: DataView;
  private bytes: Uint8Array;
  private offset = 0;

  constructor(data: Uint8Array) {
    this.bytes = data;
    this.view = new DataView(data.buffer, data.byteOffset, data.byteLength);
  }

  readByte(): number {
    const v = this.view.getInt8(this.offset);
    this.offset += 1;
    return v;
  }

  readUByte(): number {
    const v = this.view.getUint8(this.offset);
    this.offset += 1;
    return v;
  }

  readShort(): number {
    const v = this.view.getInt16(this.offset, false);
    this.offset += 2;
    return v;
  }

  readUShort(): number {
    const v = this.view.getUint16(this.offset, false);
    this.offset += 2;
    return v;
  }

  readInt(): number {
    const v = this.view.getInt32(this.offset, false);
    this.offset += 4;
    return v;
  }

  readLong(): bigint {
    const v = this.view.getBigInt64(this.offset, false);
    this.offset += 8;
    return v;
  }

  readFloat(): number {
    const v = this.view.getFloat32(this.offset, false);
    this.offset += 4;
    return v;
  }

  readDouble(): number {
    const v = this.view.getFloat64(this.offset, false);
    this.offset += 8;
    return v;
  }

  readString(): string {
    const len = this.readUShort();
    const slice = this.bytes.subarray(this.offset, this.offset + len);
    this.offset += len;
    return textDecoder.decode(slice);
  }

  readPayload(tagType: number): unknown {
    switch (tagType) {
      case TAG_BYTE:
        return this.readByte();
      case TAG_SHORT:
        return this.readShort();
      case TAG_INT:
        return this.readInt();
      case TAG_LONG:
        return this.readLong();
      case TAG_FLOAT:
        return this.readFloat();
      case TAG_DOUBLE:
        return this.readDouble();
      case TAG_BYTE_ARRAY: {
        const len = this.readInt();
        const arr = new Int8Array(len);
        for (let i = 0; i < len; i++) {
          arr[i] = this.view.getInt8(this.offset + i);
        }
        this.offset += len;
        return arr;
      }
      case TAG_STRING:
        return this.readString();
      case TAG_LIST: {
        const elemType = this.readUByte();
        const len = this.readInt();
        const list: unknown[] = new Array(Math.max(0, len));
        for (let i = 0; i < len; i++) {
          list[i] = this.readPayload(elemType);
        }
        return list;
      }
      case TAG_COMPOUND: {
        const obj: NbtCompound = {};
        while (true) {
          const type = this.readUByte();
          if (type === TAG_END) break;
          const key = this.readString();
          obj[key] = this.readPayload(type);
        }
        return obj;
      }
      case TAG_INT_ARRAY: {
        const len = this.readInt();
        const arr = new Int32Array(len);
        for (let i = 0; i < len; i++) {
          arr[i] = this.view.getInt32(this.offset + i * 4, false);
        }
        this.offset += len * 4;
        return arr;
      }
      case TAG_LONG_ARRAY: {
        const len = this.readInt();
        const arr = new BigInt64Array(len);
        for (let i = 0; i < len; i++) {
          arr[i] = this.view.getBigInt64(this.offset + i * 8, false);
        }
        this.offset += len * 8;
        return arr;
      }
      default:
        throw new Error(`Unsupported NBT tag type: ${tagType} at offset ${this.offset}`);
    }
  }

  readRoot(): NbtRoot {
    const rootType = this.readUByte();
    if (rootType !== TAG_COMPOUND) {
      throw new Error(`Expected root TAG_Compound (10), got ${rootType}`);
    }
    const name = this.readString();
    const value = this.readPayload(TAG_COMPOUND) as NbtCompound;
    return { name, value };
  }
}

export function isGzipped(data: Uint8Array): boolean {
  return data.length >= 2 && data[0] === 0x1f && data[1] === 0x8b;
}

export function isZlibCompressed(data: Uint8Array): boolean {
  return data.length >= 2 && data[0] === 0x78 && (data[1] === 0x01 || data[1] === 0x5e || data[1] === 0x9c || data[1] === 0xda);
}

export function parseNbt(raw: Uint8Array): NbtRoot {
  const bytes = isGzipped(raw) ? gunzipSync(raw) : isZlibCompressed(raw) ? unzlibSync(raw) : raw;
  const reader = new NbtReader(bytes);
  return reader.readRoot();
}

// --- Typed NBT Builder & Writer (used for generating 1.12 .schematic and .litematic files) ---

export type TypedNbtTag =
  | { type: typeof TAG_BYTE; value: number }
  | { type: typeof TAG_SHORT; value: number }
  | { type: typeof TAG_INT; value: number }
  | { type: typeof TAG_LONG; value: bigint }
  | { type: typeof TAG_FLOAT; value: number }
  | { type: typeof TAG_DOUBLE; value: number }
  | { type: typeof TAG_BYTE_ARRAY; value: Int8Array | Uint8Array }
  | { type: typeof TAG_STRING; value: string }
  | { type: typeof TAG_LIST; elemType: number; value: TypedNbtTag[] }
  | { type: typeof TAG_COMPOUND; value: Record<string, TypedNbtTag> }
  | { type: typeof TAG_INT_ARRAY; value: Int32Array }
  | { type: typeof TAG_LONG_ARRAY; value: BigInt64Array };

export const nbt = {
  byte: (value: number): TypedNbtTag => ({ type: TAG_BYTE, value }),
  short: (value: number): TypedNbtTag => ({ type: TAG_SHORT, value }),
  int: (value: number): TypedNbtTag => ({ type: TAG_INT, value }),
  long: (value: bigint): TypedNbtTag => ({ type: TAG_LONG, value }),
  float: (value: number): TypedNbtTag => ({ type: TAG_FLOAT, value }),
  double: (value: number): TypedNbtTag => ({ type: TAG_DOUBLE, value }),
  byteArray: (value: Int8Array | Uint8Array): TypedNbtTag => ({ type: TAG_BYTE_ARRAY, value }),
  string: (value: string): TypedNbtTag => ({ type: TAG_STRING, value }),
  list: (elemType: number, value: TypedNbtTag[]): TypedNbtTag => ({ type: TAG_LIST, elemType, value }),
  compound: (value: Record<string, TypedNbtTag>): TypedNbtTag => ({ type: TAG_COMPOUND, value }),
  intArray: (value: Int32Array): TypedNbtTag => ({ type: TAG_INT_ARRAY, value }),
  longArray: (value: BigInt64Array): TypedNbtTag => ({ type: TAG_LONG_ARRAY, value }),
};

class NbtWriter {
  private chunks: Uint8Array[] = [];

  private push(bytes: Uint8Array): void {
    this.chunks.push(bytes);
  }

  writeByte(v: number): void {
    const b = new Uint8Array(1);
    new DataView(b.buffer).setInt8(0, v);
    this.push(b);
  }

  writeUByte(v: number): void {
    this.push(new Uint8Array([v & 0xff]));
  }

  writeShort(v: number): void {
    const b = new Uint8Array(2);
    new DataView(b.buffer).setInt16(0, v, false);
    this.push(b);
  }

  writeUShort(v: number): void {
    const b = new Uint8Array(2);
    new DataView(b.buffer).setUint16(0, v, false);
    this.push(b);
  }

  writeInt(v: number): void {
    const b = new Uint8Array(4);
    new DataView(b.buffer).setInt32(0, v, false);
    this.push(b);
  }

  writeLong(v: bigint): void {
    const b = new Uint8Array(8);
    new DataView(b.buffer).setBigInt64(0, v, false);
    this.push(b);
  }

  writeFloat(v: number): void {
    const b = new Uint8Array(4);
    new DataView(b.buffer).setFloat32(0, v, false);
    this.push(b);
  }

  writeDouble(v: number): void {
    const b = new Uint8Array(8);
    new DataView(b.buffer).setFloat64(0, v, false);
    this.push(b);
  }

  writeString(s: string): void {
    const encoded = textEncoder.encode(s);
    this.writeUShort(encoded.length);
    this.push(encoded);
  }

  writePayload(tag: TypedNbtTag): void {
    switch (tag.type) {
      case TAG_BYTE:
        this.writeByte(tag.value);
        break;
      case TAG_SHORT:
        this.writeShort(tag.value);
        break;
      case TAG_INT:
        this.writeInt(tag.value);
        break;
      case TAG_LONG:
        this.writeLong(tag.value);
        break;
      case TAG_FLOAT:
        this.writeFloat(tag.value);
        break;
      case TAG_DOUBLE:
        this.writeDouble(tag.value);
        break;
      case TAG_BYTE_ARRAY:
        this.writeInt(tag.value.length);
        this.push(new Uint8Array(tag.value.buffer, tag.value.byteOffset, tag.value.byteLength));
        break;
      case TAG_STRING:
        this.writeString(tag.value);
        break;
      case TAG_LIST:
        this.writeUByte(tag.elemType);
        this.writeInt(tag.value.length);
        for (const item of tag.value) {
          this.writePayload(item);
        }
        break;
      case TAG_COMPOUND:
        for (const [k, v] of Object.entries(tag.value)) {
          this.writeUByte(v.type);
          this.writeString(k);
          this.writePayload(v);
        }
        this.writeUByte(TAG_END);
        break;
      case TAG_INT_ARRAY: {
        this.writeInt(tag.value.length);
        const b = new Uint8Array(tag.value.length * 4);
        const dv = new DataView(b.buffer);
        for (let i = 0; i < tag.value.length; i++) dv.setInt32(i * 4, tag.value[i], false);
        this.push(b);
        break;
      }
      case TAG_LONG_ARRAY: {
        this.writeInt(tag.value.length);
        const b = new Uint8Array(tag.value.length * 8);
        const dv = new DataView(b.buffer);
        for (let i = 0; i < tag.value.length; i++) dv.setBigInt64(i * 8, tag.value[i], false);
        this.push(b);
        break;
      }
    }
  }

  toUint8Array(): Uint8Array {
    let total = 0;
    for (const c of this.chunks) total += c.length;
    const out = new Uint8Array(total);
    let pos = 0;
    for (const c of this.chunks) {
      out.set(c, pos);
      pos += c.length;
    }
    return out;
  }
}

export function writeNbt(rootName: string, root: Record<string, TypedNbtTag>, gzip = true): Uint8Array {
  const writer = new NbtWriter();
  writer.writeUByte(TAG_COMPOUND);
  writer.writeString(rootName);
  writer.writePayload(nbt.compound(root));
  const raw = writer.toUint8Array();
  return gzip ? gzipSync(raw) : raw;
}
