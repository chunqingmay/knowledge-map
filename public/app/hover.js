// hover.js — 卡片详情改为点击卡片右下角「详细」按钮打开，不再悬停自动弹出或离开自动关闭。
/** 保留兼容接口：清除旧悬停状态。 */
function cancelCardHover() {
  clearTimeout(hoverTimer);
  hoverTimer = null;
  hoverNodeId = null;
}
/** 保留兼容接口：清除旧关闭定时器。 */
function cancelCardClose() {
  clearTimeout(hoverCloseTimer);
  hoverCloseTimer = null;
}
/** 判断详情面板中的可编辑控件是否持有焦点。 */
function detailsHasEditorFocus() {
  const active = document.activeElement;
  return (
    !!active &&
    $('panel').contains(active) &&
    active.matches('input,textarea,select,[contenteditable="true"]')
  );
}
/** 判断详情是否正在编辑、中文组词或处于输入法提交后的保护期。 */
function detailsEditing() {
  return composingInDetails || detailsHasEditorFocus() || Date.now() < imeGraceUntil;
}
/** 已取消离开卡片自动关闭详情，保留空实现以兼容现有调用。 */
function scheduleCardClose() {}
/** 已取消悬停卡片自动打开详情，保留空实现以兼容现有调用。 */
function handleCardHover() {}
/** 仅保留详情面板的中文输入法组词状态监听，保护编辑期间快捷键。 */
function setupCardHover() {
  $('panel').addEventListener('compositionstart', () => {
    composingInDetails = true;
    imeGraceUntil = 0;
  });
  $('panel').addEventListener('compositionend', () => {
    composingInDetails = false;
    imeGraceUntil = Date.now() + 600;
  });
}
