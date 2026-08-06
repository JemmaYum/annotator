(function () {
  const COLORS = ["yellow", "green"];

  function getState() {
    return window.AppState;
  }

  function initRenderer() {
    window.addEventListener("highlightjs-ready", () => {
      const state = getState();
      if (state.view === "reader" && state.currentSource?.source_type === "jsonl") {
        window.Views?.renderAnnotationView();
      }
    });
  }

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

  function renderQuoteHighlights(block, html) {
    const state = getState();
    const template = document.createElement("template");
    template.innerHTML = html;

    block.annotations.forEach((annotation) => {
      const quote = annotation.quote || "";
      if (!quote) return;

      const walker = document.createTreeWalker(template.content, window.NodeFilter.SHOW_TEXT);
      const textNodes = [];
      let visibleText = "";
      let textNode;
      while ((textNode = walker.nextNode())) {
        if (textNode.parentElement?.closest("mark")) continue;
        const start = visibleText.length;
        visibleText += textNode.nodeValue;
        textNodes.push({ node: textNode, start, end: visibleText.length });
      }

      const quoteStart = visibleText.indexOf(quote);
      if (quoteStart < 0) return;
      const quoteEnd = quoteStart + quote.length;
      const startEntry = textNodes.find((entry) => quoteStart >= entry.start && quoteStart < entry.end);
      const endEntry = textNodes.find((entry) => quoteEnd > entry.start && quoteEnd <= entry.end);
      if (!startEntry || !endEntry) return;

      const selectedEntries = textNodes.slice(
        textNodes.indexOf(startEntry),
        textNodes.indexOf(endEntry) + 1,
      );
      if (selectedEntries.some((entry) => entry.node.parentElement?.closest("pre, code"))) return;

      const range = document.createRange();
      range.setStart(startEntry.node, quoteStart - startEntry.start);
      range.setEnd(endEntry.node, quoteEnd - endEntry.start);
      const mark = document.createElement("mark");
      mark.className = state.colorByAnnotationId.get(annotation.id) || "yellow";
      mark.dataset.annotationId = annotation.id;
      mark.appendChild(range.extractContents());
      range.insertNode(mark);
    });

    return template.innerHTML;
  }

  function renderInlineMarkdown(text) {
    const { escapeHtml } = window.AppUtils;
    const codeSpans = [];
    let html = escapeHtml(text).replace(/`([^`\n]+)`/g, (_, code) => {
      const index = codeSpans.length;
      codeSpans.push(`<code class="inline-code">${code}</code>`);
      return `\u0000${index}\u0000`;
    });

    html = html
      .replace(/(\*\*|__)(?=\S)([\s\S]*?\S)\1/g, "<strong>$2</strong>")
      .replace(/(^|[^\w*])\*([^*\n]+)\*/g, "$1<em>$2</em>")
      .replace(/(^|[^\w_])_([^_\n]+)_/g, "$1<em>$2</em>");

    return html.replace(/\u0000(\d+)\u0000/g, (_, index) => codeSpans[Number(index)]);
  }

  function renderFencedCode(language, code) {
    const { escapeHtml } = window.AppUtils;
    const normalizedLanguage = language.trim().toLowerCase();
    let highlighted = escapeHtml(code);

    if (window.hljs) {
      try {
        highlighted = normalizedLanguage && window.hljs.getLanguage(normalizedLanguage)
          ? window.hljs.highlight(code, { language: normalizedLanguage }).value
          : window.hljs.highlightAuto(code).value;
      } catch (_) {
        highlighted = escapeHtml(code);
      }
    }

    const languageClass = normalizedLanguage
      ? ` language-${escapeHtml(normalizedLanguage)}`
      : "";
    return `<pre><code class="hljs${languageClass}">${highlighted}</code></pre>`;
  }

  function renderMarkdownContent(content) {
    const fencePattern = /```([^\n`]*)\n?([\s\S]*?)```/g;
    let html = "";
    let cursor = 0;
    let match;

    while ((match = fencePattern.exec(content)) !== null) {
      html += renderInlineMarkdown(content.slice(cursor, match.index));
      html += renderFencedCode(match[1], match[2]);
      cursor = match.index + match[0].length;
    }

    return html + renderInlineMarkdown(content.slice(cursor));
  }

  function renderBlocks(blocks) {
    highlightAnnotations();
    const state = getState();
    const isJsonl = state.currentSource?.source_type === "jsonl";
    const renderContent = (block) => {
      const html = isJsonl && block.speaker === "AI"
        ? renderMarkdownContent(block.content)
        : window.AppUtils.escapeHtml(block.content);
      return renderQuoteHighlights(block, html);
    };
    return blocks.map((block) => `
      <article class="block ${isJsonl ? `chat-block ${block.speaker === "AI" ? "ai" : "user"}` : ""}" data-block-id="${block.id}" data-block-index="${block.block_index}">
        ${isJsonl ? `
          <div class="chat-meta">
            <span class="speaker">${window.AppUtils.escapeHtml(block.speaker || "User")}</span>
            <span>${window.AppUtils.escapeHtml(window.AppUtils.formatTime(block.message_timestamp) || block.message_timestamp || "")}</span>
          </div>
        ` : ""}
        <div class="block-content ${isJsonl && block.speaker === "AI" ? "markdown-content" : ""}" data-block-id="${block.id}">${renderContent(block)}</div>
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
