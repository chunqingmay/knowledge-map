(() => {
  const { button, buildApiSettings, buildTranslator, openStudy } = window.ZhiyeLearningUI;

  /** 绑定翻译、API 设置和元素学习入口。 */
  window.setupLearningEvents = function setupLearningEvents() {
    const openSettings = buildApiSettings();
    const openTranslator = buildTranslator(openSettings);
    const translator = button('翻译机', openTranslator, 'zhiye-learning-entry');
    translator.id = 'openTranslator';
    const settings = button('API 设置', () => void openSettings(), 'zhiye-learning-entry');
    settings.id = 'openLearningSettings';
    document.querySelector('.header-actions .canvas-menu').after(translator, settings);
    const learnFromPanel = button('学习此元素', () => openStudy(selected, openSettings));
    learnFromPanel.id = 'learnFromPanel';
    $('resource').after(learnFromPanel);
    const learnFromSelection = button('学习所选', () => {
      if (picked.size !== 1) {
        toast('请先选中一个元素。');
        return;
      }
      openStudy(picked.values().next().value, openSettings);
    });
    learnFromSelection.id = 'learnFromSelection';
    $('selectionCount').after(learnFromSelection);
  };
})();
