/* 封装文件夹同步模型并导出路径比较和扫描结果合并接口。 */ (function (root) {
  /** 将路径统一为小写正斜杠形式并去掉末尾分隔符，用于识别同一文件路径。 */
  const key = (p) => String(p).replace(/\\/g, '/').replace(/\/+$/, '').toLowerCase();
  /** 将目录扫描结果合并到指定根元素，复用标识并保留用户编辑；缺失路径只标记，返回新增、缺失及跳过数量。
   * @param data 待更新地图；rootId 为关联目录元素，result 为扫描结果，uid 负责生成新标识。
   * @returns added、missing、skipped、total 数量；会就地更新节点和根目录同步时间。
   */
  function merge(data, rootId, result, uid) {
    const rootNode = data.nodes.find(/* 判断当前项的标识是否匹配指定值。 */ (n) => n.id === rootId);
    if (!rootNode) throw Error('关联节点已被删除');
    const byId = new Map(
        data.nodes.map(/* 构建元素标识到元素对象的索引，供扫描合并查找。 */ (n) => [n.id, n]),
      ),
      scope = new Set([rootId]);
    const children = new Map();
    for (const n of data.nodes) {
      const p = n.mapId || null;
      if (!children.has(p)) children.set(p, []);
      children.get(p).push(n.id);
    }
    const queue = [rootId];
    for (let i = 0; i < queue.length; i++)
      for (const id of children.get(queue[i]) || [])
        if (!scope.has(id)) {
          scope.add(id);
          queue.push(id);
        }
    const byPath = new Map();
    for (const n of data.nodes) if (scope.has(n.id) && n.path) byPath.set(key(n.path), n);
    byPath.set(key(rootNode.path), rootNode);
    let added = 0;
    const seen = new Set([key(rootNode.path)]),
      position = new Map();
    for (const item of result.items) {
      const k = key(item.path),
        parent = byPath.get(key(item.parentPath));
      if (!parent) throw Error('目录数据缺少上级：' + item.path);
      seen.add(k);
      let n = byPath.get(k);
      if (!n) {
        const i = position.has(parent.id)
          ? position.get(parent.id)
          : (children.get(parent.id) || []).length;
        position.set(parent.id, i + 1);
        n = {
          id: uid(),
          title: item.name,
          sourceName: item.name,
          type: 'resource',
          mapId: parent.id,
          status: '0',
          intent: '',
          x: 200 + (i % 4) * 260,
          y: 220 + Math.floor(i / 4) * 130,
          path: item.path,
          directory: item.directory,
        };
        data.nodes.push(n);
        byPath.set(k, n);
        scope.add(n.id);
        added++;
      } else {
        n.mapId = parent.id;
        n.directory = item.directory;
      }
      n.syncRootId = rootId;
      n.missing = false;
    }
    const skipped = (result.skipped || []).map(
      /* 规范化被跳过路径，供缺失标记判断使用。 */ (s) => key(s.path),
    );
    let missing = 0;
    for (const n of data.nodes) {
      if (n.id === rootId || !scope.has(n.id) || !n.path) continue;
      const k = key(n.path);
      if (
        !seen.has(k) &&
        !skipped.some(
          /* 检查目标路径是否位于未能扫描的目录内，避免误标为已删除。 */ (s) =>
            k === s || k.startsWith(s + '/'),
        )
      ) {
        n.missing = true;
        missing++;
      }
    }
    rootNode.syncedAt = new Date().toISOString();
    rootNode.syncSkipped = (result.skipped || []).length;
    rootNode.syncFolder = true;
    return { added, missing, skipped: rootNode.syncSkipped, total: result.items.length };
  }
  const api = { key, merge };
  if (typeof module !== 'undefined') module.exports = api;
  else root.FolderSync = api;
})(globalThis);
