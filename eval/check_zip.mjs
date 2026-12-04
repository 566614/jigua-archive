/*
 * check_zip.mjs — 校验 dist/jigua-archive-aiui.zip 与 aiui/ 源码逐字节一致。
 *
 * 血的教训：12-03 临场认人功能提交后，zip 包还是两小时前的旧版。
 * 评委如果照 README 上传这个包，主推功能一个都没有。
 * 所以把「包内容 = 当前源码」做成自动检查，避免再次靠人记。
 *
 * 不引第三方库：Node 内置 zlib 手工解 deflate 的 stored 条目，
 * 或直接调用系统 python 的 zipfile（项目本来就依赖 python 跑评测）。
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { execFileSync } from 'node:child_process';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const ZIP = path.join(ROOT, 'dist', 'jigua-archive-aiui.zip');

if (!fs.existsSync(ZIP)) {
  console.log('FAIL  zip 不存在：' + ZIP);
  process.exit(1);
}

const script = `
import zipfile, pathlib, json, sys
z = zipfile.ZipFile(r'${ZIP}')
bad = []
for n in z.namelist():
    p = pathlib.Path(r'${ROOT}') / n
    if not p.is_file():
        bad.append({'file': n, 'why': '源码中不存在'})
        continue
    if z.read(n) != p.read_bytes():
        bad.append({'file': n, 'why': '内容不一致'})
src = set(p.relative_to(r'${ROOT}').as_posix() for p in (pathlib.Path(r'${ROOT}') / 'aiui').rglob('*') if p.is_file())
missing = sorted(src - set(z.namelist()))
print(json.dumps({'bad': bad, 'missing': missing, 'count': len(z.namelist())}))
`;

const raw = execFileSync('python', ['-c', script], { encoding: 'utf8' });
const result = JSON.parse(raw);

console.log('=== AIUI 导入包一致性 ===');
console.log('  包内文件数 ' + result.count);
if (result.bad.length) {
  result.bad.forEach((b) => console.log('  DIFF ' + b.file + '  ' + b.why));
}
if (result.missing.length) {
  result.missing.forEach((m) => console.log('  MISS ' + m + '  未打进包'));
}
if (!result.bad.length && !result.missing.length) {
  console.log('  PASS  包内每个文件都与当前源码一致');
  process.exit(0);
}
console.log('  FAIL  包已过期，重打：python -c "zip aiui 源文件"');
process.exit(1);
