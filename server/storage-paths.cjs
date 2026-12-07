const fs = require('node:fs');
const path = require('node:path');
const { randomBytes } = require('node:crypto');

/** 只在首次缺少正式地图时迁移，已有正式地图始终优先。 */
/** 准备正式数据、备份和运行目录；仅在目标不存在时校验并备份迁移旧地图，独占创建令牌，返回目录与迁移来源。
 * @param dataDirectory 正式数据绝对目录；applicationRoot 为旧地图的程序搜索目录。
 * @returns 正式目录、运行目录、地图路径及实际迁移来源；磁盘写入仅用于新目录、备份、缺失地图或令牌。
 */
function prepareProductionData(dataDirectory, applicationRoot) {
  const directory = path.resolve(dataDirectory);
  const runtime = path.join(directory, 'runtime');
  const backups = path.join(directory, 'backups');
  for (const folder of [directory, runtime, backups]) fs.mkdirSync(folder, { recursive: true });
  const destination = path.join(directory, 'data.json');
  let migratedFrom = null;
  if (!fs.existsSync(destination) && !fs.existsSync(path.join(directory, 'maps', 'catalog.json'))) {
    const candidates = [
      // Earlier desktop releases saved the active map directly under LocalAppData/知野.
      ...(path.basename(directory) === '正式数据' ? [path.join(directory, '..', 'data.json')] : []),
      path.join(applicationRoot, 'storage', 'data.json'),
      path.join(applicationRoot, 'dist', '知野', 'storage', 'data.json'),
      path.join(applicationRoot, 'data.json'),
    ];
    const source = candidates.find(
      /* 按优先级选择第一个实际存在的旧地图来源。 */ (file) => fs.existsSync(file),
    );
    if (source) {
      const content = fs.readFileSync(source);
      const graph = JSON.parse(content.toString('utf8').replace(/^\uFEFF/, ''));
      if (!Array.isArray(graph.nodes) || !Array.isArray(graph.edges))
        throw new Error('旧地图格式无效，未迁移；原文件保持不变');
      const backup = path.join(
        backups,
        `migration-${Date.now()}-${randomBytes(4).toString('hex')}.json`,
      );
      fs.writeFileSync(backup, content, { flag: 'wx' });
      try {
        fs.writeFileSync(destination, content, { flag: 'wx' });
        migratedFrom = source;
      } catch (error) {
        if (error.code !== 'EEXIST') throw error;
      }
    }
  }
  const secretFile = path.join(runtime, 'native-token');
  try {
    fs.writeFileSync(secretFile, randomBytes(32).toString('hex'), { flag: 'wx' });
  } catch (error) {
    if (error.code !== 'EEXIST') throw error;
  }
  return { directory, runtime, dataFile: destination, migratedFrom };
}

module.exports = { prepareProductionData };
