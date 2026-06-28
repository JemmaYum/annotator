(function () {
  function getState() {
    return window.AppState;
  }

  function findBlockForAnnotation(annotationId) {
    const state = getState();
    const rootId = state.rootByAnnotationId.get(annotationId) || annotationId;
    return state.blocks.find((block) =>
      block.annotations.some((annotation) => annotation.id === rootId)
    );
  }

  function renderReplyEditor(annotation, block) {
    return `
      <div class="reply-editor">
        <textarea data-reply-content="${annotation.id}" placeholder="写下回复..."></textarea>
        <div class="reply-actions">
          <span class="meta">Ctrl+Enter 提交 · Enter 换行</span>
          <button data-submit-reply="${annotation.id}" data-block-id="${block?.id || ""}" type="button">提交</button>
        </div>
      </div>
    `;
  }

  function renderCard(annotation, block, depth = 0, color = null) {
    const state = getState();
    const { escapeHtml, formatTime } = window.AppUtils;
    const cardColor = color || state.colorByAnnotationId.get(annotation.id) || "yellow";

    if (depth > 0) {
      const visualDepth = Math.min(depth, 3);
      return `
        <div class="reply-card ${cardColor}" style="margin-left:${visualDepth * 16}px" data-reply-card="${annotation.id}">
          <div class="content">${escapeHtml(annotation.content)}</div>
          <footer class="meta">
            <span class="time">${escapeHtml(formatTime(annotation.created_at))}</span>
            <div class="actions">
              <button data-reply="${annotation.id}" type="button">回复</button>
              <button data-edit="${annotation.id}" type="button">编辑</button>
              <button data-delete="${annotation.id}" type="button">删除</button>
            </div>
          </footer>
          ${state.replyTargetId === annotation.id ? renderReplyEditor(annotation, findBlockForAnnotation(annotation.id)) : ""}
          ${annotation.replies.length ? `<div class="reply-list nested">${annotation.replies.map((reply) => renderCard(reply, block, depth + 1, cardColor)).join("")}</div>` : ""}
        </div>
      `;
    }

    const colorIndex = cardColor === "yellow" ? 1 : 2;
    return `
      <article class="annotation-card ${cardColor}" data-color-index="${colorIndex}" data-annotation-card="${annotation.id}" data-block-id="${block.id}">
        <div class="quote">${escapeHtml(annotation.quote || "")}</div>
        <div class="content">${escapeHtml(annotation.content)}</div>
        <footer class="meta">
          <span class="time">${escapeHtml(formatTime(annotation.created_at))}</span>
          <div class="actions">
            <button data-reply="${annotation.id}" type="button">回复</button>
            <button data-edit="${annotation.id}" type="button">编辑</button>
            <button data-delete="${annotation.id}" type="button">删除</button>
          </div>
        </footer>
        ${state.replyTargetId === annotation.id ? renderReplyEditor(annotation, block) : ""}
        ${annotation.replies.length ? `<div class="reply-list">${annotation.replies.map((reply) => renderCard(reply, block, 1, cardColor)).join("")}</div>` : ""}
      </article>
    `;
  }

  function renderAnnotationCards() {
    const roots = window.Renderer.getRootAnnotations();
    if (!roots.length) return '<div class="empty">选中左侧文字即可添加批注</div>';
    return roots.map(({ block, annotation }) => renderCard(annotation, block)).join("");
  }

  async function addAnnotation(data) {
    await window.AppUtils.api("/api/annotations", {
      method: "POST",
      body: JSON.stringify(data),
    });
    await window.Views.refreshAnnotationView();
  }

  async function editAnnotation(id, content) {
    await window.AppUtils.api(`/api/annotations/${id}`, {
      method: "PATCH",
      body: JSON.stringify({ content }),
    });
    await window.Views.refreshAnnotationView();
  }

  async function deleteAnnotation(id) {
    await window.AppUtils.api(`/api/annotations/${id}`, { method: "DELETE" });
    await window.Views.refreshAnnotationView();
  }

  async function submitReply(annotationId, blockId) {
    const textarea = document.querySelector(`[data-reply-content="${annotationId}"]`);
    const content = textarea?.value.trim();
    const state = getState();
    if (!content || !blockId || !state.currentSource) return;

    await addAnnotation({
      source_id: state.currentSource.id,
      block_id: blockId,
      parent_id: annotationId,
      start_offset: null,
      end_offset: null,
      quote: null,
      content,
    });
    state.replyTargetId = null;
    scrollToAnnotation(state.rootByAnnotationId.get(annotationId) || annotationId);
  }

  function openReplyBox(parentId) {
    getState().replyTargetId = parentId;
    window.Views.renderAnnotationView();
    document.querySelector(`[data-reply-content="${parentId}"]`)?.focus();
  }

  function getBlockContentElementFromNode(node) {
    const element = node.nodeType === Node.TEXT_NODE ? node.parentElement : node;
    return element?.closest?.(".block-content") || null;
  }

  function readSelection() {
    const state = getState();
    const selection = window.getSelection();
    if (!selection || selection.rangeCount === 0 || selection.isCollapsed) return null;

    const range = selection.getRangeAt(0);
    const startBlock = getBlockContentElementFromNode(range.startContainer);
    const endBlock = getBlockContentElementFromNode(range.endContainer);
    if (!startBlock || startBlock !== endBlock) return null;

    const blockId = Number(startBlock.dataset.blockId);
    const block = state.blocks.find((item) => item.id === blockId);
    if (!block || !state.currentSource) return null;

    const before = range.cloneRange();
    before.selectNodeContents(startBlock);
    before.setEnd(range.startContainer, range.startOffset);

    const selectedText = selection.toString();
    const startOffset = before.toString().length;
    const endOffset = startOffset + selectedText.length;
    if (endOffset <= startOffset) return null;

    return {
      source_id: state.currentSource.id,
      block_id: blockId,
      parent_id: null,
      start_offset: startOffset,
      end_offset: endOffset,
      quote: block.content.slice(startOffset, endOffset),
      rect: range.getBoundingClientRect(),
    };
  }

  function showPopover(selectionData) {
    const state = getState();
    const { popover, popoverStrip, selectionContent } = state.elements;
    state.pendingSelection = selectionData;
    selectionContent.value = "";
    const color = window.Renderer.getRootAnnotations().length % 2 === 0 ? "yellow" : "green";
    popoverStrip.style.background = color === "yellow" ? "#C4A84A" : "#6AAA82";
    popover.classList.remove("hidden");
    popover.setAttribute("aria-hidden", "false");

    const left = Math.min(
      window.scrollX + selectionData.rect.left,
      window.scrollX + window.innerWidth - popover.offsetWidth - 14
    );
    popover.style.left = `${Math.max(14, left)}px`;
    popover.style.top = `${window.scrollY + selectionData.rect.bottom + 8}px`;
    selectionContent.focus();
  }

  function hidePopover() {
    const state = getState();
    state.pendingSelection = null;
    state.elements.popover.classList.add("hidden");
    state.elements.popover.setAttribute("aria-hidden", "true");
  }

  async function submitSelectedAnnotation() {
    const state = getState();
    const content = state.elements.selectionContent.value.trim();
    if (!state.pendingSelection || !content) return;

    const { rect, ...payload } = state.pendingSelection;
    await addAnnotation({ ...payload, content });
    window.getSelection()?.removeAllRanges();
    hidePopover();
  }

  function scrollToAnnotation(annotationId) {
    const state = getState();
    const rootId = state.rootByAnnotationId.get(annotationId) || annotationId;
    const card = document.querySelector(`[data-annotation-card="${rootId}"]`);
    card?.scrollIntoView({ behavior: "smooth", block: "center" });
    document.querySelectorAll(".annotation-card.ring").forEach((item) => item.classList.remove("ring"));
    card?.classList.add("ring");
    window.setTimeout(() => card?.classList.remove("ring"), 1100);
  }

  function scrollToHighlight(annotationId) {
    const state = getState();
    const rootId = state.rootByAnnotationId.get(annotationId) || annotationId;
    const mark = document.querySelector(`mark[data-annotation-id="${rootId}"]`);
    mark?.scrollIntoView({ behavior: "smooth", block: "center" });
    window.AppUtils.pulse(mark, "mark-pulse");
  }

  function initAnnotations() {
    const state = getState();
    state.elements.submitSelection.addEventListener("click", submitSelectedAnnotation);
    state.elements.selectionContent.addEventListener("keydown", async (event) => {
      if (event.key === "Enter" && event.ctrlKey) {
        event.preventDefault();
        await submitSelectedAnnotation();
      }
    });

    state.elements.app.addEventListener("click", async (event) => {
      const target = event.target.closest("mark, .annotation-card, .reply-card, button");
      if (!target) return;

      const markAnnotationId = target.dataset.annotationId;
      if (markAnnotationId) {
        scrollToAnnotation(Number(markAnnotationId));
        return;
      }

      const replyId = target.dataset.reply;
      if (replyId) {
        openReplyBox(Number(replyId));
        return;
      }

      const submitReplyId = target.dataset.submitReply;
      if (submitReplyId) {
        await submitReply(Number(submitReplyId), Number(target.dataset.blockId));
        return;
      }

      const editId = target.dataset.edit;
      if (editId) {
        const annotation = state.annotationMap.get(Number(editId));
        const content = window.prompt("编辑批注内容", annotation?.content || "");
        if (content !== null && content.trim()) await editAnnotation(Number(editId), content.trim());
        return;
      }

      const deleteId = target.dataset.delete;
      if (deleteId) {
        if (window.confirm("确认删除这条批注及其所有回复？")) await deleteAnnotation(Number(deleteId));
        return;
      }

      const cardId = target.dataset.annotationCard || target.dataset.replyCard;
      if (cardId) scrollToHighlight(Number(cardId));
    });

    state.elements.app.addEventListener("keydown", async (event) => {
      if (event.key !== "Enter" || !event.ctrlKey) return;

      const replyTextarea = event.target.closest("[data-reply-content]");
      if (replyTextarea) {
        event.preventDefault();
        const annotationId = Number(replyTextarea.dataset.replyContent);
        const button = document.querySelector(`[data-submit-reply="${annotationId}"]`);
        await submitReply(annotationId, Number(button?.dataset.blockId));
      }
    });

    document.addEventListener("mouseup", () => {
      if (state.view !== "reader") return;
      setTimeout(() => {
        const selectionData = readSelection();
        if (selectionData) showPopover(selectionData);
      }, 0);
    });

    document.addEventListener("mousedown", (event) => {
      if (state.elements.popover.classList.contains("hidden")) return;
      if (!state.elements.popover.contains(event.target) && !event.target.closest(".block-content")) {
        hidePopover();
      }
    });

    document.addEventListener("keydown", (event) => {
      if (event.key !== "Escape") return;
      hidePopover();
      document.getElementById("exportOverlay")?.remove();
      if (state.view === "reader") {
        window.Connectors.showConnectors();
        window.Views.scheduleLayout();
      }
    });
  }

  window.Annotations = {
    initAnnotations,
    renderAnnotationCards,
    renderCard,
    addAnnotation,
    editAnnotation,
    deleteAnnotation,
    openReplyBox,
    hidePopover,
    scrollToAnnotation,
  };
})();
