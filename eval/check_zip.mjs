/*
 * check_zip.mjs — 校验 dist/jigua-archive-aiui.zip 与 aiui/ 源码逐字节一致。
 *
 * 血的教训：12-03 临场认人功能提交后，zip 包还是两小时前的旧版。
 * 评委如果照 README 上传这个包，主推功能一个都没有。
 * 所以把「包内容 = 当前源码」做成自动检查，避免再次靠人记。
 *
 * 用 Python 标准库 zipfile 逐文件比对。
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
z = zipfile.ZipFile(sys.argv[1])
root = pathlib.Path(sys.argv[2]) / 'aiui'
src = {p.relative_to(root).as_posix() for p in root.rglob('*') if p.is_file() and '.aix' not in p.relative_to(root).parts}
src.discard('pages/index/_sim.mjs')
bad = []
seen = set()
for entry in z.infolist():
    n = entry.filename
    if n not in src or n in seen:
        bad.append({'file': n, 'why': '不属于 AIUI 源文件或重复打包'})
        continue
    seen.add(n)
    if z.read(entry) != (root / n).read_bytes():
        bad.append({'file': n, 'why': '内容不一致'})
missing = sorted(src - seen)
print(json.dumps({'bad': bad, 'missing': missing, 'count': len(z.namelist())}))
`;

const raw = execFileSync('python', ['-c', script, ZIP, ROOT], { encoding: 'utf8' });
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
console.log('  FAIL  请运行 npm run package:aiui 重打包');
process.exit(1);
