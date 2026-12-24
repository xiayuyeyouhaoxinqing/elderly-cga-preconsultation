/**
 * 量表上传文件的基础检查。
 *
 * 只拦「连 JSON 都读不出来」的情况：大小、空文件、UTF-8 编码、空白内容、JSON 语法。
 * 结构与临床校验（sections/rules 是否齐全、计分口径等）仍由服务端负责，此处不做判断。
 */

/** 上传上限 1MiB，与页面提示保持一致。 */
export const SCALE_UPLOAD_MAX_BYTES = 1024 * 1024;

export type ScaleUploadIssue =
  | 'too_large'
  | 'empty_file'
  | 'not_utf8'
  | 'blank_content'
  | 'invalid_json'
  | 'read_failed';

export type ScaleUploadCheck =
  | { readonly ok: true; readonly text: string; readonly byteLength: number }
  | { readonly ok: false; readonly issue: ScaleUploadIssue; readonly message: string };

/** 供上传入口使用的最小文件接口，便于测试传入替身。 */
export interface ScaleUploadFileLike {
  readonly size: number;
  arrayBuffer(): Promise<ArrayBuffer>;
}

function fail(issue: ScaleUploadIssue, message: string): ScaleUploadCheck {
  return { ok: false, issue, message };
}

function formatBytes(size: number): string {
  if (size < 1024) return `${size} B`;
  const kib = size / 1024;
  return kib >= 1024 ? `${(kib / 1024).toFixed(2)} MB` : `${kib.toFixed(1)} KB`;
}

function tooLarge(size: number): ScaleUploadCheck {
  return fail('too_large', `文件大小 ${formatBytes(size)} 超过 1MiB 上限，请压缩或拆分后重新选择。`);
}

function locate(text: string, position: number): { line: number; column: number } {
  const end = Math.max(0, Math.min(position, text.length));
  let line = 1;
  let lineStart = 0;
  for (let index = 0; index < end; index += 1) {
    if (text.charCodeAt(index) === 10) {
      line += 1;
      lineStart = index + 1;
    }
  }
  return { line, column: end - lineStart + 1 };
}

/** 把引擎的 JSON 报错转成中文定位提示；取不到 position 时退回通用提示。 */
export function describeJsonError(text: string, error: unknown): string {
  const raw = error instanceof Error ? error.message : String(error);
  const matched = /position\s+(\d+)/i.exec(raw);
  if (!matched) return 'JSON 语法错误：无法解析文件内容，请检查括号、引号和末尾逗号。';
  const position = Number(matched[1]);
  const { line, column } = locate(text, position);
  return `JSON 语法错误：第 ${line} 行第 ${column} 列附近（字符位置 ${position}）无法解析，请检查括号、引号和末尾逗号。`;
}

/**
 * 纯字节检查：依次判定超限、空文件、UTF-8、空白内容、JSON 语法。
 * 任何输入都不抛异常，失败统一走 `{ ok: false, issue, message }`。
 */
export function checkScaleUploadBytes(
  bytes: Uint8Array,
  limit: number = SCALE_UPLOAD_MAX_BYTES,
): ScaleUploadCheck {
  const byteLength = bytes.byteLength;
  if (byteLength > limit) {
    return tooLarge(byteLength);
  }
  if (byteLength === 0) {
    return fail('empty_file', '所选文件是空的（0 字节），请选择包含量表 JSON 内容的文件。');
  }

  let text: string;
  try {
    text = new TextDecoder('utf-8', { fatal: true }).decode(bytes);
  } catch {
    return fail('not_utf8', '文件不是有效的 UTF-8 编码，请用 UTF-8 保存后重新选择。');
  }
  // Windows 记事本等编辑器可能带 BOM，JSON.parse 不接受，先去掉再解析。
  if (text.charCodeAt(0) === 0xfeff) text = text.slice(1);

  if (!text.trim()) {
    return fail('blank_content', '文件内容只有空白字符，请选择包含量表 JSON 内容的文件。');
  }

  try {
    JSON.parse(text);
  } catch (error) {
    return fail('invalid_json', describeJsonError(text, error));
  }

  return { ok: true, text, byteLength };
}

/** 读取文件字节并执行检查，读取本身失败（文件被移动、占用）时给出独立提示。 */
export async function readScaleUploadFile(
  file: ScaleUploadFileLike,
  limit: number = SCALE_UPLOAD_MAX_BYTES,
): Promise<ScaleUploadCheck> {
  if (file.size > limit) return tooLarge(file.size);

  let bytes: Uint8Array;
  try {
    bytes = new Uint8Array(await file.arrayBuffer());
  } catch {
    return fail('read_failed', '所选文件读取失败，可能已被移动或正在被占用，请重新选择。');
  }
  return checkScaleUploadBytes(bytes, limit);
}
