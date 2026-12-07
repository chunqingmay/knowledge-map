(() => {
  'use strict';

  const runnableLanguages = new Map([
    ['javascript', 'javascript'], ['js', 'javascript'], ['ecmascript', 'javascript'],
    ['python', 'python'], ['py', 'python'], ['python3', 'python'],
  ]);
  const pythonAssets = '/vendor/pyodide/';
  let pythonRuntimeRequest;
  let guideAnchorSequence = 0;

  async function loadPythonAsset(name, format) {
    const response = await fetch(`${pythonAssets}${name}`);
    if (!response.ok) throw new Error('Python 运行环境文件不可用。');
    return response[format]();
  }

  async function loadPythonRuntime() {
    pythonRuntimeRequest ??= Promise.all([
      loadPythonAsset('pyodide.mjs', 'text'),
      loadPythonAsset('pyodide.asm.mjs', 'text'),
      loadPythonAsset('pyodide.asm.wasm', 'arrayBuffer'),
      loadPythonAsset('python_stdlib.zip', 'arrayBuffer'),
      loadPythonAsset('pyodide-lock.json', 'json'),
    ]).then(([loader, factory, wasm, stdlib, lock]) => {
      // Adapt the pinned modules to a single classic worker. A sandboxed opaque frame cannot
      // fetch assembly modules or a module worker's entry point without widening script policy.
      const loaderExport = loader.match(/\bexport\s*\{\s*([\w$]+)\s+as\s+loadPyodide\b[^}]*\};/);
      const factoryExport = factory.match(/\bexport\s+default\s+([\w$]+)\s*;/);
      if (!loaderExport || !factoryExport) throw new Error('Python 运行环境文件版本不匹配。');
      const workerLoader = loader.replace(loaderExport[0], '');
      const workerFactory = factory.replace(factoryExport[0], '').replaceAll('import.meta.url', 'self.location.href');
      const script = `${workerLoader}\n${workerFactory}`;
      return { script, loaderName: loaderExport[1], factoryName: factoryExport[1], wasm, stdlib, lock };
    }).catch((error) => {
      pythonRuntimeRequest = undefined;
      throw error;
    });
    return pythonRuntimeRequest;
  }

  function makeElement(tag, className, text) {
    const item = document.createElement(tag);
    if (className) item.className = className;
    if (text !== undefined) item.textContent = text;
    return item;
  }

  function sourceLink(title, sourceUrl) {
    let url;
    try { url = new URL(sourceUrl); } catch { return null; }
    if (url.protocol !== 'https:' || url.username || url.password || url.port) return null;
    const link = makeElement('a', 'zhiye-textbook-source-link', title || url.hostname);
    link.href = url.href;
    link.target = '_blank';
    link.rel = 'noopener noreferrer';
    return link;
  }

  function makeEvidence(evidence, label) {
    const disclosure = makeElement('details', 'zhiye-lesson-evidence');
    const summary = makeElement('summary', '', '依据');
    if (label) summary.setAttribute('aria-label', `${label}的依据`);
    disclosure.append(summary);
    const body = makeElement('div', 'zhiye-lesson-evidence-body');
    const entries = Array.isArray(evidence?.entries) ? evidence.entries : [];
    for (const entry of entries) {
      if (typeof entry?.excerpt !== 'string' || !entry.excerpt.trim()) continue;
      const reference = [entry.title, entry.location].filter((value) => typeof value === 'string' && value.trim()).join(' · ');
      const link = sourceLink(reference, entry.url);
      if (!link) continue;
      const figure = makeElement('figure', 'zhiye-textbook-quote');
      const citation = makeElement('figcaption');
      citation.append(link);
      figure.append(makeElement('blockquote', '', entry.excerpt), citation);
      body.append(figure);
    }
    const hasEvidence = body.childElementCount > 0;
    let status;
    if (evidence?.status === 'inference' && hasEvidence) {
      status = makeElement('span', 'zhiye-lesson-evidence-status', '推断');
      body.prepend(makeElement('p', '', '以下材料用于说明推断的出发点。'));
    } else if (evidence?.status !== 'supported' || !hasEvidence) {
      status = makeElement('span', 'zhiye-lesson-evidence-status', '待核实');
      if (hasEvidence) body.prepend(makeElement('p', '', '已有相关材料，结论仍待核实。'));
    }
    if (!hasEvidence) body.append(makeElement('p', '', '暂未找到可回查的依据。'));
    disclosure.append(body);
    return { disclosure, status };
  }

  function makeConclusion(lesson) {
    if (typeof lesson?.conclusion !== 'string' || !lesson.conclusion.trim()) return null;
    const group = makeElement('section', 'zhiye-lesson-conclusion');
    const header = makeElement('div', 'zhiye-lesson-conclusion-header');
    header.append(makeElement('h4', '', '关键结论'));
    const { disclosure, status } = makeEvidence(lesson.evidence);
    if (status) header.append(status);
    group.append(header, makeElement('p', 'zhiye-lesson-conclusion-text', lesson.conclusion), disclosure);
    return group;
  }

  /** Explanations have a fixed reading order; the learning actions are independent options. */
  function makeStudyGuide(guide) {
    if (!Array.isArray(guide?.sections) || !Array.isArray(guide?.actions)) return null;
    const group = makeElement('div', 'zhiye-study-guide');
    const actions = makeElement('section', 'zhiye-study-guide-actions');
    const actionsHeading = makeElement('h4', '', '怎么学');
    actionsHeading.id = `zhiye-study-guide-actions-${++guideAnchorSequence}`;
    actionsHeading.tabIndex = -1;
    actions.setAttribute('aria-labelledby', actionsHeading.id);
    const jump = makeElement('a', 'zhiye-study-guide-jump', '直接看怎么学');
    jump.href = `#${actionsHeading.id}`;
    group.append(jump);

    const labels = [['what', '是什么'], ['why', '为什么'], ['how', '怎么做']];
    for (const [key, label] of labels) {
      const section = guide.sections.find((item) => item?.key === key);
      if (typeof section?.text !== 'string' || !section.text.trim()) continue;
      const area = makeElement('section', 'zhiye-study-guide-section');
      area.dataset.section = key;
      const header = makeElement('div', 'zhiye-study-guide-section-header');
      header.append(makeElement('h4', '', label));
      const { disclosure, status } = makeEvidence(section.evidence, label);
      if (status) header.append(status);
      area.append(header, makeElement('p', 'zhiye-study-guide-text', section.text), disclosure);
      group.append(area);
    }

    const options = makeElement('ul', 'zhiye-study-guide-options');
    for (const proposal of guide.actions) {
      const fields = [['材料', proposal?.material], ['行动', proposal?.action], ['观察点', proposal?.observation]];
      if (typeof proposal?.goal !== 'string' || !proposal.goal.trim() ||
          fields.some(([, value]) => typeof value !== 'string' || !value.trim())) continue;
      const option = makeElement('li', 'zhiye-study-guide-option');
      const content = makeElement('dl', 'zhiye-study-guide-option-content');
      const sourceTitle = [proposal.source?.title, proposal.source?.location]
        .filter((value) => typeof value === 'string' && value.trim()).join(' · ');
      const materialLink = sourceLink(sourceTitle, proposal.source?.url);
      for (const [label, value] of fields) {
        const description = makeElement('dd', '', value);
        if (label === '材料' && materialLink) description.append(makeElement('br'), materialLink);
        content.append(makeElement('dt', '', label), description);
      }
      option.append(makeElement('h5', '', proposal.goal), content);
      options.append(option);
    }
    if (!options.childElementCount) return null;
    actions.append(actionsHeading, options);
    group.append(actions);
    return group;
  }

  function makePractice(practice) {
    if (typeof practice?.prompt !== 'string' || !practice.prompt.trim() ||
        !Array.isArray(practice.choices) || practice.choices.length < 2 ||
        !practice.choices.every((choice) => typeof choice === 'string' && choice.trim()) ||
        !Number.isInteger(practice.correctIndex) || practice.correctIndex < 0 || practice.correctIndex >= practice.choices.length ||
        typeof practice.explanation !== 'string' || !practice.explanation.trim()) return null;
    const group = makeElement('fieldset', 'zhiye-lesson-practice');
    group.dataset.correctIndex = String(practice.correctIndex);
    group.dataset.explanation = practice.explanation;
    const choices = makeElement('div', 'zhiye-lesson-practice-choices');
    for (const choice of practice.choices) {
      const button = makeElement('button', 'zhiye-lesson-practice-choice', choice);
      button.type = 'button';
      button.setAttribute('aria-pressed', 'false');
      choices.append(button);
    }
    const feedback = makeElement('p', 'zhiye-lesson-practice-feedback');
    feedback.setAttribute('role', 'status');
    group.append(makeElement('legend', '', '试一题（可跳过）'), makeElement('p', '', practice.prompt), choices, feedback);
    return group;
  }

  /** 将教材中的文本、示例、引文和来源转换为可读页面。 */
  function makeArticle(book) {
    const article = makeElement('article', 'zhiye-textbook');
    article.append(makeElement('h3', 'zhiye-textbook-title', book.title));
    const unsourced = book.evidence === 'ai';
    const guide = makeStudyGuide(book.studyGuide);
    if (guide) article.append(guide);
    const conclusion = guide ? null : makeConclusion(book.shortLesson);
    if (conclusion) article.append(conclusion);
    if (!guide && !conclusion && (unsourced || book.evidence === 'partial')) {
      article.append(makeElement('p', 'zhiye-textbook-provenance', unsourced
        ? 'AI 生成，未核对来源。'
        : '部分内容有已核对的来源，其余为 AI 生成。'));
    }
    for (const section of guide ? [] : book.sections) {
      const area = makeElement('section', 'zhiye-textbook-section');
      area.append(makeElement('h4', '', section.title));
      for (const block of section.blocks) {
        if (block.kind === 'text') {
          area.append(makeElement('p', '', block.text));
        } else if (block.kind === 'quote' && !unsourced) {
          const figure = makeElement('figure', 'zhiye-textbook-quote');
          const quote = makeElement('blockquote', '', block.text);
          const citation = makeElement('figcaption');
          const reference = [block.sourceTitle, block.location, block.translation].filter(Boolean).join(' · ');
          const link = sourceLink(reference, block.sourceUrl);
          if (link) citation.append(link);
          else citation.textContent = reference;
          figure.append(quote, citation);
          area.append(figure);
        } else if (block.kind === 'code') {
          area.append(makeCodeBlock(block));
        }
      }
      article.append(area);
    }

    const practice = guide ? null : makePractice(book.shortLesson?.practice);
    if (practice) article.append(practice);

    const sources = makeElement('footer', 'zhiye-textbook-sources');
    sources.append(makeElement('h4', '', '信息来源'));
    const list = makeElement('ol');
    for (const source of unsourced ? [] : book.sources ?? []) {
      const link = sourceLink(source.title, source.url);
      if (!link) continue;
      const row = makeElement('li');
      row.append(link);
      if (source.location) row.append(makeElement('span', '', ` · ${source.location}`));
      list.append(row);
    }
    sources.append(list.childElementCount ? list : makeElement('p', '', '暂无已核对的信息来源。'));
    article.append(sources);
    return article;
  }

  function makeCodeBlock(block) {
    const group = makeElement('figure', 'zhiye-textbook-example');
    const caption = makeElement('figcaption', 'zhiye-textbook-example-caption');
    const language = String(block.language || '').trim();
    const runnable = runnableLanguages.get(language.toLowerCase());
    caption.append(makeElement('span', '', [block.caption, language].filter(Boolean).join(' · ') || '代码示例'));
    const snippet = makeElement('pre', 'zhiye-textbook-code');
    snippet.append(makeElement('code', '', block.code));
    group.append(caption, snippet);
    if (runnable) {
      const run = makeElement('button', 'zhiye-textbook-run', '运行代码');
      run.type = 'button';
      run.dataset.language = runnable;
      caption.append(run);
      const output = makeElement('pre', 'zhiye-textbook-output');
      output.setAttribute('role', 'status');
      output.setAttribute('aria-label', '代码运行结果');
      output.hidden = true;
      group.append(output);
    } else {
      group.append(makeElement('div', 'zhiye-textbook-note', '内置运行环境支持 Python 和 JavaScript。'));
    }
    return group;
  }

  /** 此入口只在无同源权限的 iframe 中启动独立 Worker。 */
  function runnerFrame() {
    function preparePython(loadPyodide, createPyodideModule) {
      const post = self.postMessage.bind(self);
      self.addEventListener('message', async ({ data: { source, wasm, stdlib, lock } }) => {
        const indexURL = 'https://python-runtime.invalid/';
        const files = new Map([
          [`${indexURL}pyodide.asm.wasm`, [wasm, 'application/wasm']],
          [`${indexURL}python_stdlib.zip`, [stdlib, 'application/zip']],
        ]);
        const makeResponse = Response;
        self.fetch = async (request) => {
          const file = files.get(typeof request === 'string' ? request : request?.url || request?.href);
          if (!file) throw new Error('教材运行环境无法联网或加载外部依赖。');
          const [bytes, type] = file;
          return new makeResponse(bytes, { headers: { 'Content-Type': type } });
        };

        const lines = [];
        let length = 0;
        let clipped = false;
        const print = (value) => {
          const line = String(value);
          const remaining = 12000 - length;
          if (lines.length < 80 && remaining > 0) {
            lines.push(line.slice(0, remaining));
            length += Math.min(remaining, line.length);
          } else clipped = true;
          clipped ||= line.length > remaining;
        };
        const output = () => lines.join('\n') + (clipped ? '\n输出已截断。' : '');
        try {
          const python = await loadPyodide({
            indexURL, packageBaseUrl: indexURL, lockFileContents: lock, createPyodideModule,
            jsglobals: Object.freeze(Object.create(null)), stdin: () => null, stdout: print, stderr: print,
          });
          files.clear();
          post({ ready: true });
          python.runPython(source);
          post({ output: output() });
        } catch (error) {
          post({ output: output(), error: String(error?.message || error).trim().slice(-1200) });
        }
      }, { once: true });
    }

    function prepareExecution() {
      const reply = self.postMessage.bind(self);
      const deny = ['postMessage', 'Worker', 'SharedWorker', 'importScripts'];
      // Disable direct transfer and nested workers before executing a textbook example.
      for (let object = self; object; object = Object.getPrototypeOf(object)) {
        for (const name of deny) {
          if (Object.hasOwn(object, name)) {
            Object.defineProperty(object, name, { value: undefined, configurable: false, writable: false });
          }
        }
      }
      const maxOutput = 12000;
      const lines = [];
      const cut = Function.call.bind(String.prototype.slice);
      const append = Function.call.bind(Array.prototype.push);
      const join = Function.call.bind(Array.prototype.join);
      let outputLength = 0;

      function describe(value, depth = 0) {
        if (typeof value === 'string') return value.slice(0, 1200);
        if (value === null || typeof value !== 'object') return String(value).slice(0, 1200);
        if (depth >= 3) return Array.isArray(value) ? '[…]' : '{…}';
        const fields = [];
        const array = Array.isArray(value);
        for (const key in value) {
          if (!Object.hasOwn(value, key)) continue;
          if (fields.length === 12) { fields.push('…'); break; }
          const field = Object.getOwnPropertyDescriptor(value, key);
          const item = field && 'value' in field ? describe(field.value, depth + 1) : '…';
          fields.push(array ? item : `${key.slice(0, 120)}: ${item}`);
        }
        const joined = fields.join(', ').slice(0, 1200);
        return array ? `[${joined}]` : `{${joined}}`;
      }

      function print(...values) {
        if (outputLength >= maxOutput || lines.length >= 80) return;
        const line = cut(values.slice(0, 16).map((value) => describe(value)).join(' '), 0, maxOutput - outputLength);
        append(lines, line);
        outputLength += line.length;
      }

      self.console = Object.freeze({ log: print, info: print, warn: print, error: print, table: print });
      return (program) => {
        Promise.resolve().then(program).then((value) => {
          if (value !== undefined) print(value);
          const clipped = outputLength >= maxOutput || lines.length >= 80;
          reply({ output: join(lines, '\n') + (clipped ? '\n输出已截断。' : '') });
        }).catch((error) => {
          reply({ output: join(lines, '\n'), error: cut(describe(error?.message ?? error), 0, 1200) || '代码抛出了异常。' });
        });
      };
    }

    window.addEventListener('message', (event) => {
      if (event.source !== parent || event.data?.type !== 'zhiye-textbook-run') return;
      const { source, token, runtime } = event.data;
      if (typeof source !== 'string' || source.length > 40000 || typeof token !== 'string') return;
      const relay = (result) => parent.postMessage({ ...result, type: 'zhiye-textbook-result', token }, event.origin === 'null' ? '*' : event.origin);
      const script = runtime
        ? `${runtime.script}\n(${preparePython.toString()})(${runtime.loaderName}, ${runtime.factoryName});`
        : `(${prepareExecution.toString()})()(async function () {\n${source}\n});`;
      const objectUrl = URL.createObjectURL(new Blob([script], { type: 'text/javascript' }));
      try {
        const worker = new Worker(objectUrl);
        const stop = () => finish({ error: '运行超时，代码已停止。' });
        let timer = setTimeout(runtime ? () => finish({ error: 'Python 运行环境加载超时。' }) : stop, runtime ? 12000 : 2700);
        function finish(result) {
          clearTimeout(timer);
          worker.terminate();
          URL.revokeObjectURL(objectUrl);
          relay(result);
        }
        worker.onmessage = ({ data }) => {
          if (runtime && data?.ready === true) {
            clearTimeout(timer);
            timer = setTimeout(stop, 2700);
            return;
          }
          finish({
            output: typeof data?.output === 'string' ? data.output.slice(0, 12500) : '',
            error: typeof data?.error === 'string' ? data.error.slice(0, 1200) : '',
          });
        };
        worker.onerror = (error) => {
          error.preventDefault();
          finish({ error: (error.message || '代码无法运行。').slice(0, 1200) });
        };
        if (runtime) worker.postMessage({ source, wasm: runtime.wasm, stdlib: runtime.stdlib, lock: runtime.lock }, [runtime.wasm, runtime.stdlib]);
      } catch (error) {
        URL.revokeObjectURL(objectUrl);
        relay({ error: String(error?.message || error).slice(0, 1200) });
      }
    }, { once: true });
  }

  /** 等待独立运行环境的结果，到时销毁 iframe 及其 Worker。 */
  function executeCode(source, nonce, runtime) {
    if (source.length > 40000) return Promise.resolve({ error: '代码超过单次运行长度。' });
    if (!/^[\w+/=-]+$/.test(nonce || '')) return Promise.resolve({ error: '运行环境没有可用的安全配置。' });
    const frame = document.createElement('iframe');
    frame.hidden = true;
    frame.setAttribute('aria-hidden', 'true');
    frame.setAttribute('sandbox', 'allow-scripts');
    const wasmPolicy = runtime ? " 'wasm-unsafe-eval'" : '';
    frame.srcdoc = `<!doctype html><meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="default-src 'none'; script-src 'nonce-${nonce}'${wasmPolicy}; worker-src blob:; connect-src 'none'; form-action 'none'; base-uri 'none'"><script nonce="${nonce}">(${runnerFrame.toString()})();</script>`;
    const token = Array.from(crypto.getRandomValues(new Uint32Array(4))).join('-');

    return new Promise((resolve) => {
      const timer = setTimeout(() => finish({ error: '运行超时，代码已停止。' }), runtime ? 15000 : 3000);

      function finish(result) {
        clearTimeout(timer);
        window.removeEventListener('message', receive);
        frame.remove();
        resolve(result);
      }

      function receive(event) {
        if (event.source !== frame.contentWindow || event.origin !== 'null' ||
            event.data?.type !== 'zhiye-textbook-result' || event.data.token !== token) return;
        finish(event.data);
      }

      window.addEventListener('message', receive);
      frame.addEventListener('load', () => frame.contentWindow.postMessage({ type: 'zhiye-textbook-run', source, token, runtime }, '*'), { once: true });
      document.body.append(frame);
    });
  }

  function wireArticle(article, nonce, getPythonRuntime) {
    const guideJump = article.querySelector('.zhiye-study-guide-jump');
    const guideActions = article.querySelector('.zhiye-study-guide-actions > h4');
    if (guideJump && guideActions) {
      guideJump.addEventListener('click', (event) => {
        event.preventDefault();
        guideActions.focus({ preventScroll: true });
        guideActions.scrollIntoView({ block: 'start' });
      });
    }
    for (const practice of article.querySelectorAll('.zhiye-lesson-practice')) {
      const choices = [...practice.querySelectorAll('.zhiye-lesson-practice-choice')];
      const correctIndex = Number(practice.dataset.correctIndex);
      const feedback = practice.querySelector('.zhiye-lesson-practice-feedback');
      choices.forEach((choice, index) => {
        choice.addEventListener('click', () => {
          for (const option of choices) option.setAttribute('aria-pressed', String(option === choice));
          const correct = index === correctIndex;
          feedback.textContent = `${correct ? '答对了。' : `正确选项是「${choices[correctIndex].textContent}」。`} ${practice.dataset.explanation}`;
        });
      });
    }
    for (const run of article.querySelectorAll('.zhiye-textbook-run')) {
      run.addEventListener('click', async () => {
        const example = run.closest('.zhiye-textbook-example');
        const output = example.querySelector('.zhiye-textbook-output');
        output.hidden = false;
        output.textContent = '正在运行…';
        run.disabled = true;
        try {
          const runtime = run.dataset.language === 'python' ? await getPythonRuntime() : undefined;
          const result = await executeCode(example.querySelector('code').textContent, nonce, runtime);
          output.textContent = [result.output, result.error].filter(Boolean).join('\n') || '运行结束，没有输出。';
        } catch (error) {
          output.textContent = error?.message || '代码运行失败。';
        } finally {
          run.disabled = false;
        }
      });
    }
    if (typeof window.ZhiyeDesktop?.openTextbookSource === 'function') {
      for (const link of article.querySelectorAll('.zhiye-textbook-source-link')) {
        link.addEventListener('click', async (event) => {
          event.preventDefault();
          try {
            if (await window.ZhiyeDesktop.openTextbookSource(link.href)) return;
          } catch { /* The link remains available for copying. */ }
          link.title = '链接未能打开，可复制地址到浏览器。';
        });
      }
    }
  }

  window.renderTextbook = function renderTextbook(target, book) {
    const article = makeArticle(book);
    target.replaceChildren(article);
    wireArticle(article, document.querySelector('script[nonce]')?.nonce, loadPythonRuntime);
  };

  function encodeBinary(buffer) {
    const bytes = new Uint8Array(buffer);
    if (typeof bytes.toBase64 === 'function') return bytes.toBase64();
    let encoded = '';
    for (let offset = 0; offset < bytes.length; offset += 24000) {
      encoded += btoa(String.fromCharCode(...bytes.subarray(offset, offset + 24000)));
    }
    return encoded;
  }

  function loadEmbeddedPython() {
    const data = JSON.parse(document.getElementById('zhiye-offline-python').textContent);
    const decode = (value) => typeof Uint8Array.fromBase64 === 'function'
      ? Uint8Array.fromBase64(value).buffer : Uint8Array.from(atob(value), (char) => char.charCodeAt(0)).buffer;
    return { ...data, wasm: decode(data.wasm), stdlib: decode(data.stdlib) };
  }

  window.downloadTextbook = async function downloadTextbook(book) {
    const article = makeArticle(book);
    const nonce = btoa(String.fromCharCode(...crypto.getRandomValues(new Uint8Array(16))));
    const needsPython = article.querySelector('.zhiye-textbook-run[data-language="python"]');
    let pythonMarkup = '';
    if (needsPython) {
      const [runtime, notice, pyodideLicense, pythonLicense] = await Promise.all([
        loadPythonRuntime(), loadPythonAsset('NOTICE.txt', 'text'), loadPythonAsset('LICENSE-PYODIDE.txt', 'text'),
        loadPythonAsset('LICENSE-CPYTHON.txt', 'text'),
      ]);
      const serialized = JSON.stringify({ ...runtime, wasm: encodeBinary(runtime.wasm), stdlib: encodeBinary(runtime.stdlib) }).replace(/</g, '\\u003c');
      const attribution = makeElement('pre', '', [notice, pyodideLicense, pythonLicense].join('\n\n')).innerHTML;
      pythonMarkup = `<template id="zhiye-python-licenses"><pre>${attribution}</pre></template><script type="application/json" nonce="${nonce}" id="zhiye-offline-python">${serialized}</script>`;
    }
    const script = [runnerFrame, executeCode, wireArticle, loadEmbeddedPython].map((entry) => entry.toString()).join('\n') +
      '\nwireArticle(document.querySelector(".zhiye-textbook"), document.currentScript.nonce, loadEmbeddedPython);';
    const title = makeElement('span', '', book.title).innerHTML;
    const style = [...document.styleSheets].find((sheet) => new URL(sheet.href || document.URL).pathname.endsWith('/textbook.css'));
    const rules = style ? [...style.cssRules].map((rule) => rule.cssText).join('\n') : '';
    const theme = `
      :root { color-scheme: light dark; }
      body { margin: 0; padding: clamp(18px,5vw,54px); background: Canvas; color: CanvasText; font: 16px/1.65 system-ui,sans-serif; }
      .zhiye-textbook { max-width: 46rem; margin: auto; }
      button { font: inherit; }
    `;
    const wasmPolicy = needsPython ? " 'wasm-unsafe-eval'" : '';
    const documentText = `<!doctype html><html lang="zh-CN"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta http-equiv="Content-Security-Policy" content="default-src 'none'; script-src 'nonce-${nonce}'${wasmPolicy}; style-src 'unsafe-inline'; frame-src 'self'; worker-src blob:; connect-src 'none'; base-uri 'none'; form-action 'none'"><title>${title}</title><style>${theme}\n${rules}</style></head><body>${article.outerHTML}${pythonMarkup}<script nonce="${nonce}">${script.replace(/<\/script/gi, '<\\/script')}</script></body></html>`;
    const url = URL.createObjectURL(new Blob([documentText], { type: 'text/html;charset=utf-8' }));
    const link = makeElement('a');
    link.download = '知野教材.html';
    link.href = url;
    link.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  };
})();
