(function () {
  const COLORS = ["yellow", "green"];

  function getState() {
    return window.AppState;
  }

  function initRenderer() {}

  function getRootAnnotations() {
    return getState().blocks.flatMap((block) =>
      block.annotations.map((annotation) => ({ block, annotation }))
    );
  }

  function visitAnnotation(annotation, rootId, color) {
    const state = getState();
    state.annotationMap.set(annotation.id, annotation);
    state.rootByAnnotationId.set(annotation.id, rootId);
    state.colorByAnnotationId.set(annotation.id, color);
    annotation.replies.forEach((reply) => visitAnnotation(reply, rootId, color));
  }

  function highlightAnnotations() {
    const state = getState();
    state.annotationMap = new Map();
    state.rootByAnnotationId = new Map();
    state.colorByAnnotationId = new Map();

    const roots = [];
    state.blocks.forEach((block) => {
      block.annotations.forEach((annotation) => roots.push(annotation));
    });

    roots
      .sort((left, right) => left.id - right.id)
      .forEach((annotation, index) => {
        visitAnnotation(annotation, annotation.id, COLORS[index % COLORS.length]);
      });
  }

  function clearHighlights() {
    document.querySelectorAll("mark[data-annotation-id]").forEach((mark) => {
      mark.replaceWith(document.createTextNode(mark.textContent || ""));
    });
  }

  function getHighlightRanges(block) {
    const state = getState();
    let cursor = 0;
    return block.annotations
      .filter((annotation) =>
        Number.isInteger(annotation.start_offset) &&
        Number.isInteger(annotation.end_offset) &&
        annotation.end_offset > annotation.start_offset
      )
      .map((annotation) => ({
        id: annotation.id,
        start: Math.max(0, annotation.start_offset),
        end: Math.min(block.content.length, annotation.end_offset),
        color: state.colorByAnnotationId.get(annotation.id) || "yellow",
      }))
      .sort((left, right) => left.start - right.start || left.end - right.end)
      .map((range) => {
        const start = Math.max(range.start, cursor);
        const next = { ...range, start };
        cursor = Math.max(cursor, range.end);
        return next;
      })
      .filter((range) => range.end > range.start);
  }

  function renderHighlightedContent(block) {
    const { escapeHtml } = window.AppUtils;
    const ranges = getHighlightRanges(block);
    let cursor = 0;
    let html = "";

    ranges.forEach((range) => {
      html += escapeHtml(block.content.slice(cursor, range.start));
      html += `<mark class="${range.color}" data-annotation-id="${range.id}">${escapeHtml(block.content.slice(range.start, range.end))}</mark>`;
      cursor = range.end;
    });

    html += escapeHtml(block.content.slice(cursor));
    return html;
  }

  function renderBlocks(blocks) {
    highlightAnnotations();
    return blocks.map((block) => `
      <article class="block" data-block-id="${block.id}">
        <div class="block-content" data-block-id="${block.id}">${renderHighlightedContent(block)}</div>
      </article>
    `).join("");
  }

  window.Renderer = {
    initRenderer,
    renderBlocks,
    highlightAnnotations,
    clearHighlights,
    getRootAnnotations,
  };
})();
