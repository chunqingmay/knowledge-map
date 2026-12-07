// hover.js — see docs/architecture.md for script order and responsibilities.
/** 取消待打开的悬停详情，并清除悬停目标。 */
function cancelCardHover() {
  clearTimeout(hoverTimer);
  hoverTimer = null;
  hoverNodeId = null;
}
/** 取消已排队的详情自动关闭任务。 */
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
/** 延迟关闭已离开的详情；编辑、中文组词、鼠标停留或弹窗期间保持面板。 */
function scheduleCardClose() {
  if (
    $('panel').hidden ||
    hoverCloseTimer ||
    overDetails ||
    composingInDetails ||
    detailsHasEditorFocus()
  )
    return;
  hoverCloseTimer = setTimeout(
    /* 关闭延迟到期后重新检查输入和悬停状态；仍在编辑时重新等待，否则安全关闭详情。 */ () => {
      hoverCloseTimer = null;
      if (detailsEditing()) {
        scheduleCardClose();
        return;
      }
      if (!hoverNodeId && !overDetails && !document.querySelector('dialog[open]')) {
        selected = null;
        $('panel').hidden = true;
        draw();
      }
    },
    Math.max(300, imeGraceUntil - Date.now()),
  );
}
/** 根据指针事件安排卡片详情的延迟打开；拖动、选择、连线或编辑时不触发。 */
function handleCardHover(e) {
  if (
    tool !== 'pan' ||
    drag ||
    selectionGesture ||
    e.buttons ||
    e.pointerType === 'touch' ||
    document.querySelector('dialog[open]') ||
    detailsEditing()
  ) {
    cancelCardHover();
    return;
  }
  const node = e.target.closest?.('.node[data-node-id]'),
    id = node?.getAttribute('data-node-id');
  if (!id || e.target.closest?.('.expand-toggle')) {
    cancelCardHover();
    scheduleCardClose();
    return;
  }
  cancelCardClose();
  if (hoverNodeId === id) return;
  cancelCardHover();
  hoverNodeId = id;
  if (selected === id && !$('panel').hidden) return;
  hoverTimer = setTimeout(
    /* 悬停延迟到期后确认目标仍可见、工具未切换且没有编辑，再打开详情。 */ () => {
      hoverTimer = null;
      if (
        hoverNodeId === id &&
        tool === 'pan' &&
        !drag &&
        !selectionGesture &&
        !detailsEditing() &&
        !document.querySelector('dialog[open]') &&
        visible().some(/* 判断当前项的标识是否匹配指定值。 */ (n) => n.id === id)
      )
        panel(id);
    },
    320,
  );
}
/** 集中注册画布离开、详情进出、焦点及中文组词事件，保护输入过程中的详情状态。 */
function setupCardHover() {
  $('map').addEventListener(
    'pointerleave',
    /* 离开卡片区域时取消待打开任务；移入详情时保留面板，否则安排关闭。 */ (e) => {
      cancelCardHover();
      if (e.relatedTarget && $('panel').contains(e.relatedTarget)) cancelCardClose();
      else scheduleCardClose();
    },
  );
  $('panel').addEventListener(
    'pointerenter',
    /* 进入详情面板时保留面板，并取消其他卡片的悬停打开任务。 */ () => {
      overDetails = true;
      cancelCardClose();
      cancelCardHover();
    },
  );
  $('panel').addEventListener(
    'pointerleave',
    /* 离开详情面板后安排延迟关闭，编辑状态仍由关闭流程保护。 */ () => {
      overDetails = false;
      scheduleCardClose();
    },
  );
  $('panel').addEventListener(
    'focusin',
    /* 详情取得焦点时取消自动关闭与待打开任务，避免打断编辑。 */ () => {
      cancelCardClose();
      cancelCardHover();
    },
  );
  $('panel').addEventListener(
    'focusout',
    /* 等焦点切换完成后再判断是否应关闭详情。 */ () => {
      setTimeout(scheduleCardClose, 0);
    },
  );
  $('panel').addEventListener(
    'compositionstart',
    /* 开始中文组词时标记输入保护，取消可能打断输入的打开和关闭任务。 */ () => {
      composingInDetails = true;
      imeGraceUntil = 0;
      cancelCardClose();
      cancelCardHover();
    },
  );
  $('panel').addEventListener(
    'compositionend',
    /* 中文提交后保留短暂保护期，再恢复详情自动关闭判断。 */ () => {
      composingInDetails = false;
      imeGraceUntil = Date.now() + 600;
      cancelCardClose();
      scheduleCardClose();
    },
  );
}
