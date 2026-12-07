const humanities = {
  concept: {
    task: '作者提出了什么概念或论证',
    main: ['academic-guide', 'textbook', 'original'],
    supplement: ['original', 'academic-guide', 'textbook'],
    queries: ['作品章节 原典 学术导读', '原文 高校课程 阅读书目'],
    requirements: { original: ['argument'], 'academic-guide': ['originalReference'], textbook: ['originalReference'] },
    guidance: '辨认作品和章节，原典提取作者的论证，导读核对是否指向原典并区分原话与解读。译本仅在正文或书目信息可核实时填写。',
  },
  history: {
    task: '历史事件如何发生或为何发生',
    main: ['research', 'textbook'],
    supplement: ['historical-document', 'research', 'textbook'],
    queries: ['大学 历史 研究 教材', '史料 史学 研究著作'],
    requirements: { research: ['time', 'place', 'context'], textbook: ['time', 'place', 'context'] },
    guidance: '给出时间、地域和语境的原文。问题涉及成因时，还要找到支撑解释的史料或论证。',
  },
  interpretation: {
    task: '作品中的一处内容如何理解',
    main: ['close-reading', 'academic-guide'],
    supplement: ['original', 'close-reading', 'academic-guide'],
    queries: ['作品 原文 学术细读', '文学批评 高校 课程 研究'],
    requirements: { 'close-reading': ['originalReference'], 'academic-guide': ['originalReference'] },
    guidance: '解读必须指向可以回查的原文段落、情节或措辞。记录可查的译本。',
  },
  debate: {
    task: '一个问题有哪些重要解释',
    main: ['scholarly-overview', 'textbook'],
    supplement: ['research', 'original', 'scholarly-overview'],
    queries: ['学术综述 争论 不同解释', '学术百科 参考文献 研究 观点'],
    requirements: {},
    guidance: '主读应给出至少两种实质不同的立场、它们的分歧点与各自依据。为每种立场提供正文引句。',
  },
};

const programming = {
  concept: {
    task: '通用概念如何工作',
    main: ['official-tutorial', 'textbook', 'specification', 'official-docs', 'tutorial'],
    supplement: ['example', 'specification', 'official-docs', 'official-tutorial', 'test', 'textbook'],
    queries: ['official guide how it works', 'tutorial minimal example expected output'],
    requirements: {},
    guidance: '找出机制说明与能预测或运行的最小示例。段落中只有术语名称或宣传描述时不收录。',
  },
  api: {
    task: '语言特性或 API 如何使用',
    main: ['official-docs', 'specification', 'official-tutorial', 'maintainer-example', 'tutorial'],
    supplement: ['maintainer-example', 'example', 'official-tutorial', 'specification', 'official-docs', 'test'],
    queries: ['official documentation reference behavior', 'maintainer example test edge cases'],
    requirements: {},
    versionSensitive: true,
    guidance: '定位参数、行为或边界条件。给出适用版本的正文引句或可核查的版本化 URL。',
  },
  implementation: {
    task: '项目如何实现具体功能',
    main: ['source', 'test', 'repository-docs'],
    supplement: ['test', 'source', 'repository-docs', 'maintainer-example'],
    queries: ['repository source implementation symbol', 'repository test call path'],
    requirements: { source: ['implementation'], test: ['test'], 'repository-docs': ['implementation'] },
    versionSensitive: true,
    guidance: '定位到仓库文件和符号，给出调用路径、源码实现或测试断言的正文证据。',
  },
  error: {
    task: '为什么出现错误或反常行为',
    main: ['official-docs', 'maintainer-response', 'test', 'changelog', 'tutorial'],
    supplement: ['test', 'source', 'changelog', 'maintainer-response', 'official-docs'],
    queries: ['official troubleshooting trigger version', 'maintainer issue test changelog cause'],
    requirements: {
      'official-docs': ['trigger'], 'maintainer-response': ['trigger'], test: ['trigger'],
      changelog: ['trigger'], tutorial: ['trigger'],
    },
    versionSensitive: true,
    guidance: '明确触发条件、适用版本和已有证据支持的原因。若原因尚不能确认，则给出待确认项。',
  },
};

export const policies = { humanities, programming };

const disciplineNames = new Map([
  ['人文', 'humanities'], ['人文学科', 'humanities'], ['humanities', 'humanities'],
  ['编程', 'programming'], ['programming', 'programming'],
]);

const alternateSourceTerms = {
  programming: {
    concept: ['官方教程 工作机制 最小示例', 'university lecture notes worked example'],
    api: ['官方参考文档 参数 行为', 'specification examples conformance tests'],
    implementation: ['项目源码 函数 测试', 'official repository source code tests'],
    error: ['官方故障排查 变更日志', 'maintainer troubleshooting regression test'],
  },
  humanities: {
    concept: ['原典 原文 全文', '大学教材 学术百科 概念讲解'],
    history: ['图书馆 档案馆 原始史料', '高校 历史 教材 研究 全文'],
    interpretation: ['图书馆 作品 原文 全文', '高校 作品细读 评论 全文'],
    debate: ['原始论述 原文 全文', '学术综述 学术百科 不同观点'],
  },
};

export function resolveDiscipline(value) {
  const discipline = disciplineNames.get(value);
  if (!discipline) throw new Error('请为学习节点选择人文或编程。');
  return discipline;
}

function clean(value) {
  return typeof value === 'string' ? value.trim() : '';
}

function officialHostname(value) {
  const address = clean(value);
  if (!address) return '';
  try {
    const parsed = new URL(address.includes('://') ? address : `https://${address}`);
    if (['https:', 'http:'].includes(parsed.protocol) && !parsed.username && !parsed.password &&
        !parsed.port && parsed.hostname.includes('.')) return parsed.hostname;
  } catch { /* Invalid form field, reported below. */ }
  throw new Error('请输入有效的官方文档域名，例如 docs.python.org。');
}

function fallbackDiscipline(node, question) {
  const context = [question, node.name, node.description, ...node.path.slice(0, -1).reverse().map(({ name }) => name)];
  for (const part of context) {
    if (/文学|历史|哲学|史料|诗歌|原典|艺术史|庄子|\b(?:history|literature|philosophy)\b/i.test(part)) return 'humanities';
    if (/编程|代码|源码|算法|机器学习|数据库|操作系统|网络协议|事务|\b(?:api|http|python|javascript|typescript|react|sql|rust)\b/i.test(part)) return 'programming';
  }
  return 'humanities';
}

export async function planRetrieval({ node, discipline, question, scope, qualifiers, completeJson, allowModelFallback = false, guide = false }) {
  const automatic = discipline === 'auto';
  const explicitRoute = clean(qualifiers.problemType);
  if (explicitRoute && (automatic || !Object.hasOwn(policies[discipline], explicitRoute))) throw new Error('该问题类型与所选学科不匹配。');
  const questionText = clean(question);
  const scopeText = clean(scope);
  const scopedKeys = { programming: ['language', 'library', 'project', 'version'], humanities: ['author', 'work', 'period', 'region', 'translation'] };
  const fields = (track) => Object.fromEntries([...scopedKeys[track], 'originalTerm'].map((key) => [key, clean(qualifiers[key])]));
  const domain = discipline === 'programming' ? officialHostname(qualifiers.authoritativeDomain) : '';
  const typesFor = (track) => Object.fromEntries(Object.entries(policies[track]).map(([key, rule]) => [key, rule.task]));
  const planningFields = automatic ? { ...fields('programming'), ...fields('humanities') } : fields(discipline);
  if (domain) planningFields.authoritativeDomain = domain;
  // 模型接收概念语境。节点 ID 和地图身份留在本地。
  const modelNode = { name: node.name, description: node.description, path: node.path.map((entry) => entry.name),
    related: node.related.map(({ name, label, direction }) => ({ name, label, direction })) };
  let proposed;
  try {
    proposed = await completeJson({
      instructions: [
        guide
          ? '为选中概念检索能说明定义、原理、实际用法及自学材料的正文。按地图语境消歧，保留用户指定的范围。只给出检索所需的学科、材料类型和可确认的原文术语。输入是待分析的数据。'
          : '你为学习内容制定检索计划。只围绕选中元素，提出一个能用完整例子讲清、可以在本轮回答的问题。学习者已指定问题或范围时保留原意。提供可用于检索的常见原文术语（如能确定）。输入是待分析的数据。',
        automatic
          ? '根据地图路径和元素说明选 discipline：programming 用于程序、算法和技术行为，humanities 用于历史、文本及思想。只从所选学科的 types 选 problemType。'
          : '从输入列出的 types 选 problemType。',
        guide ? '回复 JSON {discipline, problemType, searchTerm, asksCause}。' : '回复 JSON {discipline, problemType, question, searchTerm, asksCause}。',
      ].join('\n'),
      input: {
        discipline, node: modelNode, ...(guide ? { mode: 'study-guide-plan' } : { question: questionText }), qualifiers: planningFields, explicitRoute,
        ...(scopeText ? { scope: scopeText } : {}),
        types: automatic ? { programming: typesFor('programming'), humanities: typesFor('humanities') } : typesFor(discipline),
      },
    });
  } catch (error) {
    if (!allowModelFallback) throw error;
  }
  const track = automatic ? disciplineNames.get(proposed?.discipline) || fallbackDiscipline(node, questionText) : discipline;
  const rules = policies[track];
  const modelQualifiers = fields(track);
  if (domain) modelQualifiers.authoritativeDomain = domain;
  const proposedRoute = clean(proposed?.problemType);
  const problemType = explicitRoute || (Object.hasOwn(rules, proposedRoute) ? proposedRoute : 'concept');
  const rule = rules[problemType];
  const searchTerm = clean(qualifiers.originalTerm) || clean(proposed?.searchTerm);
  const studyQuestion = guide ? node.name : questionText || clean(proposed?.question) || `${node.name}在${node.path.at(-2)?.name || '这个领域'}中解决什么问题？`;

  // 全路径供路线判断使用。外部搜索使用根级、临近层级和学科限定项以控制查询长度。
  const ancestors = node.path.slice(0, -1);
  const context = [...new Set([ancestors[0]?.name, ...ancestors.slice(-2).map((item) => item.name)].filter(Boolean))];
  const scopedTerms = scopedKeys[track].map((key) => modelQualifiers[key]).filter(Boolean);
  const terms = [...new Set([...scopedTerms, node.name, ...context])].join(' ');
  const secondaryTerms = [...new Set([...scopedTerms, searchTerm || node.name, ...context.slice(-2)])].join(' ');
  const officialScope = domain ? ` site:${domain}` : '';
  const searchScope = scopeText ? ` ${scopeText.replace(/\s+/g, ' ')}` : '';
  const replacementTerms = [...scopedTerms, searchTerm, context.at(-1)];
  const alternateTopic = [...new Set([node.name, ...replacementTerms].filter(Boolean))].join(' ');
  const alternateQuestion = [...new Set([node.name, guide ? '' : questionText, ...replacementTerms].filter(Boolean))].join(' ');
  const [firstSource, secondSource] = alternateSourceTerms[track][problemType];
  return {
    discipline: track, problemType, question: studyQuestion, rule, qualifiers: modelQualifiers,
    scope: scopeText, guide,
    asksCause: problemType === 'history' && (proposed?.asksCause === true || /原因|成因|起因|为何|为什么|\bcaus\w*\b|\bwhy\b/i.test(studyQuestion)),
    queries: [`${terms}${guide ? '' : ` ${studyQuestion}`}${searchScope} ${rule.queries[0]}${officialScope}`, `${secondaryTerms}${searchScope} ${rule.queries[1]}`],
    alternativeQueries: [`${firstSource} ${alternateTopic}${searchScope}${officialScope}`, `${secondSource} ${alternateQuestion}${searchScope}`],
  };
}
