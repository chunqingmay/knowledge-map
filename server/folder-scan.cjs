const fs = require('node:fs/promises');
const path = require('node:path');
/** 广度优先扫描指定绝对目录的子目录和文件；不读取正文，跳过链接及不可读目录，返回条目与跳过原因。 */
async function scanFolder(root) {
  root = path.resolve(root);
  const stat = await fs.stat(root);
  if (!stat.isDirectory()) throw Error('这不是文件夹');
  const items = [],
    skipped = [],
    queue = [root];
  for (let i = 0; i < queue.length; i++) {
    const parentPath = queue[i];
    let entries;
    try {
      entries = await fs.readdir(parentPath, { withFileTypes: true });
    } catch (e) {
      skipped.push({ path: parentPath, reason: e.code || e.message });
      continue;
    }
    entries.sort(
      /* 将目录排在文件之前，同类条目再按名称排序。 */ (a, b) =>
        Number(b.isDirectory()) - Number(a.isDirectory()) || a.name.localeCompare(b.name),
    );
    for (const e of entries) {
      const p = path.join(parentPath, e.name);
      if (e.isSymbolicLink()) {
        skipped.push({ path: p, reason: '跳过链接目录或符号链接，避免循环' });
        continue;
      }
      if (!e.isDirectory() && !e.isFile()) continue;
      items.push({ name: e.name, path: p, parentPath, directory: e.isDirectory() });
      if (e.isDirectory()) queue.push(p);
    }
  }
  return { path: root, items, skipped };
}
module.exports = { scanFolder };
