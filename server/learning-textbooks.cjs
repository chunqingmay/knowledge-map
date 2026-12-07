/** A stale canvas save may carry older textbook history than the map currently on disk. */
function retainElementTextbooks(previous, graph) {
  if (!Array.isArray(previous?.nodes) || !previous.zhiyeLearningMapId || previous.zhiyeLearningMapId !== graph.zhiyeLearningMapId) return;
  const stored = new Map(previous.nodes.filter((node) => Array.isArray(node?.learningTextbooks) && node.learningTextbooks.length)
    .map((node) => [node.id, node.learningTextbooks]));
  for (const node of graph.nodes) {
    const existing = stored.get(node?.id);
    if (!existing) continue;
    const seen = new Set(existing.map((entry) => entry?.id).filter(Boolean));
    const submitted = Array.isArray(node.learningTextbooks) ? node.learningTextbooks : [];
    node.learningTextbooks = [...existing];
    for (const entry of submitted) {
      if (!entry?.id || seen.has(entry.id)) continue;
      seen.add(entry.id);
      node.learningTextbooks.push(entry);
    }
  }
}

module.exports = { retainElementTextbooks };
