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
    state.elements.rawImportBtn.disabled = Boolean(state.rawImportJobId);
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

  function rawImportPhaseLabel(phase) {
    return {
      uploading: "正在读取上传文件...",
      merging: "正在合并 Claude 与 GPT 对话...",
      importing: "正在写入对话数据库...",
      done: "导入完成",
      error: "导入失败",
    }[phase] || "准备导入...";
  }

  function updateRawImportProgress(status) {
    const phase = document.getElementById("rawImportPhase");
    const fill = document.getElementById("rawImportProgressFill");
    const count = document.getElementById("rawImportProgressCount");
    const error = document.getElementById("rawImportError");
    if (!phase || !fill || !count || !error) return;

    phase.textContent = rawImportPhaseLabel(status.phase);
    const progress = status.done
      ? 100
      : status.phase === "uploading"
        ? 8
        : status.phase === "merging"
          ? 35
          : status.total
            ? 50 + (status.completed / status.total) * 45
            : 50;
    fill.style.width = `${Math.min(100, Math.max(0, progress))}%`;
    count.textContent = status.total
      ? `${status.completed} / ${status.total} 条消息`
      : "正在统计消息...";
    error.textContent = status.error || "";
    error.classList.toggle("hidden", !status.error);
  }

  async function pollRawImportJob(jobId) {
    const state = getState();
    if (state.rawImportPollTimer) {
      window.clearTimeout(state.rawImportPollTimer);
      state.rawImportPollTimer = null;
    }

    try {
      const status = await window.AppUtils.api(`/api/import/status/${jobId}`);
      if (state.rawImportJobId !== jobId) return;
      updateRawImportProgress(status);

      if (status.done) {
        state.rawImportPollTimer = null;
        state.rawImportJobId = null;
        if (status.error) {
          document.getElementById("rawImportStartBtn")?.removeAttribute("disabled");
          window.Annotations.showToast(`原始导出导入失败：${status.error}`, true);
          return;
        }

        const stats = status.stats || {};
        document.getElementById("rawImportOverlay")?.remove();
        await showFileManager();
        window.Annotations.showToast(
          `已导入 Claude + GPT，共 ${stats.conversation_count || 0} 个对话，${stats.message_count || 0} 条消息`
        );
        return;
      }

      state.rawImportPollTimer = window.setTimeout(() => {
        pollRawImportJob(jobId);
      }, 600);
    } catch (error) {
      state.rawImportPollTimer = null;
      state.rawImportJobId = null;
      const message = error.message || "无法读取导入进度";
      const errorElement = document.getElementById("rawImportError");
      if (errorElement) {
        errorElement.textContent = message;
        errorElement.classList.remove("hidden");
      }
      document.getElementById("rawImportStartBtn")?.removeAttribute("disabled");
      window.Annotations.showToast(message, true);
    }
  }

  async function startRawImport() {
    const state = getState();
    const claudeFile = state.rawImportClaudeFile;
    const gptFiles = state.rawImportGptFiles;
    const startButton = document.getElementById("rawImportStartBtn");
    const errorElement = document.getElementById("rawImportError");

    if (!claudeFile || !gptFiles.length) {
      if (errorElement) {
        errorElement.textContent = "请选择 Claude 文件和 GPT 导出目录";
        errorElement.classList.remove("hidden");
      }
      return;
    }

    startButton?.setAttribute("disabled", "disabled");
    document.getElementById("rawImportProgress")?.classList.remove("hidden");
    updateRawImportProgress({ phase: "uploading", total: 0, completed: 0, done: false });

    try {
      const formData = new FormData();
      formData.append("claude_file", claudeFile, claudeFile.name);
      gptFiles.forEach((file) => {
        formData.append("gpt_files", file, file.webkitRelativePath || file.name);
      });

      const response = await fetch("/api/sources/import/raw", {
        method: "POST",
        body: formData,
      });
      const result = await response.json();
      if (!response.ok) {
        throw new Error(result.detail || result.error || `导入失败：${response.status}`);
      }

      state.rawImportJobId = result.job_id;
      await pollRawImportJob(result.job_id);
    } catch (error) {
      state.rawImportJobId = null;
      const message = error.message || "原始导出导入失败";
      if (errorElement) {
        errorElement.textContent = message;
        errorElement.classList.remove("hidden");
      }
      startButton?.removeAttribute("disabled");
      window.Annotations.showToast(message, true);
    }
  }

  function showRawImportPanel() {
    const state = getState();
    state.rawImportClaudeFile = null;
    state.rawImportGptFiles = [];
    state.elements.rawClaudeInput.value = "";
    state.elements.rawGptInput.value = "";
    document.getElementById("rawImportOverlay")?.remove();

    document.body.insertAdjacentHTML("beforeend", `
      <section class="modal-backdrop" id="rawImportOverlay" aria-modal="true" role="dialog">
        <div class="archive-modal raw-import-modal">
          <h2>导入原始导出</h2>
          <p>选择 Claude 的 conversations.json 和 GPT 导出目录，系统会自动合并并导入。</p>
          <div class="raw-import-picker">
            <div class="raw-import-file-row">
              <div>
                <strong>Claude</strong>
                <span class="raw-import-file-name" id="rawClaudeFileName">未选择文件</span>
              </div>
              <button class="btn outline small" id="pickRawClaude" type="button">选择文件</button>
            </div>
            <div class="raw-import-file-row">
              <div>
                <strong>GPT</strong>
                <span class="raw-import-file-name" id="rawGptFileName">未选择目录</span>
              </div>
              <button class="btn outline small" id="pickRawGpt" type="button">选择目录</button>
            </div>
          </div>
          <div class="raw-import-progress hidden" id="rawImportProgress">
            <div class="raw-import-progress-header">
              <span id="rawImportPhase">准备导入...</span>
              <span id="rawImportProgressCount">正在统计消息...</span>
            </div>
            <div class="raw-import-progress-track">
              <span id="rawImportProgressFill"></span>
            </div>
          </div>
          <p class="raw-import-error hidden" id="rawImportError"></p>
          <div class="modal-actions">
            <button class="btn outline" id="closeRawImport" type="button">取消</button>
            <button class="btn primary" id="rawImportStartBtn" type="button">开始导入</button>
          </div>
        </div>
      </section>
    `);

    const claudeInput = state.elements.rawClaudeInput;
    const gptInput = state.elements.rawGptInput;
    claudeInput.onchange = () => {
      state.rawImportClaudeFile = claudeInput.files?.[0] || null;
      document.getElementById("rawClaudeFileName").textContent =
        state.rawImportClaudeFile?.name || "未选择文件";
    };
    gptInput.onchange = () => {
      state.rawImportGptFiles = Array.from(gptInput.files || [])
        .filter((file) => file.name.toLowerCase().endsWith(".json"));
      document.getElementById("rawGptFileName").textContent = state.rawImportGptFiles.length
        ? `已选择 ${state.rawImportGptFiles.length} 个 JSON 文件`
        : "未找到 JSON 文件";
    };
    document.getElementById("pickRawClaude").onclick = () => claudeInput.click();
    document.getElementById("pickRawGpt").onclick = () => gptInput.click();
    document.getElementById("rawImportStartBtn").onclick = startRawImport;
    document.getElementById("closeRawImport").onclick = () => {
      document.getElementById("rawImportOverlay")?.remove();
    };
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
    state.elements.rawImportBtn.addEventListener("click", () => {
      if (!getState().rawImportJobId) showRawImportPanel();
    });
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
