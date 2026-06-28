(function () {
  function getState() {
    return window.AppState;
  }

  function updateNav() {
    const state = getState();
    state.elements.currentTitle.textContent = state.currentSource?.title || "文件管理";
    state.elements.exportBtn.disabled = !state.currentSource;
  }

  async function loadSources() {
    const [inbox, sources] = await Promise.all([
      window.AppUtils.api("/api/inbox"),
      window.AppUtils.api("/api/sources"),
    ]);
    const state = getState();
    state.inbox = inbox;
    state.sources = sources;
  }

  async function loadBlocks(sourceId) {
    const state = getState();
    state.blocks = await window.AppUtils.api(`/api/sources/${sourceId}/blocks`);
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
  }

  async function showAnnotationView(sourceId) {
    const state = getState();
    const source = state.sources.find((item) => item.id === sourceId);
    state.currentSource = source || { id: sourceId, title: `Source ${sourceId}` };
    state.currentSourceId = sourceId;
    state.replyTargetId = null;
    await loadBlocks(sourceId);
    renderAnnotationView();
  }

  async function refreshAnnotationView() {
    const state = getState();
    if (!state.currentSourceId) return;
    await loadBlocks(state.currentSourceId);
    renderAnnotationView();
  }

  async function showFileManager() {
    const state = getState();
    const { escapeHtml, formatTime } = window.AppUtils;
    state.view = "files";
    state.currentSource = null;
    state.currentSourceId = null;
    state.leftPanel = null;
    state.rightPanel = null;
    window.Annotations.hidePopover();
    window.Connectors.hideConnectors();
    window.Scroll.showScrollbar(false);
    await loadSources();
    updateNav();

    state.elements.app.innerHTML = `
      <section class="file-view">
        <div class="file-panel">
          <h2>Inbox</h2>
          <div class="file-list">
            ${
              state.inbox.length
                ? state.inbox.map((name) => `
                    <div class="file-card">
                      <div class="file-title">${escapeHtml(name)}</div>
                      <button class="btn primary small" data-import="${escapeHtml(name)}" type="button">导入</button>
                    </div>
                  `).join("")
                : '<div class="empty">暂无待导入 md 文件</div>'
            }
          </div>
        </div>
        <div class="file-panel">
          <h2>已导入原文</h2>
          <div class="file-list">
            ${
              state.sources.length
                ? state.sources.map((source) => `
                    <div class="file-card">
                      <div>
                        <div class="file-title">${escapeHtml(source.title)}</div>
                        <div class="meta">${escapeHtml(formatTime(source.created_at))}</div>
                      </div>
                      <button class="btn outline small" data-open-source="${source.id}" type="button">打开</button>
                    </div>
                  `).join("")
                : '<div class="empty">暂无已导入原文</div>'
            }
          </div>
        </div>
      </section>
    `;
  }

  async function importFile(filename) {
    await window.AppUtils.api("/api/sources/import", {
      method: "POST",
      body: JSON.stringify({ filename }),
    });
    await showFileManager();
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

      const importName = target.dataset.import;
      if (importName) {
        await importFile(importName);
        return;
      }

      const openSourceId = target.dataset.openSource;
      if (openSourceId) await showAnnotationView(Number(openSourceId));
    });
  }

  window.Views = {
    initViews,
    loadSources,
    showAnnotationView,
    showFileManager,
    showExportView,
    renderAnnotationView,
    refreshAnnotationView,
    scheduleLayout,
  };
})();
