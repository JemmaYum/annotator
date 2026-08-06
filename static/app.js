window.AppState = {
  view: "files",
  sources: [],
  sourcesOffset: 0,
  hasMoreSources: false,
  sourcesLoading: false,
  archiveJob: null,
  rawImportJobId: null,
  rawImportPollTimer: null,
  rawImportClaudeFile: null,
  rawImportGptFiles: [],
  showCompletedSources: false,
  currentSource: null,
  currentSourceId: null,
  currentNavigation: null,
  blocks: [],
  pendingSelection: null,
  replyTargetId: null,
  annotationMap: new Map(),
  rootByAnnotationId: new Map(),
  colorByAnnotationId: new Map(),
  annotationCards: [],
  leftPanel: null,
  rightPanel: null,
  svg: null,
  exportText: "",
  elements: {},
};

window.AppUtils = {
  async api(path, options = {}) {
    const response = await fetch(path, {
      headers: { "Content-Type": "application/json", ...(options.headers || {}) },
      ...options,
    });

    if (!response.ok) {
      throw new Error((await response.text()) || `Request failed: ${response.status}`);
    }

    return response.json();
  },

  escapeHtml(value) {
    return String(value ?? "")
      .replaceAll("&", "&amp;")
      .replaceAll("<", "&lt;")
      .replaceAll(">", "&gt;")
      .replaceAll('"', "&quot;")
      .replaceAll("'", "&#039;");
  },

  formatTime(iso) {
    if (!iso) return "";

    const d = new Date(iso);
    if (Number.isNaN(d.getTime())) return iso;

    const date = d.toLocaleDateString("zh-CN", {
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
    });
    const time = d.toLocaleTimeString("zh-CN", {
      hour: "2-digit",
      minute: "2-digit",
      hour12: false,
    });
    return `${date} ${time}`;
  },

  pulse(element, className) {
    if (!element) return;
    element.classList.add(className);
    window.setTimeout(() => element.classList.remove(className), 650);
  },
};

document.addEventListener("DOMContentLoaded", async () => {
  const state = window.AppState;
  state.elements = {
    app: document.getElementById("app"),
    currentTitle: document.getElementById("currentTitle"),
    filesBtn: document.getElementById("filesBtn"),
    homeBtn: document.getElementById("homeBtn"),
    settingsBtn: document.getElementById("settingsBtn"),
    importFileBtn: document.getElementById("importFileBtn"),
    importFileInput: document.getElementById("importFileInput"),
    rawImportBtn: document.getElementById("rawImportBtn"),
    rawClaudeInput: document.getElementById("rawClaudeInput"),
    rawGptInput: document.getElementById("rawGptInput"),
    toggleCompletedBtn: document.getElementById("toggleCompletedBtn"),
    archiveFullConversationBtn: document.getElementById("archiveFullConversationBtn"),
    archiveConversationBtn: document.getElementById("archiveConversationBtn"),
    deleteConversationBtn: document.getElementById("deleteConversationBtn"),
    completeConversationBtn: document.getElementById("completeConversationBtn"),
    previousConversationBtn: document.getElementById("previousConversationBtn"),
    conversationPosition: document.getElementById("conversationPosition"),
    nextConversationBtn: document.getElementById("nextConversationBtn"),
    exportBtn: document.getElementById("exportBtn"),
    popover: document.getElementById("selectionPopover"),
    popoverStrip: document.getElementById("popoverStrip"),
    selectionContent: document.getElementById("selectionContent"),
    submitSelection: document.getElementById("submitSelection"),
    scrollbarTrack: document.getElementById("scrollbar-track"),
    scrollbarThumb: document.getElementById("scrollbar-thumb"),
  };

  window.Renderer.initRenderer();
  window.Annotations.initAnnotations();
  window.Positions.initPositions();
  window.Connectors.initConnectors();
  window.Scroll.initScroll();
  window.Views.initViews();

  await window.Views.showFileManager();
});
