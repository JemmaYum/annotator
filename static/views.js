(function () {
  const SOURCES_PAGE_SIZE = 50;

  function getState() {
    return window.AppState;
  }

  function updateNav() {
    const state = getState();
    state.elements.currentTitle.textContent = state.currentSource?.title || "文件管理";
    state.elements.exportBtn.disabled = !state.currentSource;
    const isFileManager = state.view === "files";
    state.elements.toggleCompletedBtn.classList.toggle("hidden", !isFileManager);
    state.elements.toggleCompletedBtn.textContent = state.showCompletedSources ? "隐藏已完成" : "显示已完成";
    const isConversation = state.currentSource?.source_type === "jsonl";
    [
      state.elements.archiveFullConversationBtn,
      state.elements.archiveConversationBtn,
      state.elements.deleteConversationBtn,
    ]
      .forEach((button) => {
        button.classList.toggle("hidden", !isConversation);
        button.disabled = !isConversation;
      });
    state.elements.archiveFullConversationBtn.textContent = "归档整篇对话";
    state.elements.archiveConversationBtn.textContent = "归档本对话标注";
    const canMarkComplete = Boolean(state.currentSource);
    state.elements.completeConversationBtn.classList.toggle("hidden", !canMarkComplete);
    state.elements.completeConversationBtn.disabled = !canMarkComplete || Boolean(state.currentSource?.completed_at);
    state.elements.completeConversationBtn.textContent = state.currentSource?.completed_at ? "已完成" : "标记完成";
    const canNavigate = Boolean(state.currentSource && state.currentNavigation);
    state.elements.previousConversationBtn.classList.toggle("hidden", !canNavigate);
    state.elements.conversationPosition.classList.toggle("hidden", !canNavigate);
    state.elements.nextConversationBtn.classList.toggle("hidden", !canNavigate);
    state.elements.previousConversationBtn.disabled = !canNavigate || !state.currentNavigation?.previous;
    state.elements.nextConversationBtn.disabled = !canNavigate || !state.currentNavigation?.next;
    state.elements.conversationPosition.textContent = canNavigate
      ? `${state.currentNavigation.position} / ${state.currentNavigation.total}`
      : "- / -";
  }

  async function loadSources() {
    const state = getState();
    const sources = await window.AppUtils.api(
      `/api/sources?offset=0&limit=${SOURCES_PAGE_SIZE}&include_completed=${state.showCompletedSources}`
    );
    state.sources = sources;
    state.sourcesOffset = sources.length;
    state.hasMoreSources = sources.length === SOURCES_PAGE_SIZE;
    state.sourcesLoading = false;
  }

  function renderSourceCards(sources) {
    const { escapeHtml, formatTime } = window.AppUtils;
    return sources.map((source) => {
      const isCompleted = Boolean(source.completed_at);
      const isAnnotated = source.has_annotations || source.annotation_count > 0;
      const stateClass = isCompleted
        ? "completed"
        : isAnnotated
          ? "annotated"
          : source.last_viewed_at
            ? "viewed"
            : "unread";
      const annotationBadge = isAnnotated
        ? `<span class="annotation-count">${source.annotation_count} 条标注</span>`
        : "";
      return `
      <div class="file-card source-card ${stateClass}" data-source-card="${source.id}">
        <div>
          <div class="file-title">${escapeHtml(source.title)}</div>
          <div class="meta">${escapeHtml(source.source_type || "md")} · ${escapeHtml(formatTime(source.created_at))} ${annotationBadge}</div>
        </div>
        <div class="file-actions">
          <button class="btn outline small" data-open-source="${source.id}" type="button">打开</button>
          <button class="btn danger small" data-delete-source="${source.id}" type="button">删除</button>
        </div>
      </div>
    `;
    }).join("");
  }

  function renderLoadMoreControl() {
    const state = getState();
    if (!state.hasMoreSources) return "";

    return `
      <div class="load-more" id="loadMoreSources">
        <button class="btn outline" data-load-more-sources type="button" ${state.sourcesLoading ? "disabled" : ""}>
          ${state.sourcesLoading ? "加载中..." : "加载更多"}
        </button>
      </div>
    `;
  }

  function updateLoadMoreControl() {
    const list = document.getElementById("sourceList");
    const existing = document.getElementById("loadMoreSources");
    const control = renderLoadMoreControl();

    if (existing) {
      if (control) {
        existing.outerHTML = control;
      } else {
        existing.remove();
      }
    } else if (control && list) {
      list.insertAdjacentHTML("beforeend", control);
    }
  }

  async function loadMoreSources() {
    const state = getState();
    if (state.sourcesLoading || !state.hasMoreSources) return;

    state.sourcesLoading = true;
    updateLoadMoreControl();
    try {
      const sources = await window.AppUtils.api(
        `/api/sources?offset=${state.sourcesOffset}&limit=${SOURCES_PAGE_SIZE}&include_completed=${state.showCompletedSources}`
      );
      const list = document.getElementById("sourceList");
      const control = document.getElementById("loadMoreSources");

      if (list && sources.length) {
        document.getElementById("emptySourceList")?.remove();
        const cards = renderSourceCards(sources);
        if (control) {
          control.insertAdjacentHTML("beforebegin", cards);
        } else {
          list.insertAdjacentHTML("beforeend", cards);
        }
      }

      state.sources.push(...sources);
      state.sourcesOffset += sources.length;
      state.hasMoreSources = sources.length === SOURCES_PAGE_SIZE;
    } finally {
      state.sourcesLoading = false;
      updateLoadMoreControl();
    }
  }

  async function loadBlocks(sourceId) {
    const state = getState();
    state.blocks = await window.AppUtils.api(`/api/sources/${sourceId}/blocks`);
    state.progress = await window.AppUtils.api(`/api/sources/${sourceId}/progress`);
    window.Renderer.highlightAnnotations(state.blocks.flatMap((block) => block.annotations));
  }

  function scheduleLayout() {
    window.setTimeout(() => {
      window.Positions.repositionAll();
      requestAnimationFrame(() => {
        window.Connectors.redrawAll();
      });
    }, 50);
  }

  function renderAnnotationView() {
    const state = getState();
    state.view = "reader";
    window.Annotations.hidePopover();
    updateNav();

    state.elements.app.innerHTML = `
      <section class="reader-view">
        <div class="document-pane" id="documentPane">
          ${window.Renderer.renderBlocks(state.blocks)}
        </div>
        <aside class="annotations-pane" id="annotationsPane">
          <div class="annotation-stage" id="annotationStage">
            ${window.Annotations.renderAnnotationCards()}
          </div>
        </aside>
      </section>
    `;

    state.leftPanel = document.getElementById("documentPane");
    state.rightPanel = document.getElementById("annotationsPane");
    window.Connectors.showConnectors();
    window.Scroll.initReaderScroll();
    scheduleLayout();
    restoreProgress();
  }

  function restoreProgress() {
    const state = getState();
    const index = state.progress?.last_viewed_block_index;
    if (!Number.isInteger(index) || index <= 0) return;

    window.setTimeout(() => {
      const block = document.querySelector(`[data-block-index="${index}"]`);
      if (!block || !state.leftPanel) return;
      state.leftPanel.scrollTop = Math.max(0, block.offsetTop - 24);
      window.Scroll.updateScrollbar();
      scheduleLayout();
    }, 80);
  }

  async function showAnnotationView(sourceId) {
    const state = getState();
    const source = state.sources.find((item) => item.id === sourceId);
    state.currentSource = source || { id: sourceId, title: `Source ${sourceId}` };
    state.currentSourceId = sourceId;
    state.currentNavigation = null;
    state.replyTargetId = null;
    await Promise.all([
      loadBlocks(sourceId),
      window.AppUtils.api(`/api/sources/${sourceId}/view`, { method: "POST" }),
      window.AppUtils.api(
        `/api/sources/${sourceId}/navigation?include_completed=${state.showCompletedSources}`
      ).then((navigation) => {
        state.currentNavigation = navigation;
        if (!source && navigation.current) state.currentSource = navigation.current;
      }),
    ]);
    renderAnnotationView();
  }

  async function markSourceCompleted() {
    const state = getState();
    if (!state.currentSourceId || state.currentSource?.completed_at) return;

    try {
      const result = await window.AppUtils.api(`/api/sources/${state.currentSourceId}/complete`, {
        method: "POST",
      });
      if (state.currentSource) state.currentSource.completed_at = result.completed_at;
      updateNav();
      window.Annotations.showToast("已标记完成");
    } catch (error) {
      window.Annotations.showToast(error.message || "标记完成失败", true);
    }
  }

  async function navigateAdjacent(direction) {
    const state = getState();
    const target = direction < 0
      ? state.currentNavigation?.previous
      : state.currentNavigation?.next;
    if (target) await showAnnotationView(target.id);
  }

  async function refreshAnnotationView() {
    const state = getState();
    if (!state.currentSourceId) return;
    await loadBlocks(state.currentSourceId);
    renderAnnotationView();
  }

  async function showFileManager({ reload = true } = {}) {
    const state = getState();
    state.view = "files";
    state.currentSource = null;
    state.currentSourceId = null;
    state.currentNavigation = null;
    state.leftPanel = null;
    state.rightPanel = null;
    window.Annotations.hidePopover();
    window.Connectors.hideConnectors();
    window.Scroll.showScrollbar(false);
    if (reload) await loadSources();
    updateNav();

    state.elements.app.innerHTML = `
      <section class="file-view">
        <div class="file-panel source-panel">
          <h2>已导入原文</h2>
          <div class="file-list source-list" id="sourceList">
            ${
              state.sources.length
                ? `${renderSourceCards(state.sources)}${renderLoadMoreControl()}`
                : '<div class="empty">暂无已导入原文</div>'
            }
          </div>
        </div>
      </section>
    `;
  }

  async function uploadFile(file) {
    const response = await fetch(`/api/sources/upload?filename=${encodeURIComponent(file.name)}`, {
      method: "POST",
      headers: { "Content-Type": file.type || "application/octet-stream" },
      body: file,
    });
    if (!response.ok) {
      throw new Error((await response.text()) || `导入失败：${response.status}`);
    }

    const result = await response.json();
    await showFileManager();
    window.Annotations.showToast(`已导入：${file.name}，共 ${result.source_count} 条对话`);
  }

  async function deleteSource(sourceId) {
    const state = getState();
    const button = document.querySelector(`[data-delete-source="${sourceId}"]`);
    if (button) button.disabled = true;

    try {
      await window.AppUtils.api(`/api/sources/${sourceId}`, { method: "DELETE" });
      state.sources = state.sources.filter((source) => source.id !== sourceId);
      state.sourcesOffset = Math.max(0, state.sourcesOffset - 1);
      document.querySelector(`[data-source-card="${sourceId}"]`)?.remove();

      if (!state.sources.length && !state.hasMoreSources) {
        document.getElementById("sourceList")?.insertAdjacentHTML(
          "afterbegin",
          '<div class="empty" id="emptySourceList">暂无已导入原文</div>'
        );
      }
      return true;
    } catch (error) {
      window.alert(error.message || "删除失败");
      if (button) button.disabled = false;
      return false;
    }
  }

  function showDeleteSourceModal(sourceId, { returnToList = false } = {}) {
    const state = getState();
    const source = state.sources.find((item) => item.id === sourceId)
      || (state.currentSource?.id === sourceId ? state.currentSource : null);
    if (!source) return;

    const confirmationText = returnToList
      ? `确认删除「${window.AppUtils.escapeHtml(source.title)}」？`
      : `确认删除「${window.AppUtils.escapeHtml(source.title)}」？此操作将移除所有相关块和标注，不影响原始文件。`;

    document.getElementById("deleteSourceOverlay")?.remove();
    document.body.insertAdjacentHTML("beforeend", `
      <section class="modal-backdrop" id="deleteSourceOverlay" aria-modal="true" role="dialog">
        <div class="archive-modal confirmation-modal">
          <h2>确认删除</h2>
          <p>${confirmationText}</p>
          <div class="modal-actions">
            <button class="btn outline" data-close-delete-source type="button">取消</button>
            <button class="btn danger" data-confirm-delete-source="${sourceId}" data-return-to-list="${returnToList}" type="button">确认删除</button>
          </div>
        </div>
      </section>
    `);
  }

  async function showExportView() {
    const state = getState();
    if (!state.currentSource) return;
    window.Connectors.hideConnectors();

    const data = await window.AppUtils.api(`/api/sources/${state.currentSource.id}/export`);
    state.exportText = JSON.stringify(data, null, 2);
    const existing = document.getElementById("exportOverlay");
    existing?.remove();

    state.elements.app.insertAdjacentHTML("beforeend", `
      <section class="export-overlay" id="exportOverlay">
        <h2>导出批注</h2>
        <textarea id="exportText" readonly>${window.AppUtils.escapeHtml(state.exportText)}</textarea>
        <div class="export-actions">
          <button class="btn outline" id="closeExport" type="button">关闭</button>
          <button class="btn primary" id="downloadJson" type="button">下载 JSON</button>
        </div>
      </section>
    `);
  }

  function downloadExport() {
    const state = getState();
    if (!state.exportText || !state.currentSource) return;

    const blob = new Blob([state.exportText], { type: "application/json;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    const safeTitle = state.currentSource.title.replace(/[\\/:*?"<>|]+/g, "_");
    link.href = url;
    link.download = `${safeTitle}_annotations.json`;
    document.body.appendChild(link);
    link.click();
    link.remove();
    URL.revokeObjectURL(url);
  }

  function initViews() {
    const state = getState();
    state.elements.filesBtn.addEventListener("click", showFileManager);
    state.elements.homeBtn.addEventListener("click", showFileManager);
    state.elements.exportBtn.addEventListener("click", showExportView);
    state.elements.importFileBtn.addEventListener("click", () => state.elements.importFileInput.click());
    state.elements.toggleCompletedBtn.addEventListener("click", async () => {
      state.showCompletedSources = !state.showCompletedSources;
      await showFileManager();
    });
    state.elements.completeConversationBtn.addEventListener("click", markSourceCompleted);
    state.elements.previousConversationBtn.addEventListener("click", () => navigateAdjacent(-1));
    state.elements.nextConversationBtn.addEventListener("click", () => navigateAdjacent(1));
    state.elements.importFileInput.addEventListener("change", async () => {
      const file = state.elements.importFileInput.files?.[0];
      state.elements.importFileInput.value = "";
      if (!file) return;

      try {
        await uploadFile(file);
      } catch (error) {
        window.Annotations.showToast(error.message || "导入失败", true);
      }
    });
    state.elements.deleteConversationBtn.addEventListener("click", () => {
      if (state.currentSourceId) showDeleteSourceModal(state.currentSourceId, { returnToList: true });
    });

    state.elements.app.addEventListener("click", async (event) => {
      const target = event.target.closest("button");
      if (!target) return;

      if (target.id === "downloadJson") {
        downloadExport();
        return;
      }

      if (target.id === "closeExport") {
        document.getElementById("exportOverlay")?.remove();
        window.Connectors.showConnectors();
        scheduleLayout();
        return;
      }

      if (target.dataset.loadMoreSources !== undefined) {
        await loadMoreSources();
        return;
      }

      const deleteSourceId = target.dataset.deleteSource;
      if (deleteSourceId) {
        showDeleteSourceModal(Number(deleteSourceId));
        return;
      }

      const openSourceId = target.dataset.openSource;
      if (openSourceId) await showAnnotationView(Number(openSourceId));
    });

    document.addEventListener("click", async (event) => {
      const target = event.target.closest("button");
      if (!target) return;

      if (target.dataset.closeDeleteSource !== undefined) {
        document.getElementById("deleteSourceOverlay")?.remove();
        return;
      }

      const sourceId = target.dataset.confirmDeleteSource;
      if (sourceId) {
        document.getElementById("deleteSourceOverlay")?.remove();
        const deleted = await deleteSource(Number(sourceId));
        if (deleted && target.dataset.returnToList === "true") {
          await showFileManager({ reload: false });
        }
      }
    });

    document.addEventListener("keydown", (event) => {
      if (event.key === "Escape") {
        document.getElementById("deleteSourceOverlay")?.remove();
      }
    });
  }

  window.Views = {
    initViews,
    updateNav,
    loadSources,
    loadMoreSources,
    showDeleteSourceModal,
    showAnnotationView,
    showFileManager,
    showExportView,
    renderAnnotationView,
    refreshAnnotationView,
    scheduleLayout,
  };
})();
