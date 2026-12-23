import { describe, expect, it } from 'vitest';
import {
  SCALE_UPLOAD_MAX_BYTES,
  checkScaleUploadBytes,
  describeJsonError,
  readScaleUploadFile,
} from '@/lib/scaleUploadFile';

const encode = (text: string) => new TextEncoder().encode(text);

const fileOf = (bytes: Uint8Array, override?: { size?: number; fail?: boolean }) => ({
  size: override?.size ?? bytes.byteLength,
  arrayBuffer: async () => {
    if (override?.fail) throw new Error('NotReadableError');
    return bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer;
  },
});

describe('checkScaleUploadBytes', () => {
  it('接受合法 JSON 并原样返回文本', () => {
    const text = '{"scale_code":"WST888-B01","sections":[],"rules":[]}';
    const result = checkScaleUploadBytes(encode(text));
    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.text).toBe(text);
      expect(result.byteLength).toBe(encode(text).byteLength);
    }
  });

  it('空文件（0 字节）判为 empty_file', () => {
    const result = checkScaleUploadBytes(new Uint8Array(0));
    expect(result).toMatchObject({ ok: false, issue: 'empty_file' });
  });

  it('超出 1MiB 上限判为 too_large', () => {
    const result = checkScaleUploadBytes(new Uint8Array(SCALE_UPLOAD_MAX_BYTES + 1));
    expect(result).toMatchObject({ ok: false, issue: 'too_large' });
    if (!result.ok) expect(result.message).toContain('1MiB');
  });

  it('非 UTF-8 字节判为 not_utf8，而不是静默替换成乱码', () => {
    const result = checkScaleUploadBytes(new Uint8Array([0x7b, 0xc3, 0x28, 0x7d]));
    expect(result).toMatchObject({ ok: false, issue: 'not_utf8' });
  });

  it('只有空白字符判为 blank_content', () => {
    const result = checkScaleUploadBytes(encode('  \n\t\r\n '));
    expect(result).toMatchObject({ ok: false, issue: 'blank_content' });
  });

  it('JSON 语法错误判为 invalid_json 并给出行列定位', () => {
    const result = checkScaleUploadBytes(encode('{\n  "a": 1,,\n}'));
    expect(result).toMatchObject({ ok: false, issue: 'invalid_json' });
    if (!result.ok) expect(result.message).toMatch(/第 \d+ 行第 \d+ 列附近/);
  });

  it('带 BOM 的合法 JSON 仍可通过', () => {
    const result = checkScaleUploadBytes(new Uint8Array([0xef, 0xbb, 0xbf, ...encode('{"a":1}')]));
    expect(result.ok).toBe(true);
    if (result.ok) expect(result.text).toBe('{"a":1}');
  });

  it('任何字节都不抛异常', () => {
    const inputs = [new Uint8Array([0x80]), new Uint8Array([0xff, 0xfe]), new Uint8Array([0x00]), new Uint8Array([0x7b])];
    for (const input of inputs) expect(() => checkScaleUploadBytes(input)).not.toThrow();
  });
});

describe('describeJsonError', () => {
  it('把 position 换算成行列', () => {
    const text = '{\n  "a": 1,,\n}';
    const message = describeJsonError(text, new SyntaxError('Unexpected token , in JSON at position 11'));
    expect(message).toContain('第 2 行第 10 列');
    expect(message).toContain('字符位置 11');
  });

  it('position 超出文本长度时不越界', () => {
    const message = describeJsonError('{}', new SyntaxError('Unexpected end of JSON input at position 99'));
    expect(message).toContain('第 1 行第 3 列');
  });

  it('取不到 position 时退回通用提示', () => {
    const message = describeJsonError('{}', new SyntaxError('Unexpected end of JSON input'));
    expect(message).toContain('JSON 语法错误');
    expect(message).not.toContain('字符位置');
  });
});

describe('readScaleUploadFile', () => {
  it('读取合法文件返回文本', async () => {
    const result = await readScaleUploadFile(fileOf(encode('{"a":1}')));
    expect(result.ok).toBe(true);
  });

  it('超出上限时直接拒绝且不读取内容', async () => {
    let called = false;
    const result = await readScaleUploadFile({
      size: SCALE_UPLOAD_MAX_BYTES + 1,
      arrayBuffer: async () => {
        called = true;
        return new ArrayBuffer(0);
      },
    });
    expect(result).toMatchObject({ ok: false, issue: 'too_large' });
    expect(called).toBe(false);
  });

  it('读取失败判为 read_failed', async () => {
    const result = await readScaleUploadFile(fileOf(encode('{"a":1}'), { fail: true }));
    expect(result).toMatchObject({ ok: false, issue: 'read_failed' });
  });
});
