(() => {
  const {
    element,
    button,
    labelField,
    request,
    createDialog,
  } = window.ZhiyeLearningUI;

  /** 打开 DeepSeek 设置。现有密钥始终只以配置状态显示。 */
  function buildApiSettings() {
    const { dialog, status, close } = createDialog('zhiye-api-settings', 'API 设置');
    const form = element('form', null, 'zhiye-learning-card');
    const service = element('p', null, 'zhiye-learning-service');
    const keyState = element('p', null, 'zhiye-learning-meta');
    const baseUrl = element('input');
    baseUrl.type = 'url';
    baseUrl.autocomplete = 'off';
    baseUrl.spellcheck = false;
    baseUrl.placeholder = 'https://api.deepseek.com';
    const model = element('input');
    model.autocomplete = 'off';
    model.spellcheck = false;
    model.required = true;
    const key = element('input');
    key.type = 'password';
    key.autocomplete = 'new-password';
    key.spellcheck = false;
    const save = button('保存设置', null, 'primary');
    save.type = 'submit';
    const clear = button('清除密钥', () => { confirmation.hidden = false; });
    const revoke = button('确认清除', () => void saveSettings({ clearKey: true }, 'API 密钥已清除。'));
    const cancel = button('取消', () => { confirmation.hidden = true; });
    const clearActions = element('div', null, 'zhiye-learning-actions');
    clearActions.append(cancel, revoke);
    const confirmation = element('div', null, 'zhiye-learning-card');
    confirmation.append(element('p', '清除当前保存的 API 密钥？'), clearActions);
    confirmation.hidden = true;
    const actions = element('div', null, 'zhiye-learning-actions');
    actions.append(save, clear);
    form.append(service, labelField('接口地址', baseUrl), labelField('模型', model), labelField('API Key', key), keyState, actions, confirmation);
    dialog.append(form);

    let configuration = null;
    let busy = false;
    let recipient;
    let openSequence = 0;

    function updateControls() {
      const ready = Boolean(configuration);
      baseUrl.disabled = model.disabled = key.disabled = save.disabled = !ready || busy;
      close.disabled = revoke.disabled = cancel.disabled = busy;
      clear.disabled = busy;
      clear.hidden = !['desktop', 'session'].includes(configuration?.keyPersistence);
    }

    function showConfiguration(config) {
      configuration = config;
      service.textContent = [config.provider || 'DeepSeek', config.baseUrl || 'https://api.deepseek.com'].join(' · ');
      baseUrl.value = config.baseUrl || 'https://api.deepseek.com';
      model.value = config.model || 'deepseek-flash';
      key.placeholder = config.aiConfigured ? '留空会保留现有密钥' : '粘贴 DeepSeek API Key';
      const persistence = {
        desktop: '密钥已保存在本机。',
        session: '密钥仅保存在本次运行中。',
        environment: '正在使用环境变量提供的密钥。',
      };
      keyState.textContent = persistence[config.keyPersistence] || (config.aiConfigured ? '密钥已配置。' : '请输入 DeepSeek API Key。');
    }

    async function saveSettings(payload, message) {
      if (busy || !configuration) return;
      busy = true;
      key.value = '';
      status.textContent = '正在保存设置…';
      updateControls();
      try {
        const config = await request('settings/save', payload);
        showConfiguration(config);
        confirmation.hidden = true;
        status.textContent = message;
        recipient?.(config);
      } catch (error) {
        status.textContent = error.message;
      } finally {
        busy = false;
        updateControls();
      }
    }

    form.addEventListener('submit', (event) => {
      event.preventDefault();
      const apiKey = key.value.trim();
      const payload = { baseUrl: baseUrl.value.trim(), model: model.value.trim() };
      if (apiKey) payload.apiKey = apiKey;
      if (!configuration?.aiConfigured && !apiKey) {
        status.textContent = '请输入 DeepSeek API Key。';
        key.focus();
        return;
      }
      void saveSettings(payload, 'API 设置已保存。');
    });
    dialog.addEventListener('cancel', (event) => {
      if (busy) event.preventDefault();
    });
    dialog.addEventListener('close', () => {
      if (dialog.open) return;
      key.value = '';
      recipient = undefined;
    });

    return async (onSaved) => {
      if (dialog.open) return;
      const opening = ++openSequence;
      recipient = onSaved;
      configuration = null;
      key.value = '';
      confirmation.hidden = true;
      status.textContent = '正在读取设置…';
      updateControls();
      dialog.showModal();
      try {
        const config = await request('config');
        if (dialog.open && opening === openSequence) {
          showConfiguration(config);
          status.textContent = '';
        }
      } catch (error) {
        if (dialog.open && opening === openSequence) status.textContent = error.message;
      } finally {
        if (dialog.open && opening === openSequence) updateControls();
      }
    };
  }

  window.ZhiyeLearningUI.buildApiSettings = buildApiSettings;
})();
