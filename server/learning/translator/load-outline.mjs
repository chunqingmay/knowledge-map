import { extname } from 'node:path';

const formats = new Set(['.md', '.markdown', '.txt', '.json']);

function outlineNodeFromBackup(node) {
  const { id, mapId, title, description, outlineTitle, outlinePosition, x, y } = node ?? {};
  const legacyTitle = outlineTitle && outlinePosition && title === `${outlineTitle}\n${outlinePosition}`;
  return {
    id,
    parentId: mapId,
    title: legacyTitle ? outlineTitle : title ?? outlineTitle,
    position: typeof description === 'string' ? description : outlinePosition,
    x,
    y,
  };
}

/** 将翻译机导出的知野备份还原成目录，由 convertOutline 校验层级和关系。 */
function outlineFromBackup(backup) {
  const metadata = backup.domainOutline;
  if (!metadata || typeof metadata !== 'object' || Array.isArray(metadata)) {
    throw new Error('请在知野的「文件」菜单中使用「导入备份」打开这份地图。');
  }
  if (!Array.isArray(backup.nodes) || !Array.isArray(backup.edges)) {
    throw new Error('翻译机备份需要包含元素和连线列表。');
  }
  return {
    identity: metadata.id,
    domain: metadata.domain,
    scope: metadata.scope,
    references: metadata.references,
    gaps: metadata.gaps,
    nodes: backup.nodes.map(outlineNodeFromBackup),
    relations: backup.edges.map((edge) => ({
      from: edge?.from,
      to: edge?.to,
      label: edge?.label,
      reason: edge?.outlineReason,
    })),
  };
}

/** 旧进度文件提供已生成的目录，待生成的任务由右侧预览中的分支操作替代。 */
function outlineFromCheckpoint(checkpoint) {
  const { outline, nextIndex, pending } = checkpoint;
  if (!Array.isArray(outline?.nodes) || !outline.nodes.length) {
    throw new Error('这份进度文件里还没有可预览的目录节点。');
  }
  if (Number.isSafeInteger(nextIndex) && nextIndex >= 0 && nextIndex < pending.length) {
    const gaps = outline.gaps ?? [];
    if (!Array.isArray(gaps)) throw new Error('这份进度文件的待确认事项格式无效。');
    return { ...outline, gaps: [...gaps, '旧进度仅包含当时已绘制的目录。可在预览中选择节点创建分支。'] };
  }
  return outline;
}

/** 读取用户所选文件的文本，返回 Markdown 或标准目录数据。 */
export function loadOutlineFile(source, filename) {
  if (typeof source !== 'string') throw new Error('无法读取目录文件。');
  const content = source.replace(/^\uFEFF/u, '');
  if (!content.trim()) throw new Error('目录文件为空。');
  const extension = typeof filename === 'string' ? extname(filename).toLowerCase() : '';
  if (extension && !formats.has(extension)) {
    throw new Error('请选择 Markdown、文本或 JSON 目录文件。');
  }
  if (extension === '.md' || extension === '.markdown') return content;
  if (extension !== '.json' && !/^\s*\{\s*"/u.test(content)) return content;

  let document;
  try {
    document = JSON.parse(content);
  } catch (error) {
    throw new Error('目录文件的 JSON 格式有误，请检查文件内容。', { cause: error });
  }
  if (!document || typeof document !== 'object' || Array.isArray(document)) {
    throw new Error('目录 JSON 应包含领域名称和节点列表。');
  }
  if (document.version === 1 && Array.isArray(document.pending)) return outlineFromCheckpoint(document);
  if (Object.hasOwn(document, 'domainOutline') || Array.isArray(document.edges)) return outlineFromBackup(document);
  if (typeof document.domain === 'string' && Array.isArray(document.nodes)) return document;
  throw new Error('目录 JSON 应包含领域名称和节点列表。');
}
