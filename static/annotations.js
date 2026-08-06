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

  function showToast(message, isError = false) {
    document.getElementById("appToast")?.remove();
    document.body.insertAdjacentHTML("beforeend", `
      <div class="toast ${isError ? "error" : ""}" id="appToast">${window.AppUtils.escapeHtml(message)}</div>
    `);
    window.setTimeout(() => document.getElementById("appToast")?.remove(), 3600);
  }

  const LLM_PROVIDER_DEFAULTS = {
    lmstudio: {
      endpoint: "http://localhost:1234/v1/chat/completions",
      model: "qwen-7b",
    },
    ollama: {
      endpoint: "http://localhost:11434/v1/chat/completions",
      model: "qwen2.5:7b",
    },
    openai: {
      endpoint: "https://api.openai.com/v1/chat/completions",
      model: "gpt-4o",
    },
    custom: {
      endpoint: "",
      model: "qwen-7b",
    },
  };

  function normalizeLegacyEndpoint(value) {
    const endpoint = (value || "").trim().replace(/\/+$/, "");
    if (!endpoint) return "";
    if (endpoint.endsWith("/v1/chat/completions")) return endpoint;
    if (endpoint.endsWith("/v1")) return `${endpoint}/chat/completions`;
    return `${endpoint}/v1/chat/completions`;
  }

  function getArchiveSettings() {
    const provider = localStorage.getItem("annotator.llmProvider") || "lmstudio";
    const defaults = LLM_PROVIDER_DEFAULTS[provider] || LLM_PROVIDER_DEFAULTS.lmstudio;
    const savedEndpoint = localStorage.getItem("annotator.llmEndpoint");
    const legacyEndpoint = localStorage.getItem("annotator.lmstudioUrl");
    return {
      obsidianDir: localStorage.getItem("annotator.obsidianDir") || "",
      provider: LLM_PROVIDER_DEFAULTS[provider] ? provider : "lmstudio",
      endpoint: savedEndpoint
        || (provider === "lmstudio" && legacyEndpoint
          ? normalizeLegacyEndpoint(legacyEndpoint)
          : defaults.endpoint),
      apiKey: localStorage.getItem("annotator.llmApiKey") || "",
      modelName: localStorage.getItem("annotator.modelName") || defaults.model,
    };
  }

  function updateProviderFields(provider) {
    const customEndpointField = document.getElementById("settingsCustomEndpointField");
    const apiKeyField = document.getElementById("settingsApiKeyField");
    const endpointInput = document.getElementById("settingsCustomEndpoint");
    const isCustom = provider === "custom";
    const isCloud = provider === "openai" || isCustom;
    customEndpointField?.classList.toggle("hidden", !isCustom);
    apiKeyField?.classList.toggle("hidden", !isCloud);
    if (isCustom && endpointInput && !endpointInput.value.trim()) {
      endpointInput.value = LLM_PROVIDER_DEFAULTS.custom.endpoint;
    }
  }

  function showSettingsModal() {
    const { escapeHtml } = window.AppUtils;
    document.getElementById("settingsOverlay")?.remove();

    const { obsidianDir, provider, endpoint, apiKey, modelName } = getArchiveSettings();

    document.body.insertAdjacentHTML("beforeend", `
      <section class="modal-backdrop" id="settingsOverlay" aria-modal="true" role="dialog">
        <div class="archive-modal">
          <h2>归档设置</h2>
          <label>
            <span>Obsidian 目录</span>
            <input id="settingsObsidianDir" type="text" value="${escapeHtml(obsidianDir)}" placeholder="G:\\notes\\Inbox">
          </label>
          <label>
            <span>LLM 提供商</span>
            <select id="settingsProvider">
              <option value="lmstudio" ${provider === "lmstudio" ? "selected" : ""}>LM Studio（本地）</option>
              <option value="ollama" ${provider === "ollama" ? "selected" : ""}>Ollama（本地）</option>
              <option value="openai" ${provider === "openai" ? "selected" : ""}>OpenAI</option>
              <option value="custom" ${provider === "custom" ? "selected" : ""}>Custom</option>
            </select>
          </label>
          <label id="settingsCustomEndpointField" class="${provider === "custom" ? "" : "hidden"}">
            <span>完整 Endpoint URL</span>
            <input id="settingsCustomEndpoint" type="url" value="${escapeHtml(endpoint)}" placeholder="https://example.com/v1/chat/completions">
          </label>
          <label id="settingsApiKeyField" class="${provider === "openai" || provider === "custom" ? "" : "hidden"}">
            <span>API Key</span>
            <input id="settingsApiKey" type="password" value="${escapeHtml(apiKey)}" autocomplete="off" placeholder="不会写入服务端日志">
          </label>
          <label>
            <span>模型名</span>
            <input id="settingsModelName" type="text" value="${escapeHtml(modelName)}">
          </label>
          <div class="modal-actions">
            <button class="btn outline" data-close-settings type="button">取消</button>
            <button class="btn primary" data-save-settings type="button">保存</button>
          </div>
        </div>
      </section>
    `);
    document.getElementById("settingsProvider")?.addEventListener("change", (event) => {
      const nextProvider = event.target.value;
      const defaults = LLM_PROVIDER_DEFAULTS[nextProvider] || LLM_PROVIDER_DEFAULTS.lmstudio;
      const endpointInput = document.getElementById("settingsCustomEndpoint");
      const modelInput = document.getElementById("settingsModelName");
      if (nextProvider !== "custom" && endpointInput) endpointInput.value = defaults.endpoint;
      if (modelInput && !modelInput.value.trim()) modelInput.value = defaults.model;
      updateProviderFields(nextProvider);
    });
    document.getElementById("settingsObsidianDir")?.focus();
  }

  function closeSettingsModal() {
    document.getElementById("settingsOverlay")?.remove();
  }

  function saveArchiveSettings() {
    const obsidianDir = document.getElementById("settingsObsidianDir")?.value.trim() || "";
    const provider = document.getElementById("settingsProvider")?.value || "lmstudio";
    const defaults = LLM_PROVIDER_DEFAULTS[provider] || LLM_PROVIDER_DEFAULTS.lmstudio;
    const endpoint = provider === "custom"
      ? document.getElementById("settingsCustomEndpoint")?.value.trim() || ""
      : defaults.endpoint;
    const apiKey = provider === "openai" || provider === "custom"
      ? document.getElementById("settingsApiKey")?.value.trim() || ""
      : "";
    const modelName = document.getElementById("settingsModelName")?.value.trim() || "qwen-7b";

    if (!obsidianDir) {
      showToast("请填写 Obsidian 目录", true);
      return false;
    }
    if (!endpoint) {
      showToast("请填写完整 Endpoint URL", true);
      return false;
    }
    if (!modelName) {
      showToast("请填写模型名", true);
      return false;
    }

    localStorage.setItem("annotator.obsidianDir", obsidianDir);
    localStorage.setItem("annotator.llmProvider", provider);
    localStorage.setItem("annotator.llmEndpoint", endpoint);
    localStorage.setItem("annotator.llmApiKey", apiKey);
    localStorage.setItem("annotator.modelName", modelName);
    if (provider === "lmstudio") localStorage.setItem("annotator.lmstudioUrl", endpoint);
    closeSettingsModal();
    showToast("归档设置已保存");
    return true;
  }

  function requireArchiveSettings() {
    const settings = getArchiveSettings();
    if (!settings.obsidianDir.trim()) {
      showSettingsModal();
      throw new Error("请先设置 Obsidian 目录");
    }
    if (!settings.endpoint || !settings.modelName) {
      showSettingsModal();
      throw new Error("请先完善 LLM 归档设置");
    }
    return settings;
  }

  function archiveRequestBody(settings) {
    return {
      obsidian_dir: settings.obsidianDir,
      endpoint: settings.endpoint,
      model_name: settings.modelName,
      api_key: settings.apiKey,
    };
  }

  async function archiveAnnotation(annotationId, { notify = true } = {}) {
    const settings = requireArchiveSettings();
    const button = document.querySelector(
      `[data-archive="${annotationId}"], [data-rearchive="${annotationId}"]`
    );

    if (button) {
      button.disabled = true;
      button.textContent = "归档中...";
    }
    try {
      const result = await window.AppUtils.api(`/api/annotations/${annotationId}/archive`, {
        method: "POST",
        body: JSON.stringify(archiveRequestBody(settings)),
      });
      if (notify) showToast(`已归档：${result.filepath}`);
      return result;
    } catch (error) {
      if (notify) showToast(error.message || "归档失败", true);
      throw error;
    } finally {
      if (button) button.disabled = false;
    }
  }

  function collectAnnotations() {
    const annotations = [];
    const visit = (annotation) => {
      annotations.push(annotation);
      annotation.replies.forEach(visit);
    };
    getState().blocks.forEach((block) => block.annotations.forEach(visit));
    return annotations;
  }

  async function archiveCurrentConversation() {
    const state = getState();
    if (!state.currentSource) return;
    await archiveCurrentConversationForSource(state.currentSource.id);
  }

  async function archiveFullConversation() {
    const state = getState();
    if (!state.currentSource) return;
    await archiveFullConversationForSource(state.currentSource.id);
  }

  async function archiveFullConversationForSource(sourceId) {
    let settings;
    try {
      settings = requireArchiveSettings();
    } catch (error) {
      showToast(error.message, true);
      return;
    }

    try {
      const result = await window.AppUtils.api(`/api/sources/${sourceId}/archive_full`, {
        method: "POST",
        body: JSON.stringify(archiveRequestBody(settings)),
      });
      startArchiveStatusPolling(result.job_id, sourceId, { mode: "full", showFilepath: true });
    } catch (error) {
      showToast(error.message || "无法启动整篇归档", true);
    }
  }

  async function archiveCurrentConversationForSource(sourceId) {
    const state = getState();
    const isCurrentConversation = state.currentSourceId === sourceId;
    const pending = isCurrentConversation
      ? collectAnnotations().filter((annotation) => !annotation.archived_at)
      : null;
    if (pending && !pending.length) {
      showToast("本对话没有待归档标注");
      return;
    }

    let settings;
    try {
      settings = requireArchiveSettings();
    } catch (error) {
      showToast(error.message, true);
      return;
    }

    try {
      const result = await window.AppUtils.api(`/api/sources/${sourceId}/archive`, {
        method: "POST",
        body: JSON.stringify(archiveRequestBody(settings)),
      });
      startArchiveStatusPolling(result.job_id, sourceId);
    } catch (error) {
      showToast(error.message || "无法启动归档", true);
    }
  }

  function clearArchiveStatus({ remove = true } = {}) {
    const state = getState();
    if (state.archiveJob?.pollTimer) window.clearInterval(state.archiveJob.pollTimer);
    state.archiveJob = null;
    if (remove) document.getElementById("archiveJobStatus")?.remove();
  }

  function renderArchiveStatus(status, sourceId, mode = "annotations") {
    const total = status.total || 0;
    const finished = status.completed + status.failed;
    const progress = total ? Math.min(100, (finished / total) * 100) : 100;
    const statusBar = document.getElementById("archiveJobStatus");
    const message = status.done
      ? status.failed
        ? `归档完成，${status.completed} 条成功，${status.failed} 条失败`
        : `✓ 归档完成：${status.completed} 条成功`
      : `归档进行中：${finished} / ${total} 完成`;
    const actions = status.done && status.failed
      ? `<button class="btn small" data-retry-archive="${sourceId}" data-archive-mode="${mode}" type="button">重试</button>`
      : "";
    const close = status.done ? '<button class="archive-status-close" data-dismiss-archive-status type="button" aria-label="关闭">×</button>' : "";
    const markup = `
      <div class="archive-job-copy">
        <span>${window.AppUtils.escapeHtml(message)}</span>
        <div class="archive-job-progress" aria-hidden="true"><span style="width:${progress}%"></span></div>
      </div>
      <div class="archive-job-actions">${actions}${close}</div>
    `;

    if (statusBar) {
      statusBar.innerHTML = markup;
    } else {
      document.body.insertAdjacentHTML("beforeend", `<aside class="archive-job-status" id="archiveJobStatus">${markup}</aside>`);
    }
  }

  async function pollArchiveStatus(jobId, sourceId) {
    const state = getState();
    if (state.archiveJob?.jobId !== jobId) return;

    try {
      const status = await window.AppUtils.api(`/api/archive/status/${jobId}`);
      const job = state.archiveJob;
      renderArchiveStatus(status, sourceId, job?.mode);
      if (!status.done) return;

      if (state.currentSourceId === sourceId) await window.Views.refreshAnnotationView();
      if (!status.failed && job?.showFilepath && status.filepath) {
        showToast(`已归档：${status.filepath}`);
      }
      clearArchiveStatus({ remove: false });
      if (!status.failed) window.setTimeout(() => document.getElementById("archiveJobStatus")?.remove(), 4200);
    } catch (error) {
      renderArchiveStatus({ total: 0, completed: 0, failed: 1, done: true }, sourceId, state.archiveJob?.mode);
      clearArchiveStatus({ remove: false });
    }
  }

  function startArchiveStatusPolling(jobId, sourceId, options = {}) {
    clearArchiveStatus();
    const state = getState();
    state.archiveJob = { jobId, sourceId, pollTimer: null, mode: "annotations", ...options };
    renderArchiveStatus({ total: 0, completed: 0, failed: 0, done: false }, sourceId, state.archiveJob.mode);
    pollArchiveStatus(jobId, sourceId);
    state.archiveJob.pollTimer = window.setInterval(() => pollArchiveStatus(jobId, sourceId), 1000);
  }

  function renderArchiveAction(annotation) {
    if (annotation.archived_at) {
      return `
        <span class="archive-status" title="${window.AppUtils.escapeHtml(annotation.archived_at)}">✓ 已归档</span>
        <button data-rearchive="${annotation.id}" type="button">重新归档</button>
      `;
    }
    return `<button data-archive="${annotation.id}" type="button">归档</button>`;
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
              ${renderArchiveAction(annotation)}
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
            ${renderArchiveAction(annotation)}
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
    if (startBlock && endBlock && startBlock !== endBlock) {
      showToast("暂不支持跨消息选取，请在单条消息内选择");
      return null;
    }
    if (!startBlock || startBlock !== endBlock) return null;

    const blockId = Number(startBlock.dataset.blockId);
    const block = state.blocks.find((item) => item.id === blockId);
    if (!block || !state.currentSource) return null;

    const selectedText = selection.toString();
    if (!selectedText) return null;

    return {
      source_id: state.currentSource.id,
      block_id: blockId,
      parent_id: null,
      quote: selectedText,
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
    if (!state.pendingSelection) return;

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
    state.elements.settingsBtn.addEventListener("click", showSettingsModal);
    state.elements.archiveFullConversationBtn.addEventListener("click", archiveFullConversation);
    state.elements.archiveConversationBtn.addEventListener("click", archiveCurrentConversation);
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

      const archiveId = target.dataset.archive;
      if (archiveId) {
        try {
          await archiveAnnotation(Number(archiveId));
          await window.Views.refreshAnnotationView();
        } catch (_) {}
        return;
      }

      const rearchiveId = target.dataset.rearchive;
      if (rearchiveId) {
        try {
          await archiveAnnotation(Number(rearchiveId));
          await window.Views.refreshAnnotationView();
        } catch (_) {}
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

    document.addEventListener("click", async (event) => {
      const target = event.target.closest("button");
      if (!target) return;

      if (target.dataset.saveSettings !== undefined) {
        saveArchiveSettings();
        return;
      }

      if (target.dataset.closeSettings !== undefined) {
        closeSettingsModal();
        return;
      }

      if (target.dataset.dismissArchiveStatus !== undefined) {
        clearArchiveStatus();
        return;
      }

      const retrySourceId = target.dataset.retryArchive;
      if (retrySourceId) {
        if (target.dataset.archiveMode === "full") {
          await archiveFullConversationForSource(Number(retrySourceId));
        } else {
          await archiveCurrentConversationForSource(Number(retrySourceId));
        }
      }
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
      closeSettingsModal();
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
    showSettingsModal,
    showToast,
  };
})();
