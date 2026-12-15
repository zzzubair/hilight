/* global CSS, DOMRect, Element, MutationObserver, ResizeObserver, document, getComputedStyle, parent, window */

import { readArtifactRevisions } from "./artifact-revisions.js";
import * as mermaidHelpers from "./mermaid-node.js";
import { tableCellTarget } from "./table-cell.js";

export const LAVISH_INTERNAL_QUEUE_KEY = "_lavishQueueKey";

export const MODE_TOGGLE_HOTKEY_KEY = "i";

export function isModeToggleHotkeyEvent(event) {
  if (event.shiftKey || event.altKey) return false;
  return Boolean(event.metaKey || event.ctrlKey) && String(event.key || "").toLowerCase() === MODE_TOGGLE_HOTKEY_KEY;
}

// Derive the browser-only replacement key used to collapse unsent updates for the same input.
// The key is stripped by the chrome before prompts are sent to the server or returned by poll.
export function deriveLavishQueueKey(element, options = {}) {
  function stringValue(value) {
    return value === null || value === undefined ? "" : String(value);
  }

  function attributeValue(el, name) {
    if (!el) return "";
    if (el.getAttribute) {
      const value = el.getAttribute(name);
      if (value !== null && value !== undefined) return value;
    }
    return el[name] || "";
  }

  function tagName(el) {
    return stringValue(el?.tagName || el?.nodeName).toLowerCase();
  }

  function closestElementMatching(el, selector) {
    return el && el.closest ? el.closest(selector) : null;
  }

  function elementPath(el) {
    const parts = [];
    let node = el;
    while (node && node.nodeType === 1 && parts.length < 6) {
      let part = tagName(node) || "element";
      const id = stringValue(attributeValue(node, "id") || node.id).trim();
      if (id) {
        part += `#${id}`;
        parts.unshift(part);
        break;
      }

      const parent = node.parentElement;
      if (parent && parent.children) {
        const siblings = [...parent.children].filter((child) => tagName(child) === tagName(node));
        if (siblings.length > 1) part += `:nth-of-type(${siblings.indexOf(node) + 1})`;
      }
      parts.unshift(part);
      node = parent;
    }
    return parts.join(" > ");
  }

  function scopeKey(el) {
    const scope = closestElementMatching(el, "form,fieldset") || el?.parentElement || el;
    const tag = tagName(scope) || "scope";
    const explicit = stringValue(
      attributeValue(scope, "data-lavish-question") || attributeValue(scope, "id") || attributeValue(scope, "name"),
    ).trim();
    if (explicit) return `${tag}:${explicit}`;
    return elementPath(scope) || tag;
  }

  function controlIdentity(el) {
    const identity = stringValue(attributeValue(el, "name") || attributeValue(el, "id") || el?.name).trim();
    if (identity) return identity;
    return elementPath(el);
  }

  function isKeyedInputType(type) {
    return !new Set(["button", "submit", "reset", "file", "image", "hidden", "radio", "checkbox"]).has(type);
  }

  if (Object.hasOwn(options, "queueKey")) {
    return stringValue(options.queueKey).trim();
  }

  const question = closestElementMatching(element, "[data-lavish-question]");
  const questionKey = stringValue(attributeValue(question, "data-lavish-question")).trim();
  if (questionKey) return `question:${questionKey}`;

  const tag = tagName(element);
  const type = stringValue(attributeValue(element, "type") || element?.type).toLowerCase();
  const scope = scopeKey(element);

  if (tag === "input" && type === "radio") {
    const name = stringValue(attributeValue(element, "name") || element?.name).trim();
    if (name) return `radio:${scope}:${name}`;
    return "";
  }

  if (tag === "input" && type === "checkbox") {
    const identity = controlIdentity(element);
    const explicitValue = stringValue(element?.getAttribute ? element.getAttribute("value") : "").trim();
    const option = explicitValue || stringValue(attributeValue(element, "id") || elementPath(element)).trim();
    if (identity) return `checkbox:${scope}:${identity}:${option}`;
    return "";
  }

  if (tag === "select" || tag === "textarea" || (tag === "input" && isKeyedInputType(type))) {
    const identity = controlIdentity(element);
    if (identity) return `field:${scope}:${identity}`;
  }

  return "";
}

// The selector an annotation, a queued note, a stored draft and a comment thread all identify
// their element by. It is normally the familiar shortest path of up to five steps (stopping at an
// id), but repeated page structure can make those five steps match several elements, and then a
// click on the second copy would be taken for the first copy's note. So it keeps climbing while
// the selector still matches another element in `root`.
export function uniqueElementSelector(el, root) {
  if (!el || !el.tagName) return "";
  const escapeIdent =
    typeof CSS !== "undefined" && typeof CSS.escape === "function"
      ? (value) => CSS.escape(value)
      : (value) => String(value).replace(/[^a-zA-Z0-9_-]/g, (char) => "\\" + char);
  // Only a selector proven to match another element is ambiguous. One that matches nothing (an
  // element outside `root`, such as inside a shadow tree) gains nothing from a longer path.
  const matchesAnother = (candidate) => {
    try {
      return [...root.querySelectorAll(candidate)].some((match) => match !== el);
    } catch {
      return false;
    }
  };
  const parts = [];
  let node = el;
  while (node && node.nodeType === 1) {
    const tag = node.tagName.toLowerCase();
    const parent = node.parentElement;
    let position = "";
    if (parent) {
      const same = [...parent.children].filter((x) => x.tagName === node.tagName);
      if (same.length > 1) position = ":nth-of-type(" + (same.indexOf(node) + 1) + ")";
    }
    if (node.id) {
      parts.unshift(tag + "#" + escapeIdent(node.id));
      // An id names one element unless the page repeats it; only then keep climbing.
      if (!matchesAnother(parts.join(" > "))) break;
      parts[0] += position;
    } else {
      parts.unshift(tag + position);
    }
    node = parent;
    if (parts.length >= 5 && !matchesAnother(parts.join(" > "))) break;
  }
  return parts.join(" > ");
}

export function isNativeInteractiveControl(el) {
  if (!el || !el.closest) return false;
  if (
    el.closest(
      "button,input,select,textarea,option,optgroup,label,summary,[contenteditable]:not([contenteditable='false'])",
    )
  ) {
    return true;
  }
  const widget = el.closest(
    "[role='button'],[role='checkbox'],[role='combobox'],[role='menuitem'],[role='menuitemcheckbox']," +
      "[role='menuitemradio'],[role='option'],[role='radio'],[role='switch'],[role='tab'],[role='treeitem']",
  );
  if (!widget) return false;
  const link = el.closest("a[href]");
  return !(link && widget.contains(link));
}

// A severe text failure needs rendered-fragment proof. Scroll dimensions include harmless font
// ink, masks, transforms, and offscreen carousel content, so they are never sufficient. A line is
// severe only when a material portion of a real text fragment crosses its own clipping boundary,
// or a wrapped line spills substantially outside its own visible box. Explicit truncation and
// standard accessibility hiding are author intent and stay silent.
export function classifySevereTextOverflow({
  fragments,
  box,
  overflowX,
  overflowY,
  isTruncated = false,
  isVisuallyHidden = false,
  minOutsideRatio = 0.2,
  epsilon = 1,
}) {
  function overflowOf(fragment, boundary, axis) {
    const start = Number(axis === "horizontal" ? fragment.left : fragment.top);
    const end = Number(axis === "horizontal" ? fragment.right : fragment.bottom);
    const boxStart = Number(axis === "horizontal" ? boundary.left : boundary.top);
    const boxEnd = Number(axis === "horizontal" ? boundary.right : boundary.bottom);
    const explicitSize = Number(axis === "horizontal" ? fragment.width : fragment.height);
    const size = Number.isFinite(explicitSize) ? Math.max(0, explicitSize) : Math.max(0, end - start);
    if (![start, end, boxStart, boxEnd, size].every(Number.isFinite) || size <= 0) {
      return { overflowPx: 0, outsideRatio: 0, centerOutside: false };
    }
    const before = Math.max(0, boxStart - start);
    const after = Math.max(0, end - boxEnd);
    const center = start + size / 2;
    return {
      overflowPx: Math.max(before, after),
      outsideRatio: Math.min(1, (before + after) / size),
      centerOutside: center < boxStart || center > boxEnd,
    };
  }

  if (isTruncated || isVisuallyHidden || !box || !Array.isArray(fragments) || fragments.length === 0) return null;

  const clipsX = overflowX === "hidden" || overflowX === "clip";
  const clipsY = overflowY === "hidden" || overflowY === "clip";
  const spillsY = overflowY === "visible";
  const scrollsX = overflowX === "auto" || overflowX === "scroll";
  const scrollsY = overflowY === "auto" || overflowY === "scroll";
  let strongest = null;

  for (const fragment of fragments) {
    const horizontal = overflowOf(fragment, box, "horizontal");
    const vertical = overflowOf(fragment, box, "vertical");
    const severeX =
      clipsX &&
      !scrollsX &&
      horizontal.overflowPx > epsilon &&
      (horizontal.centerOutside || horizontal.outsideRatio >= minOutsideRatio);
    const severeY = (clipsY || spillsY) && !scrollsY && vertical.overflowPx > epsilon && vertical.centerOutside;
    const candidates = [
      severeX ? { axis: "horizontal", kind: "clipped-text", overflowPx: horizontal.overflowPx } : null,
      severeY ? { axis: "vertical", kind: "clipped-text", overflowPx: vertical.overflowPx } : null,
    ];
    for (const candidate of candidates) {
      if (candidate && (!strongest || candidate.overflowPx > strongest.overflowPx)) strongest = candidate;
    }
  }

  return strongest;
}

export function classifyMaterialRectEscape({
  rect,
  boundary,
  axes = ["horizontal", "vertical"],
  minOutsidePx = 4,
  minOutsideRatio = 0.2,
}) {
  let strongest = null;
  for (const axis of axes) {
    const start = Number(axis === "horizontal" ? rect?.left : rect?.top);
    const end = Number(axis === "horizontal" ? rect?.right : rect?.bottom);
    const boundaryStart = Number(axis === "horizontal" ? boundary?.left : boundary?.top);
    const boundaryEnd = Number(axis === "horizontal" ? boundary?.right : boundary?.bottom);
    const explicitSize = Number(axis === "horizontal" ? rect?.width : rect?.height);
    const size = Number.isFinite(explicitSize) ? Math.max(0, explicitSize) : Math.max(0, end - start);
    if (![start, end, boundaryStart, boundaryEnd, size].every(Number.isFinite) || size <= 0) continue;
    const before = Math.max(0, boundaryStart - start);
    const after = Math.max(0, end - boundaryEnd);
    const outsidePx = Math.max(before, after);
    const outsideRatio = Math.min(1, (before + after) / size);
    const center = start + size / 2;
    const centerOutside = center < boundaryStart || center > boundaryEnd;
    if (outsidePx < minOutsidePx || (!centerOutside && outsideRatio < minOutsideRatio)) continue;
    const candidate = {
      axis,
      side: before >= after ? "start" : "end",
      overflowPx: outsidePx,
    };
    if (!strongest || candidate.overflowPx > strongest.overflowPx) strongest = candidate;
  }
  return strongest;
}

// Tiny document deltas are cosmetic. A page failure becomes reportable only when meaningful
// content materially escapes the usable viewport; callers establish that content evidence from
// actual visible element bounds.
export function isMaterialPageOverflow({ overflowPx, viewportWidth, hasEscapedContent }) {
  const overflow = Number(overflowPx);
  const width = Number(viewportWidth);
  const materialThreshold = Math.max(24, Number.isFinite(width) ? width * 0.05 : 24);
  return Boolean(hasEscapedContent) && Number.isFinite(overflow) && overflow >= materialThreshold;
}

export function findStableLayoutFindings(first, second) {
  const key = (finding) => `${finding.kind}:${finding.selector}:${finding.axis || ""}`;
  const firstKeys = new Set(
    (Array.isArray(first) ? first : []).filter((finding) => finding?.severity === "error").map(key),
  );
  return (Array.isArray(second) ? second : []).filter(
    (finding) => finding?.severity === "error" && firstKeys.has(key(finding)),
  );
}

export function isNearTotalOcclusion({ occludedSamples, totalSamples, minSamples = 5, minRatio = 0.9 }) {
  const occluded = Number(occludedSamples);
  const total = Number(totalSamples);
  return Number.isFinite(occluded) && Number.isFinite(total) && total >= minSamples && occluded / total >= minRatio;
}

// Scroll geometry for the layout audit. `levels` are the boxes around some content, innermost
// first and ending with the window: each is the window rows it shows (`top` to `bottom`) and how
// far it can still scroll toward its start (`up`, moving its content down) and its end (`down`),
// all in window pixels. Scrolling a box moves everything inside it, including inner boxes. A box
// with `clipsY: false` clips only sideways, so it never bounds where the content shows vertically.

// A fixed or sticky cover hides a line only if no scroll position shows the whole line inside
// every box and clear of the cover. The first `moving` levels scroll the line without moving the
// cover (all of them, the default, for a cover fixed to the window); the rest move both together,
// so they only decide where the line can still be seen. Input that is not a number proves nothing,
// so it fails open like the rest of the audit.
export function canScrollClearOfPinned({ top, bottom, levels, moving = Infinity, cover, epsilon = 1 }) {
  const height = Number(bottom) - Number(top);
  const all = levels || [];
  // Where the line's top can sit against the cover.
  let minTop = Number(top);
  let maxTop = minTop;
  for (const level of all.slice(0, moving)) {
    minTop -= Math.max(0, Number(level.down));
    maxTop += Math.max(0, Number(level.up));
    if (level.clipsY !== false) {
      minTop = Math.max(minTop, Number(level.top));
      maxTop = Math.min(maxTop, Number(level.bottom) - height);
    }
    if (minTop > maxTop + epsilon) return false;
  }
  // Where the outer boxes can still show it, worked from the window inward.
  let outerTop = -Infinity;
  let outerBottom = Infinity;
  for (const level of all.slice(moving).reverse()) {
    if (level.clipsY !== false) {
      outerTop = Math.max(outerTop, Number(level.top));
      outerBottom = Math.min(outerBottom, Number(level.bottom) - height);
    }
    if (outerTop > outerBottom + epsilon) return false;
    outerTop -= Math.max(0, Number(level.up));
    outerBottom += Math.max(0, Number(level.down));
  }
  minTop = Math.max(minTop, outerTop);
  maxTop = Math.min(maxTop, outerBottom);
  const values = [height, minTop, maxTop, Number(cover?.top), Number(cover?.bottom)];
  if (!values.every(Number.isFinite)) return true;
  return minTop <= maxTop + epsilon && (minTop + height <= cover.top + epsilon || maxTop >= cover.bottom - epsilon);
}

// The part of a line that can ever show. A box that clips without scrolling cuts the line for
// good, but only up to the first box that scrolls: a scroller's edge, the window's edge and any
// clipping box outside them only hide the rest until the reader scrolls.
export function permanentlyShownSpan({ top, bottom, levels }) {
  let shownTop = Number(top);
  let shownBottom = Number(bottom);
  for (const level of levels || []) {
    if (level.scrolls !== false) break;
    if (level.clipsY === false) continue;
    shownTop = Math.max(shownTop, Number(level.top));
    shownBottom = Math.min(shownBottom, Number(level.bottom));
  }
  return { top: shownTop, bottom: shownBottom };
}

// The window rows, in where they are now, that scrolling can bring into view through every box.
// Content outside it can never be shown, and a box with no height shows nothing at all.
export function reachableScrollSpan(levels) {
  let top = -Infinity;
  let bottom = Infinity;
  for (const level of [...(levels || [])].reverse()) {
    top = Math.max(top, Number(level.top));
    bottom = Math.min(bottom, Number(level.bottom));
    if (!(bottom - top >= 1)) return { top, bottom: top };
    top -= Math.max(0, Number(level.up));
    bottom += Math.max(0, Number(level.down));
  }
  return { top, bottom };
}

/**
 * Whether a picked/dropped/pasted file is within the client-side byte limit, and
 * the message to show if not. Returns "" when the file is acceptable.
 *
 * @param {number} size the file's byte length (`File.size`)
 * @param {number} maxBytes the limit; <= 0 or non-finite means "no client limit"
 * @returns {string} "" if acceptable, else a human-readable error
 */
export function attachmentSizeError(size, maxBytes) {
  const cap = Number(maxBytes);
  if (!Number.isFinite(cap) || cap <= 0) return "";
  const n = Number(size);
  if (!Number.isFinite(n) || n <= cap) return "";
  // Inlined formatter: a serialized SDK helper may reference only its own args and
  // browser globals, never a non-exported sibling.
  const limit = cap >= 1024 * 1024 ? Math.round(cap / (1024 * 1024)) + " MB" : Math.round(cap / 1024) + " KB";
  return "Image is larger than the " + limit + " limit";
}

/**
 * Decide the fate of a whole batch of picked/dropped files in ONE pass, so the card
 * can apply them and render once instead of re-rendering the entire chip DOM per file
 * (O(N²) on a large multi-drop, D7). Each decision is `skip` (wrong mime), `error`
 * (over the size limit, with the message), `cap` (would exceed the per-prompt count),
 * or `accept` (carry the file forward to upload). The count cap is honored ACROSS the
 * batch, not reset per file.
 *
 * @param {ArrayLike<any>} files
 * @param {{ currentCount?: number, maxCount?: number, maxBytes?: number, accepted?: Record<string, boolean> }} options
 * @returns {Array<{ kind: string, file?: any, error?: string }>}
 */
export function classifyAttachmentBatch(files, options = {}) {
  const { currentCount = 0, maxCount = Infinity, maxBytes = 0, accepted = {} } = options;
  const decisions = [];
  let count = currentCount;
  for (const file of Array.from(files || [])) {
    if (!file || !accepted[file.type]) {
      decisions.push({ kind: "skip" });
      continue;
    }
    const error = attachmentSizeError(file.size, maxBytes);
    if (error) {
      decisions.push({ kind: "error", error });
      continue;
    }
    if (count >= maxCount) {
      decisions.push({ kind: "cap" });
      continue;
    }
    count += 1;
    decisions.push({ kind: "accept", file });
  }
  return decisions;
}

/**
 * Split a drop/paste into the images the card can attach and the names of the
 * files it cannot.
 *
 * Both halves are always reported. A mixed drop (a screenshot alongside a PDF)
 * used to accept the images and say nothing about the rest, because the
 * unsupported branch only ran when NO image was found - so the companion files
 * vanished with no feedback. The card attaches what it can and raises a visible
 * error chip for each file it cannot, rather than silently dropping either half.
 *
 * @param {{ files?: ArrayLike<any>, items?: ArrayLike<any> }|null|undefined} dataTransfer
 * @param {Record<string, boolean>} acceptedMime
 * @returns {{ images: any[], unsupported: string[] }}
 */
export function partitionDroppedFiles(dataTransfer, acceptedMime) {
  const accepted = acceptedMime || {};
  const images = [];
  const unsupported = [];
  if (!dataTransfer) return { images, unsupported };
  const files = Array.from(dataTransfer.files || []).filter(Boolean);
  for (const file of files) {
    if (accepted[file.type]) images.push(file);
    else unsupported.push(file.name || "file");
  }
  if (!files.length) {
    // Pasted screenshots arrive as items, not files, in some browsers.
    for (const item of Array.from(dataTransfer.items || [])) {
      if (!item || item.kind !== "file") continue;
      if (accepted[item.type]) {
        const file = item.getAsFile();
        if (file) images.push(file);
      } else {
        unsupported.push("file");
      }
    }
  }
  return { images, unsupported };
}

/**
 * Build the accepted-image lookups the annotation card needs from the server's
 * `ACCEPTED_IMAGE_MIME` list, threaded in by `createSdkJs`.
 *
 * The card's paste/drop filter and its file picker's `accept` attribute both come
 * from the returned value, so no surface can offer a format another one refuses.
 * The literal is only the unwired fallback (a direct `createArtifactSdk` call in a
 * unit test), matching how the count and byte caps behave.
 *
 * @param {string[]|null|undefined} list
 * @returns {{ mimes: string[], accepted: Record<string, boolean>, accept: string }}
 */
export function acceptedImageTypes(list) {
  const named = (Array.isArray(list) ? list : []).map(String).filter(Boolean);
  const mimes = named.length ? named : ["image/png", "image/jpeg", "image/webp"];
  /** @type {Record<string, boolean>} */
  const accepted = {};
  for (const mime of mimes) accepted[mime] = true;
  return { mimes, accepted, accept: mimes.join(",") };
}

/**
 * Split a paste over the annotation textarea into the images it can attach and
 * whether the browser's own text paste must be preserved.
 *
 * A screenshot pasted alone should not also drop its (usually empty or
 * placeholder) text into the textarea, so that paste is consumed. A paste that
 * carries real text alongside an image is a mixed paste: the image attaches AND
 * the text must still land, so the default is left intact.
 *
 * Placeholder text includes the pasted files' own names: Finder/Explorer file
 * copies put the file's name or full path in text/plain, and keeping it would
 * silently paste a filesystem path beside the attached image. Text is kept
 * only when at least one line is not a pasted image's name or path.
 *
 * @param {{ files?: ArrayLike<any>, items?: ArrayLike<any>, getData?: (type: string) => string }|null|undefined} clipboardData
 * @param {Record<string, boolean>} acceptedMime
 * @returns {{ images: any[], keepTextPaste: boolean }}
 */
export function planClipboardPaste(clipboardData, acceptedMime) {
  const { images } = partitionDroppedFiles(clipboardData, acceptedMime);
  const text = clipboardData && clipboardData.getData ? clipboardData.getData("text/plain") : "";
  const lines = String(text)
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter(Boolean);
  const names = images.map((file) => String((file && file.name) || "")).filter(Boolean);
  const keepTextPaste =
    lines.length > 0 &&
    !(
      names.length > 0 &&
      lines.every((line) =>
        names.some((name) => line === name || line.endsWith("/" + name) || line.endsWith("\\" + name)),
      )
    );
  return { images, keepTextPaste };
}

/**
 * Decide whether an incoming `lavish:attachmentResult` may be applied to this
 * document's chips. Two independent conditions, both required:
 *
 * 1. It came from the chrome (`event.source === parent`). The SDK's listener is on
 *    `window`, so without this the artifact can post to ITSELF and hand its own
 *    chips any server id - the upload mediation the chrome performs is bypassed.
 * 2. It carries THIS document's upload nonce. Chip ids (`att-1`, `att-2`, ...)
 *    restart on every document load, so a result still in flight across an iframe
 *    reload would otherwise match a brand-new chip by id alone and mark it ready
 *    with the previous document's image. The nonce is minted per document, so a
 *    pre-reload result can never match.
 *
 * The nonce is compared by exact string identity - no coercion, no truthiness -
 * so a hostile `{nonce: true}` or `{nonce: [realNonce]}` cannot pass.
 *
 * @param {{ source?: unknown, data?: { nonce?: unknown } }} event the message event
 * @param {{ parentWindow?: unknown, nonce?: string }} context this document's upload identity
 * @returns {boolean}
 */
export function isTrustedAttachmentResult(event, context = {}) {
  if (!event || !context.parentWindow || event.source !== context.parentWindow) return false;
  const expected = context.nonce;
  if (typeof expected !== "string" || !expected) return false;
  const actual = (event.data || {}).nonce;
  return typeof actual === "string" && actual === expected;
}

/**
 * @param {{ itemCount?: number, maxCount?: number, capRejected?: boolean, queueBlocked?: boolean, hasPending?: boolean, hasErrors?: boolean }} [state]
 * @returns {string}
 */
export function deriveAttachmentNoticeState(state = {}) {
  const itemCount = Number(state.itemCount) || 0;
  const maxCount = Number(state.maxCount) || 0;
  if (state.queueBlocked && state.hasPending) return "Waiting for an image to finish uploading…";
  if (state.queueBlocked && state.hasErrors) return "An image couldn't be attached. Retry or remove it before queuing.";
  if (state.capRejected && maxCount > 0 && itemCount >= maxCount)
    return "You can attach up to " + maxCount + " image" + (maxCount === 1 ? "" : "s") + ".";
  return "";
}

/**
 * @param {*} deriveQueueKey
 * @param {*} [isNativeInteractive]
 * @param {*} [mermaid]
 * @param {number} [artifactRevision]
 * @param {string} [artifactLoadToken]
 * @param {string} [sessionKey]
 * @param {{ maxAttachmentCount?: number, maxAttachmentBytes?: number, acceptedImageMime?: string[] }} [options]
 */
export function createArtifactSdk(
  deriveQueueKey,
  isNativeInteractive = isNativeInteractiveControl,
  mermaid = mermaidHelpers,
  artifactRevision = 0,
  artifactLoadToken = "",
  sessionKey = "",
  options = {},
) {
  const { isMermaidSvg, mermaidNodeFrom, mermaidNodeElement } = mermaid;
  function postArtifactMessage(type, payload = {}) {
    parent.postMessage({ type, ...payload, artifact_load_token: String(artifactLoadToken || "") }, "*");
  }
  // Only an explicit "off" declaration on the root opts out; absent or unknown
  // values keep the artifact annotatable by default.
  const initialAnnotationMode = document.documentElement.getAttribute("data-lavish-annotate") !== "off";
  let annotationMode = initialAnnotationMode;
  let hovered = null;
  let selected = null;
  let ignoreNextClick = false;
  // Selectors the chrome reports as carrying a queued note. A click on one opens that note in the
  // chrome's panel instead of a fresh card; the note's words never enter this document.
  let queuedAnchorSelectors = new Set();
  let shadow = null;
  let counter = 0;
  const ids = new WeakMap();

  // Image attachments for the open annotation card. These are UX guides only - the
  // server re-validates size and enforces the per-prompt count/byte caps at queue
  // time (see attachment-store.js), rejecting the entire send batch on a mismatch
  // so the chrome can preserve the queue and surface the correction to the user.
  // The count cap mirrors the server's HILIGHT_MAX_ATTACHMENTS_PER_PROMPT, passed
  // in via createSdkJs (W1); the literal 4 is only the fallback when the SDK runs
  // without that wiring (e.g. a unit-test call to createArtifactSdk).
  const ATTACHMENT_MAX_COUNT =
    Number.isFinite(options.maxAttachmentCount) && options.maxAttachmentCount > 0 ? options.maxAttachmentCount : 4;
  // The per-image byte limit, threaded from the server via createSdkJs. 0 means "no
  // client-side gate" (the server still enforces its own cap); it is the fallback
  // when the SDK runs unwired, e.g. a direct createArtifactSdk unit call. Checking
  // it in add() BEFORE reading the file is what stops a multi-GB drop from being
  // allocated and structured-cloned into the chrome ahead of any rejection.
  const ATTACHMENT_MAX_BYTES =
    Number.isFinite(options.maxAttachmentBytes) && options.maxAttachmentBytes > 0 ? options.maxAttachmentBytes : 0;
  const ATTACHMENT_IMAGE_TYPES = acceptedImageTypes(options.acceptedImageMime);
  const ATTACHMENT_ACCEPTED_MIME = ATTACHMENT_IMAGE_TYPES.accepted;
  // Minted once per document load and stamped on every upload, so a result the
  // chrome posts back can be tied to the exact document that asked for it. Chip
  // ids restart at att-1 on each load, so they cannot do this on their own: an
  // upload still in flight across a live-reload would otherwise land on a new
  // document's first chip. `randomUUID` needs a secure context, which the
  // sandboxed artifact frame is not guaranteed to be, hence the fallback - this
  // value only has to be unique per document, never unguessable.
  const ATTACHMENT_NONCE =
    typeof crypto !== "undefined" && crypto.randomUUID
      ? crypto.randomUUID()
      : "n" + Math.random().toString(36).slice(2) + Date.now().toString(36);
  let attachmentLocalCounter = 0;
  // The controller for the currently open card, so upload results routed from the
  // chrome reach the right chips. Only one card is ever open at a time.
  let activeAttachments = null;

  // A clean, self-contained close glyph: the SVG path is inlined directly (no
  // <use>/sprite/symbol/CSS-mask reference), so it paints inside the sandboxed
  // annotation-card iframe where any external symbol reference would resolve to
  // nothing. The X sits inside a 14-unit viewBox with even margins so it is
  // optically centered in the round button.
  const REMOVE_ICON =
    '<svg width="14" height="14" viewBox="0 0 14 14" fill="none" aria-hidden="true"><path d="M3.5 3.5l7 7M10.5 3.5l-7 7" stroke="currentColor" stroke-width="1.5" stroke-linecap="round"/></svg>';

  function attachmentChipHtml(item, index) {
    const name = escapeAnnotationText(item.name || "image");
    const thumb = item.url
      ? '<img class="lavish-attachment-thumb" src="' + escapeAnnotationText(item.url) + '" alt="">'
      : '<span class="lavish-attachment-thumb lavish-attachment-thumb-empty" aria-hidden="true"></span>';
    let status = "";
    if (item.status === "uploading") status = '<span class="lavish-attachment-status">Uploading…</span>';
    else if (item.status === "error")
      status =
        '<span class="lavish-attachment-status lavish-attachment-status-error">' +
        escapeAnnotationText(item.error || "Upload failed") +
        "</span>";
    // Only a real (retryable) upload gets a Retry button; a rejected non-image has no file.
    const retry =
      item.status === "error" && item.file
        ? '<button type="button" class="lavish-attachment-retry" data-attachment-retry="' + index + '">Retry</button>'
        : "";
    return (
      '<div class="lavish-attachment-chip' +
      (item.status === "error" ? " is-error" : "") +
      '">' +
      thumb +
      '<span class="lavish-attachment-body"><span class="lavish-attachment-name" title="' +
      name +
      '">' +
      name +
      "</span>" +
      status +
      "</span>" +
      retry +
      '<button type="button" class="lavish-attachment-remove" data-attachment-remove="' +
      index +
      '" aria-label="Remove image" title="Remove">' +
      REMOVE_ICON +
      "</button></div>"
    );
  }

  // Per-card image attachment state. Captures files, renders chips, drives uploads
  // through the chrome (which owns the same-origin server round trip), and reports
  // which uploads are ready to ride along with the queued prompt.
  /**
   * @param {HTMLElement} listEl
   * @param {{ notify?: (message: string) => void, onLayout?: () => void }} [config]
   */
  function makeAttachmentsController(listEl, { notify = () => {}, onLayout = () => {} } = {}) {
    const items = [];
    let capRejected = false;
    let queueBlocked = false;

    function render() {
      if (items.length < ATTACHMENT_MAX_COUNT) capRejected = false;
      if (!hasPending() && !hasErrors()) queueBlocked = false;
      notify(
        deriveAttachmentNoticeState({
          itemCount: items.length,
          maxCount: ATTACHMENT_MAX_COUNT,
          capRejected,
          queueBlocked,
          hasPending: hasPending(),
          hasErrors: hasErrors(),
        }),
      );
      listEl.innerHTML = items.map((item, index) => attachmentChipHtml(item, index)).join("");
      listEl.hidden = items.length === 0;
      for (const button of listEl.querySelectorAll("[data-attachment-remove]")) {
        button.addEventListener("click", () => removeAt(Number(button.getAttribute("data-attachment-remove"))));
      }
      for (const button of listEl.querySelectorAll("[data-attachment-retry]")) {
        button.addEventListener("click", () => retryAt(Number(button.getAttribute("data-attachment-retry"))));
      }
      // Chip rows change the card's height, so let the card re-clamp itself back
      // inside the viewport (W3) - otherwise a grown card can push Queue/Cancel off
      // the bottom of the frame.
      onLayout();
    }

    function upload(item) {
      item.status = "uploading";
      item.error = "";
      render();
      item.file
        .arrayBuffer()
        .then((bytes) => {
          if (!items.includes(item)) return;
          // Route through postArtifactMessage so the message carries the current
          // artifact_load_token - the chrome drops any artifact message without it
          // before the upload handler ever runs.
          postArtifactMessage("lavish:uploadAttachment", {
            nonce: ATTACHMENT_NONCE,
            localId: item.localId,
            name: item.name,
            mime: item.mime,
            bytes,
          });
        })
        .catch(() => {
          if (!items.includes(item)) return;
          item.status = "error";
          item.error = "Could not read image";
          render();
        });
    }

    // Append the chips for a whole batch, then render ONCE and start the uploads. The
    // per-file decision (mime / size / count cap) is made by classifyAttachmentBatch;
    // this only materializes chips + object URLs. A size error becomes a dismissible
    // chip (the oversized file is never read - see round-7 (a)); a cap rejection sets
    // the notice; accepted files upload. Uploads are count-capped (<= ATTACHMENT_MAX_COUNT),
    // so the render-per-upload they trigger is bounded, not O(N).
    function addFiles(fileList) {
      const files = [...(fileList || [])];
      const decisions = classifyAttachmentBatch(files, {
        currentCount: items.length,
        maxCount: ATTACHMENT_MAX_COUNT,
        maxBytes: ATTACHMENT_MAX_BYTES,
        accepted: ATTACHMENT_ACCEPTED_MIME,
      });
      const toUpload = [];
      let added = false;
      for (const decision of decisions) {
        if (decision.kind === "cap") {
          capRejected = true;
        } else if (decision.kind === "error") {
          items.push({
            localId: "att-" + ++attachmentLocalCounter,
            file: null,
            name: decision.file?.name || "image",
            mime: "",
            status: "error",
            id: "",
            error: decision.error,
            url: "",
          });
        } else if (decision.kind === "accept") {
          const item = {
            localId: "att-" + ++attachmentLocalCounter,
            file: decision.file,
            name: decision.file.name || "image",
            mime: decision.file.type,
            status: "uploading",
            id: "",
            error: "",
            url: URL.createObjectURL(decision.file),
          };
          items.push(item);
          toUpload.push(item);
          added = true;
        }
      }
      render();
      for (const item of toUpload) upload(item);
      return added;
    }

    function removeAt(index) {
      const item = items[index];
      if (!item) return;
      if (item.url) URL.revokeObjectURL(item.url);
      items.splice(index, 1);
      render();
    }

    function retryAt(index) {
      if (items[index] && items[index].file) upload(items[index]);
    }

    // Surface dropped non-images as dismissible UNSUPPORTED_TYPE error chips (no file,
    // so no thumbnail and no retry) instead of letting the browser open them. Batched:
    // a mixed drop of many unsupported files pushes all chips, then renders ONCE, so N
    // rejections cost one DOM rebuild rather than N (D7).
    function rejectUnsupportedBatch(names) {
      for (const name of names || []) {
        items.push({
          localId: "att-" + ++attachmentLocalCounter,
          file: null,
          name: name || "file",
          mime: "",
          status: "error",
          id: "",
          error: "UNSUPPORTED_TYPE",
          url: "",
        });
      }
      render();
    }

    function rejectUnsupported(name) {
      rejectUnsupportedBatch([name]);
    }

    function handleResult(localId, ok, id, error) {
      const item = items.find((entry) => entry.localId === localId);
      if (item) {
        if (ok && id) {
          item.status = "ready";
          item.id = String(id);
          item.error = "";
        } else {
          item.status = "error";
          item.error = String(error || "Upload failed");
        }
        render();
      }
    }

    function collectReady() {
      return items
        .filter((item) => item.status === "ready" && item.id)
        .map((item) => ({ id: item.id, name: item.name }));
    }

    function hasReady() {
      return items.some((item) => item.status === "ready" && item.id);
    }

    // Any chip still mid-flight. Queuing while one is uploading would silently drop
    // it (collectReady excludes it, and closeCard destroys the controller), so the
    // send path gates on this (R2.4).
    function hasPending() {
      return items.some((item) => item.status === "uploading");
    }

    // Any chip in the error state - a failed upload (retryable) or a rejected
    // non-image. collectReady drops these and closeCard destroys the card, so queuing
    // while one is present would silently discard the failed attachment along with its
    // retry/remove UI; the send path gates on this and keeps the card open (W2).
    function hasErrors() {
      return items.some((item) => item.status === "error");
    }

    function setQueueBlocked(value) {
      queueBlocked = Boolean(value);
      render();
    }

    function destroy() {
      for (const item of items) if (item.url) URL.revokeObjectURL(item.url);
      items.length = 0;
    }

    render();
    return {
      addFiles,
      rejectUnsupported,
      rejectUnsupportedBatch,
      handleResult,
      collectReady,
      hasReady,
      hasPending,
      hasErrors,
      setQueueBlocked,
      destroy,
    };
  }

  function uid(el) {
    if (!ids.has(el)) ids.set(el, String(++counter));
    return ids.get(el);
  }

  function escapeAnnotationText(value) {
    return String(value).replace(
      /[&<>"']/g,
      (char) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[char],
    );
  }

  function selector(el) {
    return uniqueElementSelector(el, document);
  }

  // `table` is opt-in because resolving a cell's row and column walks the whole table, while
  // `snapshot()` calls this for every element in the document and reads only uid/tag/text.
  function context(el, { table = false } = {}) {
    const base = {
      uid: uid(el),
      selector: selector(el),
      tag: (el.tagName || "").toLowerCase(),
      text: (el.innerText || el.textContent || "").trim().replace(/\s+/g, " ").slice(0, 240),
    };

    // Semantic table coordinates are extra context, never a replacement identity: the highlight
    // outlines the element the reviewer clicked, so its selector, tag, and text must keep
    // describing that exact element rather than being coarsened up to the enclosing cell.
    const tableTarget = table ? tableCellTarget(el, selector) : null;
    if (tableTarget) base.target = tableTarget;

    const mermaidNode = mermaidNodeFrom(el, selector);
    if (mermaidNode) {
      base.tag = "mermaid-node";
      base.text = mermaidNode.label || base.text;
      base.target = mermaidNode;
    }

    return base;
  }

  // Hover and click must outline the exact element they annotate. Clicking inside
  // a Mermaid diagram annotates the whole <g> node, so resolve a raw event target
  // up to that node before highlighting; every other element annotates itself.
  function annotationTargetEl(el) {
    return mermaidNodeElement(el) || el;
  }

  // ---------------------------------------------------------------------------
  // Mermaid diagram enhancement: pan/zoom in explore mode, freeze in annotate
  // mode. All of this operates on the rendered SVG only; the saved artifact is
  // never modified, so a diagram still renders identically when opened directly.
  // Node identity/label extraction lives in the injected `mermaid` helpers so it
  // can be unit tested and shared with the server-side target validator.
  // ---------------------------------------------------------------------------

  const mermaidViewports = new WeakMap();

  function findMermaidSvgs() {
    const svgs = new Set();
    for (const svg of document.querySelectorAll("svg")) {
      if (isMermaidSvg(svg)) svgs.add(svg);
    }
    return [...svgs];
  }

  // A minimal, dependency-free viewBox-based pan/zoom. Kept small on purpose:
  // "nodes only" annotation plus freeze-on-annotate means we do not need
  // momentum, gestures, or a full pan/zoom library here. svg-pan-zoom is a
  // documented drop-in upgrade if richer interaction is wanted later.
  function createViewport(svg) {
    const bbox = svg.getBBox ? safeBBox(svg) : null;
    const initial = readViewBox(svg) || (bbox ? { x: bbox.x, y: bbox.y, w: bbox.width, h: bbox.height } : null);
    if (!initial) return null;
    svg.setAttribute("viewBox", `${initial.x} ${initial.y} ${initial.w} ${initial.h}`);

    const view = { ...initial };
    let frozen = false;
    let panning = null;

    function apply() {
      svg.setAttribute("viewBox", `${view.x} ${view.y} ${view.w} ${view.h}`);
    }
    function reset() {
      Object.assign(view, initial);
      apply();
    }
    function zoomAt(clientX, clientY, factor) {
      const rect = svg.getBoundingClientRect();
      if (!rect.width || !rect.height) return;
      const px = (clientX - rect.left) / rect.width;
      const py = (clientY - rect.top) / rect.height;
      const fx = view.x + view.w * px;
      const fy = view.y + view.h * py;
      const next = Math.min(Math.max(view.w * factor, initial.w / 40), initial.w * 8);
      const scale = next / view.w;
      view.w = next;
      view.h *= scale;
      view.x = fx - (fx - view.x) * scale;
      view.y = fy - (fy - view.y) * scale;
      apply();
    }

    function onWheel(event) {
      if (frozen) return;
      event.preventDefault();
      zoomAt(event.clientX, event.clientY, event.deltaY > 0 ? 1.15 : 1 / 1.15);
    }
    function onPointerDown(event) {
      if (frozen || event.button !== 0) return;
      panning = { x: event.clientX, y: event.clientY, vx: view.x, vy: view.y };
      svg.setPointerCapture?.(event.pointerId);
      svg.style.cursor = "grabbing";
    }
    function onPointerMove(event) {
      if (!panning) return;
      const rect = svg.getBoundingClientRect();
      if (!rect.width || !rect.height) return;
      view.x = panning.vx - ((event.clientX - panning.x) / rect.width) * view.w;
      view.y = panning.vy - ((event.clientY - panning.y) / rect.height) * view.h;
      apply();
    }
    function onPointerUp(event) {
      panning = null;
      svg.releasePointerCapture?.(event.pointerId);
      svg.style.cursor = frozen ? "" : "grab";
    }

    svg.addEventListener("wheel", onWheel, { passive: false });
    svg.addEventListener("pointerdown", onPointerDown);
    svg.addEventListener("pointermove", onPointerMove);
    svg.addEventListener("pointerup", onPointerUp);
    svg.addEventListener("pointercancel", onPointerUp);

    function setFrozen(next) {
      frozen = !!next;
      panning = null;
      svg.style.cursor = frozen ? "" : "grab";
      svg.style.touchAction = frozen ? "" : "none";
    }
    setFrozen(false);

    return { reset, setFrozen };
  }

  function safeBBox(svg) {
    try {
      return svg.getBBox();
    } catch {
      return null;
    }
  }

  function readViewBox(svg) {
    const raw = svg.getAttribute?.("viewBox");
    if (!raw) return null;
    const parts = raw
      .trim()
      .split(/[\s,]+/)
      .map(Number);
    if (parts.length !== 4 || parts.some((n) => !Number.isFinite(n))) return null;
    return { x: parts[0], y: parts[1], w: parts[2], h: parts[3] };
  }

  // Inline whiteboard embedding. Each rendered diagram inside a `.mermaid`
  // container is replaced, at view time only, by a nested sandboxed iframe
  // hosting the Excalidraw whiteboard frame - the artifact file keeps its
  // Mermaid source and still renders plain diagrams when opened standalone or
  // exported. The index of the container among `.mermaid` elements in document
  // order is the diagram's identity; the server recovers the matching source
  // from the artifact file. This SDK owns their lifecycle during fullscreen
  // transitions.
  const whiteboardEmbeds = new Map(); // container -> { iframe, index }

  function mermaidContainerIndex(container) {
    return [...document.querySelectorAll(".mermaid")].indexOf(container);
  }

  function whiteboardEmbedHeightPx(svgRect) {
    const headerPx = 96;
    const min = 360;
    const max = Math.max(min, Math.round((window.innerHeight || 800) * 0.8));
    return Math.max(min, Math.min(Math.round(svgRect.height) + headerPx, max));
  }

  function embedWhiteboard(svg) {
    const container = svg.closest(".mermaid");
    if (!container) return;
    const existing = whiteboardEmbeds.get(container);
    if (existing && existing.iframe.isConnected) {
      existing.index = mermaidContainerIndex(container);
      return;
    }
    const index = mermaidContainerIndex(container);
    if (index < 0) return;
    const rect = svg.getBoundingClientRect();
    // Mermaid renders asynchronously; a zero-ish rect means this svg has not
    // been laid out yet. Skip it and retry shortly - layout completion does
    // not necessarily mutate the DOM again, so the observer alone is not a
    // guaranteed wake-up.
    if (rect.height < 40) {
      window.setTimeout(scheduleMermaidEnhance, 150);
      return;
    }
    const iframe = document.createElement("iframe");
    iframe.setAttribute("data-lavish-ui", "whiteboard-inline");
    iframe.setAttribute("title", "Excalidraw whiteboard");
    // Stricter than (and independent of) this artifact frame's own sandbox.
    iframe.setAttribute("sandbox", "allow-scripts allow-popups");
    iframe.src = whiteboardFrameSrc({ index, diagramId: svg.id || "" });
    iframe.style.cssText =
      `display:block;width:100%;height:${whiteboardEmbedHeightPx(rect)}px;border:1px solid rgba(128,128,128,.35);` +
      "border-radius:12px;background:transparent";
    // The design snippet re-renders Mermaid inside the container on theme
    // changes, so the frame lives as a sibling: re-renders stay harmless
    // inside the hidden container instead of destroying the editor.
    container.style.display = "none";
    container.insertAdjacentElement("afterend", iframe);
    whiteboardEmbeds.set(container, { iframe, index, diagramId: svg.id || "" });
  }

  function whiteboardEmbedEntries() {
    return [...whiteboardEmbeds.values()].filter((entry) => entry.iframe.isConnected);
  }

  function whiteboardEntryByIndex(index) {
    return whiteboardEmbedEntries().find((entry) => entry.index === Number(index)) || null;
  }

  function whiteboardFrameSrc(entry) {
    const params = new URLSearchParams({
      diagramIndex: String(entry.index),
      diagramId: String(entry.diagramId || ""),
      // The frame's channel token is bound to this session, so the frame page
      // must be told which session it belongs to.
      key: String(sessionKey || ""),
    });
    return `/whiteboard-frame?${params}`;
  }

  window.addEventListener("message", (event) => {
    if (event.source !== parent) return;
    const msg = event.data || {};
    // While the chrome overlay edits a diagram fullscreen, its inline frame is
    // parked on about:blank so two editors never autosave the same sidecar;
    // resume reboots the frame, which re-inits from the latest saved scene.
    if (msg.type === "lavish:suspendWhiteboard") {
      const target = whiteboardEntryByIndex(msg.diagramIndex);
      if (target) target.iframe.src = "about:blank";
    }
    if (msg.type === "lavish:resumeWhiteboard") {
      const target = whiteboardEntryByIndex(msg.diagramIndex);
      if (target) target.iframe.src = whiteboardFrameSrc(target);
    }
    if (msg.type === "lavish:requestLayoutDiagnostics") scheduleLayoutAudit(true);
    if (msg.type === "lavish:artifactShown") {
      artifactShown = true;
      postToBoard({ type: "hilight-board:shown" });
    }
  });

  // Board canvas. A board file (`[data-hilight-board]` holding `[data-card]`
  // sections) is shown, at view time only, as an Excalidraw canvas: the SDK
  // hides the board element and covers the page with one sandboxed whiteboard
  // frame (diagramIndex 999, BOARD_SCENE_INDEX in src/board-core.js) that the
  // chrome authenticates and feeds like any inline whiteboard. The file is
  // untouched and still reads as a plain page without Hilight.
  //
  // Cards stay real elements of this document, so comments anchor on them
  // with ordinary selectors. The frame reports where each card is on screen,
  // and those rects stand in for the hidden elements' own boxes in thread
  // layout and the annotation card.
  /** @type {{ root: Element, iframe: HTMLIFrameElement, ids: Map<Element, string>, rects: Map<string, number[]>, lastThreads: string, live: boolean } | null} */
  let board = null;
  // Set once the chrome has taken its layout gate off this document. The board frame may start
  // listening after that message, so its first geometry gets it again.
  let artifactShown = false;
  /** @type {Set<() => void>} */
  const boardLiveWaiters = new Set();

  function waitForBoardLive(maxMs) {
    if (!board || board.live) return Promise.resolve();
    return new Promise((resolve) => {
      const done = () => {
        window.clearTimeout(timer);
        boardLiveWaiters.delete(done);
        resolve(undefined);
      };
      const timer = window.setTimeout(done, maxMs);
      boardLiveWaiters.add(done);
    });
  }

  // Mirrors parseBoardHtml's card and id rules (src/board-source.js): a card
  // is any <section> or [data-card] inside the board; its id is the id
  // attribute, else card-<n> in document order for a missing or repeated id.
  function boardCardIds(root) {
    const ids = new Map();
    const used = new Set();
    let generated = 0;
    for (const node of root.querySelectorAll("section, [data-card]")) {
      let id = (node.getAttribute("id") || "").trim();
      if (!id || used.has(id)) {
        do id = "card-" + ++generated;
        while (used.has(id));
      }
      used.add(id);
      ids.set(node, id);
    }
    return ids;
  }

  function mountBoard() {
    if (board) return;
    const root = document.querySelector("[data-hilight-board]");
    if (!root) return;
    const iframe = document.createElement("iframe");
    iframe.setAttribute("data-lavish-ui", "board");
    iframe.setAttribute("title", "Board canvas");
    iframe.setAttribute("sandbox", "allow-scripts allow-popups");
    iframe.src =
      "/whiteboard-frame?" + new URLSearchParams({ diagramIndex: "999", key: String(sessionKey || ""), board: "1" });
    iframe.style.cssText =
      "position:fixed;inset:0;width:100%;height:100%;margin:0;border:0;z-index:2147483646;background:#efeeea;color-scheme:normal";
    /** @type {HTMLElement} */ (root).style.display = "none";
    document.documentElement.style.overflow = "hidden";
    // A sideways trackpad swipe over the canvas never becomes browser back or forward.
    document.documentElement.style.overscrollBehavior = "none";
    (document.body || document.documentElement).appendChild(iframe);
    board = { root, iframe, ids: boardCardIds(root), rects: new Map(), lastThreads: "", live: false };
  }

  function boardCardOf(el) {
    if (!board || !(el instanceof Element) || !board.root.contains(el)) return null;
    const card = el.closest("section, [data-card]");
    return card && card !== board.root && board.root.contains(card) ? card : null;
  }

  function boardCardId(card) {
    if (!board) return "";
    if (!board.ids.has(card)) board.ids = boardCardIds(board.root);
    return board.ids.get(card) || "";
  }

  function boardCardById(id) {
    if (!board) return null;
    for (const [node, value] of board.ids) if (value === id && node.isConnected) return node;
    return null;
  }

  // The on-screen box of an element, with board cards answered by the canvas.
  function elementRect(el) {
    const card = boardCardOf(el);
    if (!card) return el.getBoundingClientRect();
    const rect = board?.rects.get(boardCardId(card));
    return rect ? new DOMRect(rect[0], rect[1], rect[2], rect[3]) : new DOMRect(0, 0, 0, 0);
  }

  function postToBoard(message) {
    board?.iframe.contentWindow?.postMessage(message, "*");
  }

  function openBoardComment(msg) {
    const id = String(msg.card || "");
    const node = boardCardById(id);
    if (!node) return;
    const c = context(node);
    const title = String(msg.title || "").slice(0, 160);
    if (title) c.text = title;
    c.target = {
      type: "board-card",
      card: id,
      kind: String(msg.kind || "html"),
      title,
      ...(msg.code ? { code: String(msg.code), status: String(msg.status || "") } : {}),
    };
    showAnnotationCard(node, { context: c, rect: elementRect(node) });
  }

  function focusBoardThread(cardId) {
    if (!cardId) return;
    const position = threadPositions.find(
      (entry) => entry.element && boardCardId(boardCardOf(entry.element)) === cardId && entry.rects.length,
    );
    if (position) postArtifactMessage("lavish:focusThread", { id: position.id });
  }

  window.addEventListener("message", (event) => {
    if (!board || event.source !== board.iframe.contentWindow) return;
    const msg = event.data || {};
    if (msg.type === "hilight-board:geometry") {
      const cards = msg.cards && typeof msg.cards === "object" ? msg.cards : {};
      board.rects = new Map(
        Object.entries(cards).filter(
          ([, rect]) => Array.isArray(rect) && rect.length === 4 && rect.every((value) => Number.isFinite(value)),
        ),
      );
      // The first geometry means the canvas is listening: resend the thread counts,
      // which were deduped against messages it posted before it started.
      if (!board.live) {
        board.live = true;
        board.lastThreads = "";
        if (artifactShown) postToBoard({ type: "hilight-board:shown" });
        for (const done of [...boardLiveWaiters]) done();
      }
      scheduleThreadLayout();
    }
    if (msg.type === "hilight-board:comment") openBoardComment(msg);
    if (msg.type === "hilight-board:select") focusBoardThread(String(msg.card || ""));
  });

  function enhanceMermaid() {
    for (const svg of findMermaidSvgs()) {
      if (board && board.root.contains(svg)) continue;
      embedWhiteboard(svg);
      if (mermaidViewports.has(svg)) continue;
      const viewport = createViewport(svg);
      if (viewport) {
        viewport.setFrozen(annotationMode);
        mermaidViewports.set(svg, viewport);
      }
    }
  }

  let mermaidEnhanceScheduled = false;
  function scheduleMermaidEnhance() {
    if (mermaidEnhanceScheduled) return;
    mermaidEnhanceScheduled = true;
    const run = () => {
      mermaidEnhanceScheduled = false;
      enhanceMermaid();
    };
    if (typeof window.requestAnimationFrame === "function") window.requestAnimationFrame(run);
    else window.setTimeout(run, 50);
  }

  function setMermaidFrozen(frozen) {
    for (const svg of findMermaidSvgs()) {
      mermaidViewports.get(svg)?.setFrozen(frozen);
    }
  }

  function closestElement(node) {
    if (!node) return document.body;
    if (node.nodeType === 1) return node;
    return node.parentElement || document.body;
  }

  function nodePath(node, root) {
    const path = [];
    let current = node;
    while (current && current !== root) {
      const parentNode = current.parentNode;
      if (!parentNode) break;
      path.unshift([...parentNode.childNodes].indexOf(current));
      current = parentNode;
    }
    return path;
  }

  function rangeBoundary(node, offset) {
    const el = closestElement(node);
    return {
      selector: selector(el),
      path: nodePath(node, el),
      offset: Number(offset) || 0,
    };
  }

  function textSelectionContext(selection) {
    if (!selection || selection.rangeCount === 0) return null;
    return textRangeContext(selection.getRangeAt(0), selection.toString());
  }

  function textRangeContext(range, selectedText = range.toString()) {
    const text = String(selectedText).trim().replace(/\s+/g, " ");
    if (range.collapsed || !text) return null;

    const ancestor = closestElement(range.commonAncestorContainer);
    if (isLavishUi(ancestor) || isLavishAction(ancestor) || isInteractiveControl(ancestor)) return null;

    const commonAncestorSelector = selector(ancestor);
    const target = {
      type: "text-range",
      text,
      selector: commonAncestorSelector,
      commonAncestorSelector,
      start: rangeBoundary(range.startContainer, range.startOffset),
      end: rangeBoundary(range.endContainer, range.endOffset),
    };

    return {
      uid: "",
      selector: commonAncestorSelector,
      tag: "text",
      text: text.slice(0, 240),
      target,
      element: ancestor,
      range: range.cloneRange(),
    };
  }

  function isLavishUi(el) {
    return !!(el && el.closest && el.closest("[data-lavish-ui]"));
  }

  function isLavishAction(el) {
    return !!(el && el.closest && el.closest("[data-lavish-action]"));
  }

  // Native interactive controls (radios, checkboxes, inputs, selects, buttons,
  // labels, disclosure summaries, editable regions, interactive ARIA widgets)
  // should toggle/focus/type natively instead of triggering annotation, just
  // like elements marked with data-lavish-action.
  function isInteractiveControl(el) {
    return isNativeInteractive(el);
  }

  function highlightElement(el) {
    if (!el) return;
    el.style.outline = "var(--lavish-annotate-outline,2px solid #5aa9ff)";
    el.style.outlineOffset = "var(--lavish-annotate-offset,2px)";
  }

  function clearHighlight(el) {
    if (el) el.style.outline = "";
  }

  function clearTextHighlight() {
    if (!shadow) return;
    for (const el of [...shadow.querySelectorAll(".lavish-text-highlight")]) el.remove();
  }

  function highlightTextRange(range) {
    clearTextHighlight();
    const root = ensureShadow();
    for (const rect of [...range.getClientRects()]) {
      if (rect.width <= 0 || rect.height <= 0) continue;
      const mark = document.createElement("div");
      mark.className = "lavish-text-highlight";
      mark.style.left = rect.left + "px";
      mark.style.top = rect.top + "px";
      mark.style.width = rect.width + "px";
      mark.style.height = rect.height + "px";
      root.appendChild(mark);
    }
  }

  function setAnnotationMode(enabled) {
    annotationMode = !!enabled;
    let style = document.getElementById("lavish-cursor-style");
    if (annotationMode && !style) {
      style = document.createElement("style");
      style.id = "lavish-cursor-style";
      style.textContent =
        ":root{--lavish-accent:#5aa9ff;--lavish-annotate-outline:2px solid var(--lavish-accent);--lavish-annotate-offset:2px}*{cursor:default!important}:where(:is([role='button'],[role='checkbox'],[role='combobox'],[role='menuitem'],[role='menuitemcheckbox'],[role='menuitemradio'],[role='option'],[role='radio'],[role='switch'],[role='tab'],[role='treeitem']):not(a[href])),:where(:is([role='button'],[role='checkbox'],[role='combobox'],[role='menuitem'],[role='menuitemcheckbox'],[role='menuitemradio'],[role='option'],[role='radio'],[role='switch'],[role='tab'],[role='treeitem']):not(a[href])) *{cursor:pointer!important}:where(:is([role='button'],[role='checkbox'],[role='combobox'],[role='menuitem'],[role='menuitemcheckbox'],[role='menuitemradio'],[role='option'],[role='radio'],[role='switch'],[role='tab'],[role='treeitem']) a[href]),:where(:is([role='button'],[role='checkbox'],[role='combobox'],[role='menuitem'],[role='menuitemcheckbox'],[role='menuitemradio'],[role='option'],[role='radio'],[role='switch'],[role='tab'],[role='treeitem']) a[href]) *{cursor:default!important}[data-lavish-action],[data-lavish-action] *{cursor:pointer!important}input,textarea,[contenteditable]:not([contenteditable='false']){cursor:text!important}button,select,label,option,input[type='button'],input[type='submit'],input[type='reset'],input[type='checkbox'],input[type='radio'],input[type='file'],input[type='color'],input[type='range'],input[type='image']{cursor:pointer!important}";
      document.head.appendChild(style);
    }
    if (!annotationMode && style) style.remove();
    if (!annotationMode) closeCard();

    // Freeze Mermaid pan/zoom while annotating so nodes sit at stable screen
    // positions and a click resolves cleanly to one node instead of panning.
    setMermaidFrozen(annotationMode);
  }

  function queuePrompt(prompt, options = {}) {
    const originElement = options.element || document.activeElement || document.body;
    /** @type {{ uid: string, prompt: string, selector: string, tag: string, text: string, target?: unknown, attachments?: Array<{ id: string, name?: string }>, _lavishQueueKey?: string }} */
    const item = {
      ...context(originElement),
      prompt: String(prompt || ""),
    };
    const queueKey = typeof deriveQueueKey === "function" ? deriveQueueKey(originElement, options) : "";
    if (queueKey) item._lavishQueueKey = String(queueKey);

    if (options.uid) item.uid = String(options.uid);
    if (options.selector) item.selector = String(options.selector);
    if (options.tag) item.tag = String(options.tag);
    if (options.text) item.text = String(options.text);
    if (options.target) item.target = options.target;
    if (options.data) item.prompt += "\n\nContext data:\n" + JSON.stringify(options.data, null, 2);
    // Attach only the client-controllable fields (server-vetted id + display name);
    // the chrome forwards these and the server re-resolves each id (see queuePrompts).
    if (Array.isArray(options.attachments) && options.attachments.length) {
      const attachments = options.attachments
        .filter((attachment) => attachment && attachment.id)
        .map((attachment) =>
          attachment.name
            ? { id: String(attachment.id), name: String(attachment.name) }
            : { id: String(attachment.id) },
        );
      if (attachments.length) item.attachments = attachments;
    }

    postArtifactMessage("lavish:queuePrompt", { prompt: item });
  }

  function sendQueuedPrompts() {
    postArtifactMessage("lavish:sendQueuedPrompts");
  }

  function endSession() {
    postArtifactMessage("lavish:endSession");
  }

  function snapshot() {
    const lines = [];

    function walk(el, depth) {
      if (!(el instanceof Element) || depth > 6 || isLavishUi(el)) return;

      const c = context(el);
      const name = c.text ? ' "' + c.text.slice(0, 80).replace(/"/g, "'") + '"' : "";
      lines.push("  ".repeat(depth) + "uid=" + c.uid + " " + c.tag + name);
      for (const child of el.children) walk(child, depth + 1);
    }

    walk(document.body, 0);
    return lines.join("\n");
  }

  const layoutAuditSettleMs = 180;
  const boardAuditWaitMs = 1200;
  const layoutAuditMaxWaitMs = 2000;
  const layoutAuditAnimationMaxWaitMs = 4000;
  const layoutAuditStableSampleMs = 120;
  let layoutAuditTimer = 0;
  let layoutAuditRun = 0;
  let lastLayoutAuditSignature = null;
  let layoutAuditPublishRequested = false;
  let layoutAuditPassSequence = 0;

  function toPixelNumber(value) {
    const parsed = Number.parseFloat(String(value || "0"));
    return Number.isFinite(parsed) ? parsed : 0;
  }

  function roundedOverflowPx(value) {
    return Math.round(Math.max(0, value) * 10) / 10;
  }

  function elementText(el) {
    return String(el?.innerText || el?.textContent || "")
      .trim()
      .replace(/\s+/g, " ");
  }

  function directText(el) {
    return [...(el?.childNodes || [])]
      .filter((node) => node.nodeType === 3)
      .map((node) => String(node.textContent || ""))
      .join(" ")
      .trim()
      .replace(/\s+/g, " ");
  }

  function isRequiredControl(el) {
    if (!el?.matches?.("button,input,select,textarea,a[href],summary,[data-lavish-action],[role]")) return false;
    if (el.matches("input[type='hidden'],[disabled],[aria-disabled='true']")) return false;
    if (!el.hasAttribute("role")) return true;
    return new Set(["button", "link", "checkbox", "radio", "switch", "textbox", "combobox"]).has(
      String(el.getAttribute("role") || "").toLowerCase(),
    );
  }

  function isSemanticTextBoundary(el) {
    return Boolean(
      el?.matches?.(
        "p,h1,h2,h3,h4,h5,h6,button,label,a[href],li,dt,dd,th,td,legend,figcaption,summary,[role='button'],[role='link'],[role='alert'],[role='status']",
      ),
    );
  }

  function hasSemanticTextBoundaryAncestor(el) {
    let node = el?.parentElement;
    while (node && node !== document.body && node !== document.documentElement) {
      if (isSemanticTextBoundary(node)) return true;
      node = node.parentElement;
    }
    return false;
  }

  function auditedText(el) {
    return isSemanticTextBoundary(el) ? elementText(el) : directText(el);
  }

  function rectArea(rect) {
    return Math.max(0, rect.width) * Math.max(0, rect.height);
  }

  function isVisibleForLayoutAudit(el, rect = el.getBoundingClientRect()) {
    if (!el || isLavishUi(el) || rect.width <= 0 || rect.height <= 0) return false;
    let node = el;
    while (node && node.nodeType === 1) {
      const style = getComputedStyle(node);
      const opacity = Number.parseFloat(style.opacity || "1");
      if (
        style.display === "none" ||
        style.visibility === "hidden" ||
        style.contentVisibility === "hidden" ||
        (Number.isFinite(opacity) && opacity <= 0.01)
      ) {
        return false;
      }
      node = node.parentElement;
    }
    return true;
  }

  function isIntentionalHorizontalScroller(el) {
    if (!el || el === document.body || el === document.documentElement) return false;
    const overflowX = getComputedStyle(el).overflowX;
    return overflowX === "auto" || overflowX === "scroll";
  }

  function hasIntentionalHorizontalScrollerAncestor(el) {
    let node = el;
    while (node && node.nodeType === 1 && node !== document.body && node !== document.documentElement) {
      if (isIntentionalHorizontalScroller(node)) return true;
      node = node.parentElement;
    }
    return false;
  }

  // How much transforms scale `el`'s own pixels on screen.
  function renderedScale(el, rect) {
    const ratio = (rendered, own) => (own > 0 && rendered / own > 0 ? rendered / own : 1);
    return { x: ratio(rect.width, el.offsetWidth), y: ratio(rect.height, el.offsetHeight) };
  }

  // Borders count in the element's own pixels, so a scaled element's borders are scaled too.
  function paddingBoxRect(el, rect = el.getBoundingClientRect()) {
    const style = getComputedStyle(el);
    const scale = renderedScale(el, rect);
    return {
      left: rect.left + toPixelNumber(style.borderLeftWidth) * scale.x,
      right: rect.right - toPixelNumber(style.borderRightWidth) * scale.x,
      top: rect.top + toPixelNumber(style.borderTopWidth) * scale.y,
      bottom: rect.bottom - toPixelNumber(style.borderBottomWidth) * scale.y,
    };
  }

  // The root element's overflow applies to the window when it is visible, and body's does instead.
  function bodyHasOwnOverflow() {
    const style = getComputedStyle(document.documentElement);
    return style.overflowX !== "visible" || style.overflowY !== "visible";
  }

  // Whether `node` makes a box that can clip or scroll. A display: contents element makes no box,
  // and body's overflow belongs to the window unless the root element has overflow of its own.
  // Both the scroll chain and sticky anchors use this, so they always agree on which boxes exist.
  function hasOwnBox(node, style) {
    return style.display !== "contents" && (node !== document.body || bodyHasOwnOverflow());
  }

  function isScrollContainer(node, style) {
    return (
      hasOwnBox(node, style) &&
      [style.overflowX, style.overflowY].some((value) => value !== "visible" && value !== "clip")
    );
  }

  // Ancestors with these styles hold their fixed descendants, which then scroll along with them.
  function holdsFixedDescendants(style) {
    const set = (value) => Boolean(value) && value !== "none";
    return (
      [style.transform, style.translate, style.scale, style.rotate, style.perspective, style.filter].some(set) ||
      set(style.backdropFilter) ||
      /\b(paint|layout|strict|content)\b/.test(style.contain || "") ||
      /\b(transform|perspective|filter)\b/.test(style.willChange || "") ||
      (Boolean(style.containerType) && style.containerType !== "normal")
    );
  }

  // How far `node` can still scroll vertically, in window pixels. scrollTop counts in the box's own
  // pixels, so a scaled box moves its content further, and a column-reverse flex box starts at its
  // end with scrollTop running negative.
  function ownScrollRange(node, style, scale) {
    if (style.overflowY !== "auto" && style.overflowY !== "scroll") return { up: 0, down: 0 };
    const span = Math.max(0, node.scrollHeight - node.clientHeight);
    const reversed = /flex/.test(style.display) && style.flexDirection === "column-reverse";
    const offset = Math.min(span, Math.max(0, reversed ? span + node.scrollTop : node.scrollTop));
    return { up: offset * scale.y, down: (span - offset) * scale.y };
  }

  // The boxes that clip `el` or scroll it, innermost first and ending with the window, in the shape
  // `canScrollClearOfPinned` and `reachableScrollSpan` take. `self` counts `el`'s own box. An
  // absolutely positioned element skips the boxes between it and its containing block, and so does
  // a fixed one held by a transformed or filtered ancestor; any other fixed element sits on the
  // window, so nothing outside it scrolls it. With `stickyPins`, nothing outside a sticky element
  // scrolls it either: text stuck under a cover stays there. Without it a sticky element scrolls
  // like any other until it sticks, which is all reaching a control needs.
  function scrollChain(el, { self = false, stickyPins = false } = {}) {
    const levels = [];
    let pinned = false;
    let node = el;
    let skipTo = null;
    while (node && node !== document.documentElement) {
      const style = getComputedStyle(node);
      const holds = holdsFixedDescendants(style);
      const containing = skipTo === "holder" ? holds : holds || style.position !== "static";
      if (skipTo && !containing) {
        node = node.parentElement;
        continue;
      }
      skipTo = null;
      const contained = /\b(paint|strict|content)\b/.test(style.contain || "");
      const clipsX = contained || style.overflowX !== "visible";
      const clipsY = contained || style.overflowY !== "visible";
      if ((node !== el || self) && hasOwnBox(node, style) && (clipsX || clipsY)) {
        const rect = node.getBoundingClientRect();
        levels.push({
          node,
          ...paddingBoxRect(node, rect),
          clipsX,
          clipsY,
          scrolls: style.overflowY === "auto" || style.overflowY === "scroll",
          ...(pinned ? { up: 0, down: 0 } : ownScrollRange(node, style, renderedScale(node, rect))),
        });
      }
      if (style.position === "fixed") skipTo = "holder";
      if (style.position === "absolute") skipTo = "containing block";
      if (stickyPins && style.position === "sticky") pinned = true;
      node = node.parentElement;
    }
    if (skipTo === "holder") pinned = true;
    const root = document.scrollingElement || document.documentElement;
    const rootStyle = getComputedStyle(bodyHasOwnOverflow() ? document.documentElement : document.body || root);
    const locked = pinned || rootStyle.overflowY === "hidden" || rootStyle.overflowY === "clip";
    const scrollY = Math.max(0, Number(window.scrollY || window.pageYOffset || 0));
    const height = window.innerHeight || 0;
    levels.push({
      node: null,
      left: 0,
      top: 0,
      right: window.innerWidth || document.documentElement.clientWidth || 0,
      bottom: height,
      clipsX: true,
      clipsY: true,
      scrolls: true,
      up: locked ? 0 : scrollY,
      down: locked ? 0 : Math.max(0, root.scrollHeight - height - scrollY),
    });
    return levels;
  }

  function textNodesForAudit(el) {
    const descendants = isSemanticTextBoundary(el);
    const nodes = [];
    const pending = [...(el?.childNodes || [])];
    while (pending.length > 0) {
      const node = pending.shift();
      if (!node) continue;
      if (node.nodeType === 3) {
        if (String(node.textContent || "").trim()) nodes.push(node);
      } else if (descendants && node.nodeType === 1) {
        pending.unshift(...(node.childNodes || []));
      }
    }
    return nodes;
  }

  function textFragmentsForAudit(el) {
    const fragments = [];
    for (const textNode of textNodesForAudit(el)) {
      const range = document.createRange();
      range.selectNodeContents(textNode);
      fragments.push(...[...range.getClientRects()].filter((rect) => rect.width > 0 && rect.height > 0));
      range.detach?.();
    }
    return fragments;
  }

  function isIntentionalTextTruncation(style) {
    return style.textOverflow === "ellipsis" || Number.parseInt(style.webkitLineClamp || "0", 10) > 0;
  }

  function hasVisualMask(style) {
    const maskImage = String(style.maskImage || style.webkitMaskImage || "none").toLowerCase();
    const clipPath = String(style.clipPath || "none").toLowerCase();
    return (maskImage !== "none" && maskImage !== "") || (clipPath !== "none" && clipPath !== "");
  }

  function isRoundedOverflowMask(style) {
    const clips =
      style.overflowX === "hidden" ||
      style.overflowX === "clip" ||
      style.overflowY === "hidden" ||
      style.overflowY === "clip";
    if (!clips) return false;
    return [
      style.borderTopLeftRadius,
      style.borderTopRightRadius,
      style.borderBottomRightRadius,
      style.borderBottomLeftRadius,
    ].some((value) => toPixelNumber(value) > 0);
  }

  function isDiagramLayoutElement(el) {
    return Boolean(el?.closest?.(".mermaid,svg,[data-lavish-ui]"));
  }

  function hasVisualMaskAncestor(el) {
    let node = el;
    while (node && node.nodeType === 1) {
      const style = getComputedStyle(node);
      if (hasVisualMask(style) || isRoundedOverflowMask(style)) return true;
      node = node.parentElement;
    }
    return false;
  }

  function clippingBoundariesFor(el) {
    const boundaries = [];
    let node = el?.parentElement;
    while (node && node !== document.body && node !== document.documentElement) {
      const style = getComputedStyle(node);
      const axes = [];
      if (style.overflowX === "hidden" || style.overflowX === "clip") axes.push("horizontal");
      if (style.overflowY === "hidden" || style.overflowY === "clip") axes.push("vertical");
      if (axes.length > 0 && !hasVisualMask(style) && !isRoundedOverflowMask(style)) {
        boundaries.push({ el: node, box: paddingBoxRect(node), axes });
      }
      node = node.parentElement;
    }
    return boundaries;
  }

  function isStandardVisuallyHidden(el, style, rect) {
    const positioned = style.position === "absolute" || style.position === "fixed";
    const clipped = style.overflowX === "hidden" || style.overflowX === "clip";
    const legacyClip = String(style.clip || "").toLowerCase();
    const clipPath = String(style.clipPath || "").toLowerCase();
    const hasClip = legacyClip !== "auto" || (clipPath !== "none" && clipPath !== "");
    return positioned && clipped && rect.width <= 2 && rect.height <= 2 && (style.whiteSpace === "nowrap" || hasClip);
  }

  function hasStandardVisuallyHiddenAncestor(el) {
    let node = el;
    while (node && node.nodeType === 1) {
      const rect = node.getBoundingClientRect();
      if (isStandardVisuallyHidden(node, getComputedStyle(node), rect)) return true;
      node = node.parentElement;
    }
    return false;
  }

  function isExcludedLayoutAuditElement(el) {
    return isDiagramLayoutElement(el) || hasVisualMaskAncestor(el) || hasStandardVisuallyHiddenAncestor(el);
  }

  function collectLayoutAuditElements() {
    return [...(document.body?.querySelectorAll("*") || [])]
      .filter((el) => el instanceof Element && !isLavishUi(el))
      .slice(0, 800);
  }

  function pushLayoutFinding(findings, seen, finding) {
    if (finding.severity !== "error") return;
    const selectorValue = finding.selector || "";
    const axis = finding.axis === "vertical" ? "vertical" : "horizontal";
    const key = `${finding.kind}:${selectorValue}:${axis}`;
    if (seen.has(key)) return;
    seen.add(key);
    findings.push({
      selector: selectorValue,
      kind: String(finding.kind || "layout-failure"),
      axis,
      overflowPx: roundedOverflowPx(finding.overflowPx),
      viewportWidth: Math.round(Number(finding.viewportWidth) || window.innerWidth || 0),
      severity: "error",
    });
  }

  function auditSevereTextOverflow(el, viewportWidth, findings, seen, animationTargets, failedRoots) {
    if (el === document.body || el === document.documentElement) return;
    if (isExcludedLayoutAuditElement(el)) return;
    if (!auditedText(el)) return;
    if (!isSemanticTextBoundary(el) && hasSemanticTextBoundaryAncestor(el)) return;
    if (failedRoots.some((root) => root.contains(el))) return;
    if (isAnimationAssociatedWithElement(el, animationTargets)) return;

    const rect = el.getBoundingClientRect();
    if (!isVisibleForLayoutAudit(el, rect)) return;
    const style = getComputedStyle(el);
    const fragments = textFragmentsForAudit(el);
    let severe = classifySevereTextOverflow({
      fragments,
      box: paddingBoxRect(el),
      overflowX: style.overflowX,
      overflowY: style.overflowY,
      isTruncated: isIntentionalTextTruncation(style),
      isVisuallyHidden: false,
    });
    let failureRoot = el;
    for (const boundary of clippingBoundariesFor(el)) {
      const ancestorFailure = classifySevereTextOverflow({
        fragments,
        box: boundary.box,
        overflowX: boundary.axes.includes("horizontal") ? "hidden" : "auto",
        overflowY: boundary.axes.includes("vertical") ? "hidden" : "auto",
        isTruncated: isIntentionalTextTruncation(style),
        isVisuallyHidden: false,
      });
      if (ancestorFailure && (!severe || ancestorFailure.overflowPx > severe.overflowPx)) {
        severe = ancestorFailure;
        failureRoot = boundary.el;
      }
    }
    if (!severe) return;

    failedRoots.push(failureRoot);
    pushLayoutFinding(findings, seen, {
      selector: selector(failureRoot),
      kind: severe.kind,
      axis: severe.axis,
      overflowPx: severe.overflowPx,
      viewportWidth,
      severity: "error",
    });
  }

  function materiallyEscapesViewport(rect, viewportWidth, minOutsidePx) {
    return classifyMaterialRectEscape({
      rect,
      boundary: { left: 0, right: viewportWidth, top: 0, bottom: window.innerHeight || 0 },
      axes: ["horizontal"],
      minOutsidePx,
    });
  }

  function elementHasMaterialViewportEscape(el, viewportWidth, animationTargets) {
    if (hasIntentionalHorizontalScrollerAncestor(el)) return false;
    if (isAnimationAssociatedWithElement(el, animationTargets)) return false;
    if (isExcludedLayoutAuditElement(el)) return false;
    if (!isSemanticTextBoundary(el) && hasSemanticTextBoundaryAncestor(el)) return false;

    const rect = el.getBoundingClientRect();
    if (!isVisibleForLayoutAudit(el, rect)) return false;
    const style = getComputedStyle(el);
    const positioned = style.position === "absolute" || style.position === "fixed" || style.position === "sticky";
    if (positioned && !isRequiredControl(el)) return false;
    if (isRequiredControl(el)) {
      return materiallyEscapesViewport(rect, viewportWidth, 4)?.side === "end";
    }
    if (!auditedText(el)) return false;
    const materialPx = Math.max(24, viewportWidth * 0.05);
    return textFragmentsForAudit(el).some(
      (fragment) => materiallyEscapesViewport(fragment, viewportWidth, materialPx)?.side === "end",
    );
  }

  function auditUnreachableLeftText(el, viewportWidth, findings, seen, animationTargets) {
    if (hasIntentionalHorizontalScrollerAncestor(el)) return;
    if (isAnimationAssociatedWithElement(el, animationTargets)) return;
    if (isExcludedLayoutAuditElement(el)) return;
    if (!isSemanticTextBoundary(el) && hasSemanticTextBoundaryAncestor(el)) return;
    if (!auditedText(el)) return;
    const rect = el.getBoundingClientRect();
    if (!isVisibleForLayoutAudit(el, rect)) return;
    const style = getComputedStyle(el);
    if (["absolute", "fixed", "sticky"].includes(style.position) && !isRequiredControl(el)) return;
    const materialPx = Math.max(24, viewportWidth * 0.05);
    let escape = null;
    for (const fragment of textFragmentsForAudit(el)) {
      const candidate = materiallyEscapesViewport(fragment, viewportWidth, materialPx);
      if (candidate?.side === "start" && (!escape || candidate.overflowPx > escape.overflowPx)) escape = candidate;
    }
    if (!escape) return;
    pushLayoutFinding(findings, seen, {
      selector: selector(el),
      kind: "viewport-unreachable-content",
      axis: "horizontal",
      overflowPx: escape.overflowPx,
      viewportWidth,
      severity: "error",
    });
  }

  function auditRequiredControlBounds(el, viewportWidth, findings, seen, animationTargets, failedRoots) {
    if (!isRequiredControl(el) || isExcludedLayoutAuditElement(el)) return;
    if (isAnimationAssociatedWithElement(el, animationTargets)) return;
    const rect = el.getBoundingClientRect();
    if (!isVisibleForLayoutAudit(el, rect)) return;

    let clipped = null;
    for (const boundary of clippingBoundariesFor(el)) {
      const escape = classifyMaterialRectEscape({ rect, boundary: boundary.box, axes: boundary.axes });
      if (escape && (!clipped || escape.overflowPx > clipped.escape.overflowPx)) clipped = { boundary, escape };
    }
    if (clipped && !failedRoots.some((root) => root === clipped.boundary.el || root.contains(clipped.boundary.el))) {
      failedRoots.push(clipped.boundary.el);
      pushLayoutFinding(findings, seen, {
        selector: selector(clipped.boundary.el),
        kind: "clipped-control",
        axis: clipped.escape.axis,
        overflowPx: clipped.escape.overflowPx,
        viewportWidth,
        severity: "error",
      });
    }

    const horizontal = hasIntentionalHorizontalScrollerAncestor(el)
      ? null
      : materiallyEscapesViewport(rect, viewportWidth, 4);
    if (horizontal?.side === "start") {
      pushLayoutFinding(findings, seen, {
        selector: selector(el),
        kind: "viewport-unreachable-control",
        axis: "horizontal",
        overflowPx: horizontal.overflowPx,
        viewportWidth,
        severity: "error",
      });
    }

    // Only scrollers and the window decide whether scrolling can reach a control; a control cut off
    // by an overflow: hidden box is the clipped-control case above.
    const reachable = reachableScrollSpan(scrollChain(el).filter((level) => level.scrolls));
    const vertical = classifyMaterialRectEscape({ rect, boundary: reachable, axes: ["vertical"] });
    if (vertical) {
      pushLayoutFinding(findings, seen, {
        selector: selector(el),
        kind: "viewport-unreachable-control",
        axis: "vertical",
        overflowPx: vertical.overflowPx,
        viewportWidth,
        severity: "error",
      });
    }
  }

  function backgroundIsOpaque(el) {
    const style = getComputedStyle(el);
    if (Number.parseFloat(style.opacity || "1") < 0.95) return false;
    const color = String(style.backgroundColor || "")
      .trim()
      .toLowerCase();
    if (!color || color === "transparent") return false;
    const rgba = color.match(/^rgba?\(([^)]+)\)$/);
    if (!rgba) return false;
    const parts = rgba[1].split(/[\s,/]+/).filter(Boolean);
    if (parts.length < 4) return true;
    const alpha = Number(parts[3]);
    return Number.isFinite(alpha) && alpha >= 0.95;
  }

  function effectiveOpacityTo(node, stopParent) {
    let opacity = 1;
    let current = node;
    while (current && current !== stopParent) {
      const value = Number.parseFloat(getComputedStyle(current).opacity || "1");
      if (Number.isFinite(value)) opacity *= value;
      current = current.parentElement;
    }
    return opacity;
  }

  function isPinnedPosition(el) {
    const position = getComputedStyle(el).position;
    return position === "fixed" || position === "sticky";
  }

  // The part of the window where text inside `levels` can paint. Outside a clipping box the text is
  // simply not painted, and `elementFromPoint` there returns whatever sits beside that box.
  function paintBoxOf(levels) {
    const box = { left: -Infinity, top: -Infinity, right: Infinity, bottom: Infinity };
    for (const level of levels) {
      if (level.clipsX) {
        box.left = Math.max(box.left, level.left);
        box.right = Math.min(box.right, level.right);
      }
      if (level.clipsY) {
        box.top = Math.max(box.top, level.top);
        box.bottom = Math.min(box.bottom, level.bottom);
      }
    }
    return box;
  }

  // The box a fixed or sticky cover moves with, or null when it stays put on the window. A sticky
  // cover stays put while its own scroll container scrolls and moves with every box around that;
  // a fixed cover held by a transformed or filtered ancestor moves with that ancestor, its scroll
  // included. A sticky cover with no top or bottom inset only sticks sideways, so vertically it
  // moves with whatever moves it, like any other content.
  function pinAnchor(pinned) {
    const style = getComputedStyle(pinned);
    const fixed = style.position === "fixed";
    if (!fixed && style.top === "auto" && style.bottom === "auto") return { node: pinned, ownScroll: true };
    for (let node = pinned.parentElement; node && node !== document.documentElement; node = node.parentElement) {
      const nodeStyle = getComputedStyle(node);
      if (fixed ? holdsFixedDescendants(nodeStyle) : isScrollContainer(node, nodeStyle)) {
        return { node, ownScroll: fixed };
      }
    }
    return null;
  }

  // How many of `levels`, innermost first, scroll the text without moving the cover. They always
  // come first, because every box around one that moves the cover's anchor moves it too.
  function levelsMovingPast(levels, anchor) {
    if (!anchor) return levels.length;
    const movesCover = (level) =>
      level.node === null || (level.node === anchor.node ? anchor.ownScroll : level.node.contains(anchor.node));
    let count = 0;
    while (count < levels.length && !movesCover(levels[count])) count += 1;
    return count;
  }

  // The rows a pinned cover hides: every opaque box from the one hit up to the pinned element, since
  // a button on an opaque bar leaves text covered by the bar wherever the button is not.
  function coverExtent(surface, pinned) {
    const extent = { top: Infinity, bottom: -Infinity };
    for (let node = surface; node; node = node === pinned ? null : node.parentElement) {
      if (!backgroundIsOpaque(node)) continue;
      const rect = node.getBoundingClientRect();
      extent.top = Math.min(extent.top, rect.top);
      extent.bottom = Math.max(extent.bottom, rect.bottom);
    }
    return extent;
  }

  function opaqueSiblingBlocker(el, point, animationTargets) {
    const top = document.elementFromPoint(point.x, point.y);
    if (!(top instanceof Element) || top === el || el.contains(top) || top.contains(el) || isLavishUi(top)) return null;

    const targetAncestors = [];
    let targetNode = el;
    while (targetNode && targetNode !== document.body && targetNode !== document.documentElement) {
      targetAncestors.push(targetNode);
      targetNode = targetNode.parentElement;
    }

    let node = top;
    // The first opaque element is what covers the text; the first fixed or sticky element at or
    // above it is what the cover moves with.
    let surface = null;
    let pinned = null;
    while (node && node !== document.body && node !== document.documentElement) {
      if (isAnimationAssociatedWithElement(node, animationTargets)) return null;
      if (!surface && backgroundIsOpaque(node)) surface = node;
      if (surface && !pinned && isPinnedPosition(node)) pinned = node;
      const siblingOf = targetAncestors.find((target) => target.parentElement === node.parentElement);
      if (siblingOf && surface && effectiveOpacityTo(top, node.parentElement) >= 0.95) {
        return { node, surface, pinned };
      }
      node = node.parentElement;
    }
    return null;
  }

  function fragmentSamplePoints(fragment) {
    const xs = [0.2, 0.5, 0.8];
    const ys = [0.2, 0.5, 0.8];
    return xs.flatMap((xRatio) =>
      ys.map((yRatio) => ({
        x: fragment.left + fragment.width * xRatio,
        y: fragment.top + fragment.height * yRatio,
      })),
    );
  }

  function auditSevereTextOcclusion(elements, viewportWidth, findings, seen, animationTargets) {
    const candidates = elements
      .filter((el) => !isExcludedLayoutAuditElement(el))
      .filter((el) => {
        const text = auditedText(el);
        return text.length >= 8 || (text.length > 0 && isRequiredControl(el));
      })
      .filter((el) => isSemanticTextBoundary(el) || !hasSemanticTextBoundaryAncestor(el))
      .filter((el) => isVisibleForLayoutAudit(el))
      .filter((el) => getComputedStyle(el).position === "static")
      .filter((el) => !isAnimationAssociatedWithElement(el, animationTargets))
      .slice(0, 200);
    const failedRoots = [];
    const anchors = new Map();

    for (const el of candidates) {
      if (failedRoots.some((root) => root.contains(el))) continue;
      const blockers = new Map();
      const levels = scrollChain(el, { self: true, stickyPins: true });
      const paintBox = paintBoxOf(levels);
      let totalSamples = 0;
      for (const fragment of textFragmentsForAudit(el)) {
        if (rectArea(fragment) < 16) continue;
        // A box can be shorter than its line and cut it for good; a scroller or the window cannot.
        const line = permanentlyShownSpan({ top: fragment.top, bottom: fragment.bottom, levels });
        const clearOf = new Map();
        for (const point of fragmentSamplePoints(fragment)) {
          if (point.x < paintBox.left || point.y < paintBox.top) continue;
          if (point.x > paintBox.right || point.y > paintBox.bottom) continue;
          totalSamples += 1;
          const blocker = opaqueSiblingBlocker(el, point, animationTargets);
          if (!blocker) continue;
          if (blocker.pinned) {
            if (!anchors.has(blocker.pinned)) anchors.set(blocker.pinned, pinAnchor(blocker.pinned));
            if (!clearOf.has(blocker.surface)) {
              const clear = canScrollClearOfPinned({
                ...line,
                levels,
                moving: levelsMovingPast(levels, anchors.get(blocker.pinned)),
                cover: coverExtent(blocker.surface, blocker.pinned),
              });
              clearOf.set(blocker.surface, clear);
            }
            if (clearOf.get(blocker.surface)) continue;
          }
          blockers.set(blocker.node, (blockers.get(blocker.node) || 0) + 1);
        }
      }
      const occludedSamples = Math.max(0, ...blockers.values());
      if (!isNearTotalOcclusion({ occludedSamples, totalSamples })) continue;
      failedRoots.push(el);
      pushLayoutFinding(findings, seen, {
        selector: selector(el),
        kind: "overlapping-text",
        axis: "horizontal",
        overflowPx: 0,
        viewportWidth,
        severity: "error",
      });
    }
  }

  function auditLayout() {
    const viewportWidth = window.innerWidth || document.documentElement.clientWidth || 0;
    const findings = [];
    const seen = new Set();
    const elements = collectLayoutAuditElements();
    const animationTargets = activeAnimationTargets();
    const pageOverflowPx = document.documentElement.scrollWidth - viewportWidth;
    const escapedContent = elements.some((el) => elementHasMaterialViewportEscape(el, viewportWidth, animationTargets));
    if (isMaterialPageOverflow({ overflowPx: pageOverflowPx, viewportWidth, hasEscapedContent: escapedContent })) {
      pushLayoutFinding(findings, seen, {
        selector: "html",
        kind: "page-horizontal-overflow",
        axis: "horizontal",
        overflowPx: pageOverflowPx,
        viewportWidth,
        severity: "error",
      });
    }

    const failedClippingRoots = [];
    for (const el of elements) {
      auditRequiredControlBounds(el, viewportWidth, findings, seen, animationTargets, failedClippingRoots);
    }
    for (const el of elements) {
      auditUnreachableLeftText(el, viewportWidth, findings, seen, animationTargets);
    }
    for (const el of elements) {
      auditSevereTextOverflow(el, viewportWidth, findings, seen, animationTargets, failedClippingRoots);
    }
    auditSevereTextOcclusion(elements, viewportWidth, findings, seen, animationTargets);
    return findings;
  }

  function waitForDocumentFontsReady() {
    try {
      if (document.fonts?.ready) return document.fonts.ready.catch(() => {});
    } catch {
      // Ignore font readiness failures. The ResizeObserver settle below is still a safety net.
    }
    return Promise.resolve();
  }

  function waitForAnimationFrames(count) {
    return new Promise((resolve) => {
      function step(remaining) {
        if (remaining <= 0) {
          resolve();
          return;
        }
        const next = () => step(remaining - 1);
        if (window.requestAnimationFrame) {
          window.requestAnimationFrame(next);
        } else {
          window.setTimeout(next, 16);
        }
      }
      step(count);
    });
  }

  function waitForResizeObserverSettle() {
    return new Promise((resolve) => {
      let observer = null;
      let settleTimer = 0;
      let maxTimer = 0;
      let done = false;
      const finish = () => {
        if (done) return;
        done = true;
        if (settleTimer) window.clearTimeout(settleTimer);
        if (maxTimer) window.clearTimeout(maxTimer);
        if (observer) observer.disconnect();
        resolve();
      };
      const scheduleFinish = () => {
        if (settleTimer) window.clearTimeout(settleTimer);
        settleTimer = window.setTimeout(finish, layoutAuditSettleMs);
      };

      if (typeof ResizeObserver !== "undefined") {
        observer = new ResizeObserver(scheduleFinish);
        const observed = [document.documentElement, document.body, ...[...(document.body?.querySelectorAll("*") || [])]]
          .filter(Boolean)
          .slice(0, 800);
        for (const el of observed) observer.observe(el);
      }

      scheduleFinish();
      maxTimer = window.setTimeout(finish, layoutAuditMaxWaitMs);
    });
  }

  function waitForDomHydrationQuiescence() {
    return new Promise((resolve) => {
      if (typeof MutationObserver === "undefined" || !document.documentElement) {
        resolve(false);
        return;
      }
      let observer = null;
      let settleTimer = 0;
      let maxTimer = 0;
      let done = false;
      const finish = (quiescent) => {
        if (done) return;
        done = true;
        if (settleTimer) window.clearTimeout(settleTimer);
        if (maxTimer) window.clearTimeout(maxTimer);
        observer?.disconnect();
        resolve(quiescent);
      };
      const scheduleFinish = () => {
        if (settleTimer) window.clearTimeout(settleTimer);
        settleTimer = window.setTimeout(() => finish(true), layoutAuditSettleMs);
      };

      observer = new MutationObserver(scheduleFinish);
      observer.observe(document.documentElement, {
        attributes: true,
        characterData: true,
        childList: true,
        subtree: true,
      });
      scheduleFinish();
      maxTimer = window.setTimeout(() => finish(false), layoutAuditMaxWaitMs);
    });
  }

  function animationTarget(animation) {
    const target = /** @type {any} */ (animation.effect)?.target;
    if (target instanceof Element) return target;
    return target?.element instanceof Element ? target.element : null;
  }

  function activeDocumentAnimations() {
    if (typeof document.getAnimations !== "function") return [];
    return document
      .getAnimations()
      .filter((animation) => ["running", "pending"].includes(String(animation.playState)))
      .filter((animation) => !isLavishUi(animationTarget(animation)));
  }

  function activeAnimationTargets() {
    return activeDocumentAnimations().map(animationTarget).filter(Boolean);
  }

  function isAnimationAssociatedWithElement(el, targets) {
    return targets.some((target) => target === el || target.contains(el) || el.contains(target));
  }

  async function waitForFiniteAnimationsSettle() {
    const finite = activeDocumentAnimations().filter((animation) => {
      const endTime = Number(animation.effect?.getComputedTiming?.().endTime);
      return Number.isFinite(endTime);
    });
    // Infinite animations are allowed to continue while the audit reports stable findings that
    // are unrelated to their targets. Completeness only waits for finite animations to settle;
    // active animation targets are still used by the audit to suppress motion-associated noise.
    if (finite.length === 0) return true;

    let settled = false;
    await Promise.race([
      Promise.all(finite.map((animation) => animation.finished.catch(() => {}))).then(() => {
        settled = true;
      }),
      new Promise((resolve) => window.setTimeout(resolve, layoutAuditAnimationMaxWaitMs)),
    ]);
    if (!settled) {
      for (const animation of finite) {
        animation.finished.then(
          () => scheduleLayoutAudit(),
          () => scheduleLayoutAudit(),
        );
      }
    }
    return settled;
  }

  // A diagnostic pass reports its own completeness. An incomplete pass is uncertainty, never
  // evidence that a previously detected failure is gone - the inbox preserves prior warnings as
  // `unverified` instead of clearing them.
  function publishLayoutAudit(findings, complete, targetPresenceComplete = false) {
    const severe = findings.filter((finding) => finding?.severity === "error");
    const viewportWidth = window.innerWidth || document.documentElement.clientWidth || 0;
    const signature = JSON.stringify({ complete, targetPresenceComplete, viewportWidth, severe });
    if (!layoutAuditPublishRequested && signature === lastLayoutAuditSignature) return;
    layoutAuditPublishRequested = false;
    lastLayoutAuditSignature = signature;
    postArtifactMessage("lavish:layoutDiagnostics", {
      complete,
      artifact_revision: artifactRevision,
      artifact_pass_sequence: ++layoutAuditPassSequence,
      target_presence_complete: targetPresenceComplete === true,
      viewport_width: viewportWidth,
      findings: severe,
    });
  }

  async function runLayoutAudit(runId) {
    if (board) {
      // A board's page is hidden under its canvas, and diagram surfaces are never audited, so
      // there is nothing to check: release the gate once the canvas has drawn its cards. The
      // ordinary pass below would also be slow here, because the gate's opacity 0 makes the
      // browser throttle this hidden frame to about one animation frame a second.
      await waitForBoardLive(boardAuditWaitMs);
      if (runId !== layoutAuditRun) return;
      publishLayoutAudit([], true, document.readyState === "complete");
      return;
    }
    await waitForDocumentFontsReady();
    await waitForResizeObserverSettle();
    const animationsSettled = await waitForFiniteAnimationsSettle();
    await waitForAnimationFrames(2);
    if (runId !== layoutAuditRun) return;

    const first = auditLayout();
    await new Promise((resolve) => window.setTimeout(resolve, layoutAuditStableSampleMs));
    await waitForAnimationFrames(2);
    if (runId !== layoutAuditRun) return;
    const second = auditLayout();
    const domHydrationQuiescent = await waitForDomHydrationQuiescence();
    if (runId !== layoutAuditRun) return;
    const final = domHydrationQuiescent ? auditLayout() : second;
    const targetPresenceComplete = document.readyState === "complete" && domHydrationQuiescent;
    publishLayoutAudit(
      findStableLayoutFindings(domHydrationQuiescent ? second : first, final),
      animationsSettled && targetPresenceComplete,
      targetPresenceComplete,
    );
  }

  function scheduleLayoutAudit(publishRequested = false) {
    if (publishRequested) layoutAuditPublishRequested = true;
    if (layoutAuditTimer) window.clearTimeout(layoutAuditTimer);
    const runId = ++layoutAuditRun;
    const run = () =>
      runLayoutAudit(runId).catch(() => {
        if (runId === layoutAuditRun) publishLayoutAudit([], false);
      });
    // A board's pass only waits for the canvas's first geometry, so it starts at once: in a window
    // that is not painting, a timer would be held to the next whole second.
    if (board) {
      layoutAuditTimer = 0;
      void Promise.resolve().then(run);
      return;
    }
    layoutAuditTimer = window.setTimeout(run, 50);
  }

  function startLayoutAudit() {
    scheduleLayoutAudit();
    window.addEventListener("load", () => scheduleLayoutAudit(), { once: true });
    window.addEventListener("resize", () => scheduleLayoutAudit(), { passive: true });
    window.addEventListener("animationend", () => scheduleLayoutAudit(), { passive: true });
    window.addEventListener("transitionend", () => scheduleLayoutAudit(), { passive: true });
  }

  // The narrow fatal path. A local subresource the artifact declares but the server cannot serve
  // makes the review unusable rather than merely mislaid, so it bypasses the passive inbox. Only
  // same-document (relative or /artifact/-rooted) references count; a remote CDN outage is the
  // viewer's network, not a defect in the artifact.
  function reportLocalAssetFailure(event) {
    const el = event.target;
    if (!(el instanceof Element) || isLavishUi(el)) return;
    const tag = String(el.tagName || "").toLowerCase();
    if (!["img", "script", "link", "source", "video", "audio", "iframe"].includes(tag)) return;
    const raw = String(el.getAttribute("src") || el.getAttribute("href") || "");
    if (!raw) return;
    let resolved;
    try {
      resolved = new URL(raw, document.baseURI);
    } catch {
      return;
    }
    if (resolved.origin !== window.location.origin) return;
    postArtifactMessage("lavish:artifactAssetFailure", {
      detail: "<" + tag + "> could not load " + resolved.pathname,
    });
  }

  window.addEventListener("error", reportLocalAssetFailure, true);

  // ---------------------------------------------------------------------------
  // Review-context preservation. A live reload replaces this document wholesale, so anything the
  // user typed or answered inside it is lost unless the chrome replays it. Hilight only ever
  // replays state it owns: an open annotation card, and controls inside a `data-lavish-question`
  // scope (the documented Hilight input contract). Application-owned form state is left alone
  // because Hilight cannot tell an intentional reset from a preserved answer.
  // ---------------------------------------------------------------------------

  let activeCardContext = null;
  /** @type {HTMLTextAreaElement | null} */
  let activeCardTextarea = null;
  let reviewStateTimer = 0;
  let draftRestoreTimer = 0;
  const REVIEW_DRAFT_ANCHOR_SETTLE_MS = 1500;

  // A card the user opened ends the pending late restore for good, not just for the instant the
  // settle timer happens to fire: closing that card reports `card: null`, which retires the stored
  // draft, so a restore landing afterwards would put text the chrome no longer holds back on
  // screen and back into persistence over a card the user already dismissed.
  function cancelPendingDraftRestore() {
    if (!draftRestoreTimer) return;
    window.clearTimeout(draftRestoreTimer);
    draftRestoreTimer = 0;
  }

  function safeQuerySelector(selector) {
    try {
      return document.querySelector(String(selector || ""));
    } catch {
      return null;
    }
  }

  function lavishQuestionControls() {
    const entries = [];
    for (const scope of document.querySelectorAll("[data-lavish-question]")) {
      const question = String(scope.getAttribute("data-lavish-question") || "");
      const controls = [...scope.querySelectorAll("input,select,textarea")];
      controls.forEach((el, index) => {
        const control = /** @type {any} */ (el);
        const type = String(control.getAttribute("type") || control.type || "text").toLowerCase();
        if (["button", "submit", "reset", "file", "image", "password"].includes(type)) return;
        if (entries.length >= 200) return;
        entries.push({
          el: control,
          key: [
            question,
            String(control.getAttribute("name") || control.id || ""),
            type,
            String(control.getAttribute("value") || ""),
          ]
            .join("|")
            .slice(0, 300),
          index,
          question,
          type,
        });
      });
    }
    return entries;
  }

  function collectReviewState() {
    const text = activeCardTextarea ? String(activeCardTextarea.value || "") : "";
    return {
      card: activeCardContext && text.trim() ? reviewCardDraft(activeCardContext, text) : null,
      disclosures: changedDisclosures(),
      fields: lavishQuestionControls().map((entry) => ({
        key: entry.key,
        index: entry.index,
        question: entry.question,
        type: entry.type,
        value: String(entry.el.value === undefined || entry.el.value === null ? "" : entry.el.value).slice(0, 2000),
        checked: entry.type === "checkbox" || entry.type === "radio" ? Boolean(entry.el.checked) : null,
      })),
    };
  }

  // Disclosures (`<details>`) the reviewer opened or closed. Only a change from how the page wrote
  // the disclosure is reported, so a save that deliberately changes its default still wins for
  // every disclosure the reviewer never touched. Restoring sets `open` directly.
  const disclosureAuthoredOpen = new WeakMap();
  const changedDisclosureElements = new Set();

  function disclosureKey(el) {
    return el.id ? "#" + (typeof CSS !== "undefined" && CSS.escape ? CSS.escape(el.id) : el.id) : selector(el);
  }

  function changedDisclosures() {
    const entries = [];
    for (const el of changedDisclosureElements) {
      if (el.isConnected === false) continue;
      if (Boolean(el.open) === disclosureAuthoredOpen.get(el)) continue;
      if (entries.length >= 200) break;
      entries.push({ key: disclosureKey(el).slice(0, 300), open: Boolean(el.open) });
    }
    return entries;
  }

  function restoreDisclosures(disclosures) {
    for (const entry of Array.isArray(disclosures) ? disclosures.slice(0, 200) : []) {
      const el = /** @type {HTMLDetailsElement | null} */ (safeQuerySelector(entry?.key));
      if (!el || String(el.tagName || "").toUpperCase() !== "DETAILS" || isLavishUi(el)) continue;
      if (!disclosureAuthoredOpen.has(el)) disclosureAuthoredOpen.set(el, Boolean(el.open));
      changedDisclosureElements.add(el);
      el.open = Boolean(entry.open);
    }
  }

  for (const el of document.querySelectorAll("details")) disclosureAuthoredOpen.set(el, el.open);

  // `toggle` does not bubble, so it is caught on the way down.
  document.addEventListener(
    "toggle",
    (event) => {
      const el = /** @type {any} */ (event.target);
      if (!el || String(el.tagName || "").toUpperCase() !== "DETAILS" || isLavishUi(el)) return;
      // A disclosure built after load is first seen here, already toggled.
      if (!disclosureAuthoredOpen.has(el)) disclosureAuthoredOpen.set(el, !el.open);
      changedDisclosureElements.add(el);
      scheduleReviewStateReport();
    },
    true,
  );

  // A text-range card is anchored to a live Range, which a reload invalidates, so its draft also
  // carries the saved range target: the restore rebuilds the range only when it still reads the
  // same words, and otherwise reopens the words on their container rather than losing them.
  function reviewCardDraft(c, text) {
    const draft = { selector: String(c.selector || ""), text: text.slice(0, 4000) };
    const target = c.tag === "text" ? c.target : null;
    if (target?.type === "text-range" && String(target.text || "").length <= 4000) draft.target = target;
    return draft;
  }

  function restoredTextRangeContext(target) {
    if (target?.type !== "text-range") return null;
    try {
      const range = threadRange({ target });
      return range ? textRangeContext(range) : null;
    } catch {
      return null;
    }
  }

  function scheduleReviewStateReport() {
    if (reviewStateTimer) window.clearTimeout(reviewStateTimer);
    reviewStateTimer = window.setTimeout(() => {
      reviewStateTimer = 0;
      postArtifactMessage("lavish:reviewState", { state: collectReviewState() });
    }, 120);
  }

  function restoreReviewState(state) {
    if (!state || typeof state !== "object") return;
    restoreDisclosures(state.disclosures);
    const fields = Array.isArray(state.fields) ? state.fields : [];
    if (fields.length) {
      const entries = lavishQuestionControls();
      for (const field of fields) {
        const match =
          entries.find((entry) => entry.key === field.key) ||
          entries.find((entry) => entry.question === field.question && entry.index === field.index);
        if (!match) continue;
        // No synthetic change/input events: the artifact's own handlers queue prompts, and
        // replaying them would silently re-queue answers the user already sent.
        if (field.checked === null) match.el.value = String(field.value ?? "");
        else match.el.checked = Boolean(field.checked);
      }
    }
    const card = state.card;
    if (!card || !card.selector || !String(card.text || "").trim()) return;
    const textContext = restoredTextRangeContext(card.target);
    if (textContext) {
      showAnnotationCard(textContext.element, {
        context: textContext,
        range: textContext.range,
        restoreText: String(card.text),
      });
      return;
    }
    const target = safeQuerySelector(card.selector);
    if (!target) {
      // The load event says the document parsed, not that it finished rendering: a section this
      // page builds in script, or a Mermaid diagram, arrives later. Ask again once it has had
      // time to appear, and restore the card if it did. Only then is the anchor's absence an
      // answer worth reporting - the chrome cannot see into this document, and a draft it is
      // never told about is retried against every later load.
      cancelPendingDraftRestore();
      draftRestoreTimer = window.setTimeout(() => {
        draftRestoreTimer = 0;
        // The user may have opened a card of their own inside the settle window, and
        // `showAnnotationCard` closes whatever is open before it draws. Restoring over live
        // typing destroys text nothing has carried to the chrome yet, so a card on screen ends
        // this attempt: the draft is still stored, and the next load tries again.
        if (activeCardContext) return;
        const late = safeQuerySelector(card.selector);
        if (late) {
          showAnnotationCard(late, { restoreText: String(card.text) });
          return;
        }
        postArtifactMessage("lavish:reviewDraftUnrestorable", { selector: String(card.selector) });
      }, REVIEW_DRAFT_ANCHOR_SETTLE_MS);
      return;
    }
    showAnnotationCard(target, { restoreText: String(card.text) });
  }

  document.addEventListener("change", (event) => {
    const el = event.target;
    if (el instanceof Element && el.closest("[data-lavish-question]")) scheduleReviewStateReport();
  });
  document.addEventListener("input", (event) => {
    const el = event.target;
    if (el instanceof Element && el.closest("[data-lavish-question]")) scheduleReviewStateReport();
  });

  function ensureShadow() {
    if (shadow) return shadow;

    const host = document.createElement("div");
    host.className = "lavish-annotation-root";
    host.setAttribute("data-lavish-ui", "annotation-root");
    document.documentElement.appendChild(host);

    shadow = host.attachShadow({ mode: "open" });
    // Keep the artifact's own key handlers from seeing, and cancelling, typing in Hilight controls.
    for (const type of ["keydown", "keypress", "keyup"]) {
      shadow.addEventListener(type, (event) => event.stopPropagation());
    }
    const style = document.createElement("style");
    style.textContent = `:host{all:initial;position:fixed;z-index:2147483647;left:0;top:0;color-scheme:dark;--ink-900:#0f1115;--ink-800:#11141a;--ink-700:#171a21;--ink-600:#1c212b;--steel-700:#2a2f3a;--steel-600:#303745;--steel-500:#3c4557;--steel-400:#8c96aa;--steel-300:#aeb6c6;--steel-200:#b9c0cf;--steel-100:#d8deea;--accent-ink:#04121f;--bg:var(--ink-900);--bg-panel:var(--ink-800);--bg-elevated:var(--ink-600);--fg:#eef0f3;--fg-faint:var(--steel-300);--border:var(--steel-600);--accent:#5aa9ff;--accent-hover:#82c0ff;--font-sans:Geist,ui-sans-serif,system-ui,-apple-system,"Segoe UI",sans-serif;--font-mono:"Geist Mono",ui-monospace,SFMono-Regular,Menlo,Consolas,monospace;--radius-md:10px;--radius-xl:14px;--shadow-floating:0 20px 70px rgba(0,0,0,.35);--font-ui:system-ui,-apple-system,"Segoe UI",Roboto,sans-serif;--card-shadow:0 1px 2px rgba(0,0,0,.3),0 4px 16px rgba(0,0,0,.28);--mark-rest:rgba(90,169,255,.5);--mark-active:rgba(90,169,255,.24);--mark-edge:rgba(90,169,255,.9);--mark-glow:rgba(90,169,255,.22);--mark-block:rgba(90,169,255,.07);font-family:var(--font-sans)}@media (prefers-color-scheme:light){:host{color-scheme:light;--bg:#fff;--bg-panel:#fff;--fg:#1f1f1f;--fg-faint:#5f6368;--border:#dadce0;--steel-700:#f1f3f4;--steel-600:#e8eaed;--ink-700:#f1f3f4;--accent:#1f6fe0;--accent-hover:#185cc0;--accent-ink:#fff;--card-shadow:0 1px 2px rgba(60,64,67,.18),0 4px 14px rgba(60,64,67,.14);--mark-rest:rgba(31,111,224,.45);--mark-active:rgba(31,111,224,.16);--mark-edge:rgba(31,111,224,.85);--mark-glow:rgba(31,111,224,.18);--mark-block:rgba(31,111,224,.05)}}*{box-sizing:border-box}:focus-visible{outline:2px solid var(--accent);outline-offset:2px}.lavish-text-highlight{position:fixed;pointer-events:none;background:var(--mark-active);border-radius:2px;box-shadow:0 0 0 1px var(--mark-edge)}.lavish-annotation-card{position:fixed;width:min(320px,calc(100vw - 24px));padding:12px;border-radius:8px;background:var(--bg-panel);color:var(--fg);border:1px solid var(--border);box-shadow:var(--card-shadow);font:14px/1.4 var(--font-ui)}.lavish-heading{font-weight:600;font-size:13px;color:var(--fg-faint);margin-bottom:8px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}.lavish-annotation-card textarea{width:100%;min-height:64px;resize:vertical;border-radius:8px;border:1px solid var(--border);background:var(--bg);color:var(--fg);padding:8px 10px;font:14px/1.4 var(--font-ui);outline:none;transition:border-color 140ms ease-out,box-shadow 140ms ease-out}.lavish-annotation-card textarea:focus{border-color:var(--accent);box-shadow:0 0 0 3px var(--mark-glow)}.lavish-annotation-card textarea::placeholder{color:var(--fg-faint)}.lavish-annotation-card .lavish-hint{margin-top:6px;font:12px/1.35 var(--font-ui);color:var(--fg-faint)}.lavish-annotation-card .lavish-hint-alert{color:#ff9d7a;font-weight:700}.lavish-annotation-card .lavish-row{display:flex;gap:8px;justify-content:flex-end;margin-top:8px}.lavish-annotation-card button{border:0;border-radius:8px;padding:7px 12px;font:600 13px/1.2 var(--font-ui);cursor:pointer;transition:background-color 140ms ease-out}.lavish-annotation-card button:active{opacity:.85}.lavish-annotation-card .lavish-send{background:var(--accent);color:var(--accent-ink)}.lavish-annotation-card .lavish-send:hover{background:var(--accent-hover)}.lavish-annotation-card .lavish-cancel{background:transparent;color:var(--fg-faint)}.lavish-annotation-card .lavish-cancel:hover{background:var(--steel-700);color:var(--fg)}.lavish-annotation-card.is-dropping{outline:2px dashed var(--accent);outline-offset:3px}.lavish-attachments{display:flex;flex-direction:column;gap:6px;margin-top:8px;max-height:176px;overflow-y:auto}.lavish-attachment-chip{display:flex;align-items:center;gap:8px;padding:6px;border-radius:var(--radius-md);background:var(--bg);border:1px solid var(--border)}.lavish-attachment-chip.is-error{border-color:#e0623d}.lavish-attachment-thumb{width:32px;height:32px;border-radius:6px;object-fit:cover;background:var(--ink-700);flex:0 0 auto}.lavish-attachment-thumb-empty{display:inline-block}.lavish-attachment-body{display:flex;flex-direction:column;gap:1px;min-width:0;flex:1 1 auto}.lavish-attachment-name{font-size:12px;font-weight:600;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}.lavish-attachment-status{font-size:11px;color:var(--fg-faint)}.lavish-attachment-status-error{color:#ff9d7a}.lavish-attachment-retry{flex:0 0 auto;padding:4px 8px;font-size:11px;font-weight:700;border-radius:8px;background:var(--steel-700);color:var(--fg);cursor:pointer;border:0}.lavish-attachment-remove{flex:0 0 auto;display:flex;align-items:center;justify-content:center;width:22px;height:22px;padding:0!important;border-radius:50%;background:transparent;color:var(--fg-faint);cursor:pointer;border:0}.lavish-attachment-remove:hover{background:var(--steel-700);color:var(--fg)}.lavish-attach-row{margin-top:8px}.lavish-attach{display:inline-flex;align-items:center;gap:6px;padding:6px 9px!important;background:var(--steel-700)!important;color:var(--fg)!important;font-size:12px!important}.lavish-attach:hover{background:var(--steel-600)!important}.lavish-reveal-marker{position:fixed;pointer-events:none;border:2px solid var(--accent);border-radius:4px;box-shadow:0 0 0 4px var(--mark-glow);animation:lavish-reveal-pulse 2.4s var(--ease,ease-out) forwards}.lavish-thread-highlight{position:fixed;pointer-events:none;border-radius:2px;background:transparent;box-shadow:inset 0 -1px 0 var(--mark-rest);transition:background-color 140ms ease-out,box-shadow 140ms ease-out}.lavish-thread-highlight.is-element{border-radius:3px;box-shadow:-3px 0 0 -1px var(--mark-rest)}.lavish-thread-highlight.is-active{background:var(--mark-active);box-shadow:inset 0 -2px 0 var(--mark-edge)}.lavish-thread-highlight.is-element.is-active{background:var(--mark-block);box-shadow:inset 0 0 0 1.5px var(--mark-edge),0 0 0 3px var(--mark-glow)}@media (prefers-reduced-motion:reduce){.lavish-thread-highlight,.lavish-annotation-card textarea,.lavish-annotation-card button{transition:none}}@keyframes lavish-reveal-pulse{0%{opacity:0}12%{opacity:1}70%{opacity:1}100%{opacity:0}}`;
    shadow.appendChild(style);
    return shadow;
  }

  function closeCard() {
    const hadCard = activeCardContext !== null;
    activeCardContext = null;
    activeCardTextarea = null;
    if (activeAttachments) {
      activeAttachments.destroy();
      activeAttachments = null;
    }
    if (shadow) {
      for (const el of [...shadow.querySelectorAll(".lavish-annotation-card")]) el.remove();
    }
    clearHighlight(hovered);
    clearHighlight(selected);
    hovered = null;
    clearTextHighlight();
    selected = null;
    // Only a card that was open has state to retire. Reporting `card: null` with nothing open
    // (a page declaring data-lavish-annotate="off" closes at boot) would overwrite a stored
    // draft the chrome has not replayed yet, because that replay waits for the frame's load event.
    if (hadCard) scheduleReviewStateReport();
  }

  // Apple platforms use Cmd where others use Ctrl, both for shortcut hints and link-follow clicks.
  function isApplePlatform() {
    return /Mac|iP(hone|ad|od)/.test(navigator.platform);
  }

  function showAnnotationCard(target, options = {}) {
    cancelPendingDraftRestore();
    const root = ensureShadow();
    closeCard();

    const c = options.context || context(target, { table: true });
    activeCardContext = c;
    let anchor = target;
    if (options.range) {
      highlightTextRange(options.range);
    } else {
      anchor = annotationTargetEl(target);
      selected = anchor;
      highlightElement(selected);
    }

    const rect = options.rect || (options.range ? options.range.getBoundingClientRect() : elementRect(anchor));
    const card = document.createElement("div");
    card.className = "lavish-annotation-card";
    const nodeLabel = c.tag === "mermaid-node" ? c.target?.label || c.text || "" : "";
    const isTableCell = c.target?.type === "table-cell";
    // The annotation targets the element that was clicked, which inside a table cell is often a
    // nested badge or code span. Say "cell" only when the cell itself was clicked; otherwise name
    // the clicked element and place it at the cell's coordinates. An unlabelled table names
    // nothing, so it falls back to the plain element heading rather than a dangling "cell: ".
    const isCellItself = isTableCell && (c.tag === "td" || c.tag === "th");
    const tableLabel = isTableCell ? [c.target?.rowLabel, c.target?.columnLabel].filter(Boolean).join(" → ") : "";
    const boardCard = c.target?.type === "board-card";
    const heading = boardCard
      ? "Comment on " + escapeAnnotationText(c.target?.title || "this card")
      : c.tag === "text"
        ? "Annotate text"
        : tableLabel
          ? isCellItself
            ? "Annotate cell: " + escapeAnnotationText(tableLabel)
            : "Annotate &lt;" + c.tag + "&gt; in " + escapeAnnotationText(tableLabel)
          : c.tag === "mermaid-node"
            ? "Annotate node" + (nodeLabel ? ": " + escapeAnnotationText(nodeLabel) : "")
            : "Annotate &lt;" + c.tag + "&gt;";
    const placeholder = boardCard
      ? "Tell the agent what to change about this card..."
      : c.tag === "text"
        ? "Tell the agent what to change about this text..."
        : isCellItself
          ? "Tell the agent what to change about this table cell..."
          : c.tag === "mermaid-node"
            ? "Tell the agent what to change about this diagram node..."
            : "Tell the agent what to change about this element...";
    card.innerHTML =
      '<div class="lavish-heading">' +
      heading +
      '</div><textarea placeholder="' +
      placeholder +
      '"></textarea><div class="lavish-attachments" data-attachments hidden></div>' +
      '<div class="lavish-attach-row"><button class="lavish-attach" type="button">' +
      '<svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="3" y="3" width="18" height="18" rx="2"/><circle cx="8.5" cy="8.5" r="1.5"/><path d="M21 15l-5-5L5 21"/></svg>' +
      "<span>Attach image</span></button>" +
      '<input class="lavish-attach-input" type="file" accept="' +
      ATTACHMENT_IMAGE_TYPES.accept +
      '" multiple hidden></div>' +
      '<div class="lavish-hint">Enter saves a draft &middot; Shift+Enter for a new line &middot; Esc to close' +
      '</div><div class="lavish-row"><button class="lavish-cancel" type="button">Cancel</button><button class="lavish-send" type="button">Save</button></div>';
    root.appendChild(card);

    // Clamp the card fully inside the viewport. Called again whenever its height
    // changes (attachment chip rows are added/removed) so a grown card never pushes
    // its Queue/Cancel buttons off the bottom of the frame (W3). The anchor `rect` is
    // captured once; only the card's own measured size varies between calls.
    function positionCard() {
      const left = Math.min(Math.max(12, rect.left), window.innerWidth - card.offsetWidth - 12);
      const top = Math.min(Math.max(12, rect.bottom + 8), window.innerHeight - card.offsetHeight - 12);
      card.style.left = left + "px";
      card.style.top = top + "px";
    }
    positionCard();

    const textarea = /** @type {HTMLTextAreaElement | null} */ (card.querySelector("textarea"));
    const cancelButton = /** @type {HTMLButtonElement | null} */ (card.querySelector(".lavish-cancel"));
    const sendButton = /** @type {HTMLButtonElement | null} */ (card.querySelector(".lavish-send"));
    const attachmentsList = /** @type {HTMLDivElement | null} */ (card.querySelector("[data-attachments]"));
    const attachButton = /** @type {HTMLButtonElement | null} */ (card.querySelector(".lavish-attach"));
    const attachInput = /** @type {HTMLInputElement | null} */ (card.querySelector(".lavish-attach-input"));
    const attachNotice = /** @type {HTMLDivElement | null} */ (card.querySelector(".lavish-hint"));
    if (!textarea || !cancelButton || !sendButton || !attachmentsList || !attachButton || !attachInput) return;
    activeCardTextarea = textarea;

    // The card has one notice line, shared by the neutral keyboard hint and by
    // attachment problems (the count cap, a stalled upload, a failed one). A rejected
    // drop is an error, so it must not inherit the hint's passive gray - it renders in
    // the error color until cleared, and clearing restores the hint rather than
    // leaving stale red text behind.
    const defaultHintHtml = attachNotice ? attachNotice.innerHTML : "";
    const notify = (message) => {
      if (!attachNotice) return;
      if (message) {
        attachNotice.textContent = message;
        attachNotice.classList.add("lavish-hint-alert");
      } else {
        attachNotice.innerHTML = defaultHintHtml;
        attachNotice.classList.remove("lavish-hint-alert");
      }
    };
    const attachments = makeAttachmentsController(attachmentsList, { notify, onLayout: positionCard });
    activeAttachments = attachments;

    attachButton.onclick = () => attachInput.click();
    attachInput.addEventListener("change", () => {
      attachments.addFiles(attachInput.files);
      attachInput.value = "";
    });
    textarea.addEventListener("paste", (event) => {
      const { images, keepTextPaste } = planClipboardPaste(event.clipboardData, ATTACHMENT_ACCEPTED_MIME);
      if (images.length && attachments.addFiles(images) && !keepTextPaste) event.preventDefault();
    });
    card.addEventListener("dragover", (event) => {
      // Accept ANY file drag so the drop lands on the card (and is preventable)
      // instead of the browser navigating to a dropped non-image.
      if (dataTransferHasFiles(event.dataTransfer)) {
        event.preventDefault();
        card.classList.add("is-dropping");
      }
    });
    card.addEventListener("dragleave", (event) => {
      if (event.target === card) card.classList.remove("is-dropping");
    });
    card.addEventListener("drop", (event) => {
      // Intercept every drop over the card so a dropped PDF/other file can never
      // navigate the frame away, then partial-accept: attach the images and raise
      // one UNSUPPORTED_TYPE chip per file that cannot be attached.
      event.preventDefault();
      card.classList.remove("is-dropping");
      const { images, unsupported } = partitionDroppedFiles(event.dataTransfer, ATTACHMENT_ACCEPTED_MIME);
      if (images.length) attachments.addFiles(images);
      if (unsupported.length) attachments.rejectUnsupportedBatch(unsupported);
      // Some drags expose no enumerable files or items (only a "Files" type hint),
      // so nothing can be partitioned; still tell the user the drop was refused.
      if (!images.length && !unsupported.length && dataTransferHasFiles(event.dataTransfer)) {
        attachments.rejectUnsupported("file");
      }
    });

    // Try to queue the card. Returns true only if a prompt was actually queued, so
    // the caller knows whether a follow-up "send now" should fire. Gates on any
    // still-uploading attachment (R2.4): queuing then would silently drop it, so we
    // keep the card open and tell the user to wait instead. Also gates on any errored
    // attachment (W2): collectReady drops errors and closeCard tears down the card, so
    // queuing would discard the failed image and its retry/remove UI - keep the card
    // open so the user can retry or explicitly remove it first.
    function tryQueue() {
      if (attachments.hasPending()) {
        attachments.setQueueBlocked(true);
        return false;
      }
      if (attachments.hasErrors()) {
        attachments.setQueueBlocked(true);
        return false;
      }
      attachments.setQueueBlocked(false);
      const prompt = textarea.value.trim();
      const readyAttachments = attachments.collectReady();
      // Allow an image-only annotation (the element/target still identifies what it
      // refers to), but never queue an empty card.
      if (prompt || readyAttachments.length) {
        queuePrompt(prompt, { ...c, queueKey: "", attachments: readyAttachments });
      }
      closeCard();
      return true;
    }

    cancelButton.onclick = closeCard;
    // Saving queues a draft in the chrome's comments margin. Nothing reaches the agent until the
    // reviewer presses Send to agent there, which delivers every draft in one batch.
    sendButton.onclick = () => {
      tryQueue();
    };
    textarea.addEventListener("keydown", (event) => {
      // WebKit fires compositionend before the IME-confirming keydown, leaving only keyCode 229 to mark it.
      if (event.key === "Enter" && !event.shiftKey && !event.isComposing && event.keyCode !== 229) {
        event.preventDefault();
        tryQueue();
      } else if (event.key === "Escape" && !event.isComposing && event.keyCode !== 229) {
        event.preventDefault();
        if (attachments.hasPending() || attachments.hasErrors()) return;
        if (textarea.value.trim() || attachments.hasReady()) tryQueue();
        else closeCard();
      }
    });
    // Unsent annotation text is review context Hilight owns, so it is reported to the chrome and
    // replayed after a live reload.
    textarea.addEventListener("input", scheduleReviewStateReport);
    if (typeof options.restoreText === "string") {
      textarea.value = options.restoreText;
      // Re-report immediately so restored text survives a second reload too, rather than only
      // living until the next keystroke.
      scheduleReviewStateReport();
    }
    setTimeout(() => textarea.focus(), 0);
  }

  function dataTransferHasFiles(dataTransfer) {
    if (!dataTransfer) return false;
    if ((dataTransfer.files || []).length) return true;
    for (const item of dataTransfer.items || []) {
      if (item.kind === "file") return true;
    }
    return (dataTransfer.types || []).includes?.("Files");
  }

  // Asks the chrome to mirror the page's live title and/or icon onto the outer browser tab. The
  // chrome owns the validation (length cap, SVG data: icons only); a string sets the field, `null`
  // restores what the tab loaded with, and a field left out stays as it is.
  /** @param {{ title?: string | null, icon?: string | null }} [meta] */
  function setDocumentMeta(meta) {
    /** @type {{ title?: string | null, icon?: string | null }} */
    const payload = {};
    for (const field of /** @type {const} */ (["title", "icon"])) {
      const value = meta?.[field];
      if (typeof value === "string" || value === null) payload[field] = value;
    }
    postArtifactMessage("lavish:documentMeta", payload);
  }

  /** @type {Window & { lavish?: unknown }} */ (window).lavish = {
    queuePrompt,
    sendQueuedPrompts,
    endSession,
    getQueuedPrompts: () => [],
    setStatus: (message) => postArtifactMessage("lavish:status", { message: String(message) }),
    setDocumentMeta,
    snapshot,
  };

  // Margin comment highlights are overlays inside Hilight's excluded shadow root. They never wrap or
  // modify artifact text, and a text range must still match its saved selection exactly.
  let threadAnchors = [];
  let threadPositions = [];
  let threadHoverId = "";
  let threadActiveId = "";
  let threadLayoutFrame = 0;
  let lastThreadGeometry = "";
  const threadResizeObserver = typeof ResizeObserver === "function" ? new ResizeObserver(scheduleThreadLayout) : null;
  const threadMutationObserver =
    typeof MutationObserver === "function" ? new MutationObserver(scheduleThreadLayout) : null;
  const threadMarkers = new Map();

  function threadRange(anchor) {
    const target = anchor.target;
    if (target?.type !== "text-range") return null;
    function boundary(saved) {
      if (!saved || !Array.isArray(saved.path)) return null;
      let node = /** @type {Node | null} */ (safeQuerySelector(saved.selector));
      for (const index of saved.path) node = node?.childNodes[index] || null;
      return node ? { node, offset: saved.offset } : null;
    }
    const start = boundary(target.start);
    const end = boundary(target.end);
    if (!start || !end) return null;
    try {
      const range = document.createRange();
      range.setStart(start.node, start.offset);
      range.setEnd(end.node, end.offset);
      if (range.collapsed || range.toString().trim().replace(/\s+/g, " ") !== target.text) return null;
      return range;
    } catch {
      return null;
    }
  }

  function paintActiveThread() {
    for (const [id, markers] of threadMarkers) {
      for (const marker of markers) marker.classList.toggle("is-active", id === threadActiveId);
    }
  }

  function layoutThreadAnchors() {
    threadLayoutFrame = 0;
    const root = threadAnchors.length ? ensureShadow() : null;
    const positions = [];
    threadPositions = [];
    for (const anchor of threadAnchors) {
      const isText = anchor.target?.type === "text-range";
      const element = isText ? null : safeQuerySelector(anchor.selector);
      const range = isText ? threadRange(anchor) : null;
      const rects = range ? [...range.getClientRects()] : element && !isLavishUi(element) ? [elementRect(element)] : [];
      const visible = rects.filter((rect) => rect.width > 0 && rect.height > 0);
      positions.push({
        id: anchor.id,
        top: visible.length ? Math.round(visible[0].top) : null,
        missing: !visible.length,
      });
      threadPositions.push({ id: anchor.id, element, rects: visible });
      let markers = threadMarkers.get(anchor.id);
      if (!markers) {
        markers = [];
        threadMarkers.set(anchor.id, markers);
      }
      while (markers.length > visible.length) markers.pop().remove();
      for (let i = 0; i < visible.length; i++) {
        if (!markers[i]) {
          const marker = document.createElement("div");
          marker.className = "lavish-thread-highlight" + (isText ? "" : " is-element");
          marker.dataset.threadId = anchor.id;
          root.appendChild(marker);
          markers.push(marker);
        }
        const rect = visible[i];
        Object.assign(markers[i].style, {
          left: rect.left + "px",
          top: rect.top + "px",
          width: rect.width + "px",
          height: rect.height + "px",
        });
      }
    }
    paintActiveThread();
    if (board) {
      /** @type {Record<string, number>} */
      const counts = {};
      for (const position of threadPositions) {
        const id = position.element ? boardCardId(boardCardOf(position.element)) : "";
        if (id) counts[id] = (counts[id] || 0) + 1;
      }
      const serializedCounts = JSON.stringify(counts);
      if (serializedCounts !== board.lastThreads) {
        board.lastThreads = serializedCounts;
        postToBoard({ type: "hilight-board:threads", counts });
      }
    }
    const serialized = JSON.stringify(positions);
    if (serialized !== lastThreadGeometry) {
      lastThreadGeometry = serialized;
      postArtifactMessage("lavish:threadGeometry", { positions });
    }
  }

  function scheduleThreadLayout() {
    if (!threadAnchors.length || threadLayoutFrame) return;
    threadLayoutFrame = window.requestAnimationFrame(layoutThreadAnchors);
  }
  window.addEventListener("scroll", scheduleThreadLayout, { capture: true, passive: true });
  window.addEventListener("resize", scheduleThreadLayout, { passive: true });
  document.fonts?.addEventListener?.("loadingdone", scheduleThreadLayout);

  function setThreadAnchors(anchors) {
    threadAnchors = (Array.isArray(anchors) ? anchors : []).filter(
      (anchor) => anchor && typeof anchor.id === "string" && typeof anchor.selector === "string",
    );
    const ids = new Set(threadAnchors.map((anchor) => anchor.id));
    for (const [id, markers] of threadMarkers) {
      if (ids.has(id)) continue;
      for (const marker of markers) marker.remove();
      threadMarkers.delete(id);
    }
    threadResizeObserver?.disconnect();
    threadMutationObserver?.disconnect();
    if (threadAnchors.length) {
      threadResizeObserver?.observe(document.documentElement);
      if (document.body) {
        threadMutationObserver?.observe(document.body, {
          subtree: true,
          childList: true,
          characterData: true,
          attributes: true,
        });
      }
    }
    if (threadLayoutFrame) window.cancelAnimationFrame(threadLayoutFrame);
    threadLayoutFrame = 0;
    lastThreadGeometry = threadAnchors.length ? lastThreadGeometry : "";
    layoutThreadAnchors();
  }

  function pointInRects(event, rects) {
    return rects.some(
      (rect) =>
        event.clientX >= rect.left &&
        event.clientX <= rect.right &&
        event.clientY >= rect.top &&
        event.clientY <= rect.bottom,
    );
  }

  // The smallest highlight under the pointer wins, so a selection inside a commented block is
  // reachable. Clicks are stricter than hover: an element comment takes a click only on that exact
  // element, so the rest of a commented block can still be annotated.
  function threadAtPoint(event, forClick = false) {
    if (isLavishUi(event.target) || isInteractiveControl(event.target) || isLavishAction(event.target)) return "";
    let id = "";
    let area = Infinity;
    const clicked = forClick ? annotationTargetEl(event.target) : null;
    for (const position of threadPositions) {
      if (!position.rects.length) continue;
      // Text-range threads have no element, so a click falls back to the highlighted rects; a click
      // on a child of a commented element (a <b> inside a card) still counts as that element.
      const hit =
        forClick && position.element
          ? clicked === position.element || position.element.contains(event.target)
          : pointInRects(event, position.rects);
      if (!hit) continue;
      for (const rect of position.rects) {
        const candidateArea = rect.width * rect.height;
        if (candidateArea <= area) {
          id = position.id;
          area = candidateArea;
        }
      }
    }
    return id;
  }

  function setThreadHover(id) {
    if (id === threadHoverId) return;
    threadHoverId = id;
    threadActiveId = id;
    paintActiveThread();
    postArtifactMessage("lavish:threadHover", { id });
  }

  document.addEventListener("mousemove", (event) => setThreadHover(threadAtPoint(event)), { passive: true });
  document.addEventListener("mouseleave", () => setThreadHover(""));
  // Registered before the annotation click handler, so in annotate mode a click on a commented
  // passage opens its thread instead of a second, unrelated comment. Explore mode keeps the page's
  // own click behaviour.
  document.addEventListener(
    "click",
    (event) => {
      if (!threadPositions.length || window.getSelection()?.toString().trim()) return;
      const id = threadAtPoint(event, true);
      if (!id) return;
      if (annotationMode) {
        event.preventDefault();
        event.stopImmediatePropagation();
      }
      postArtifactMessage("lavish:focusThread", { id });
    },
    true,
  );

  window.addEventListener("message", (event) => {
    // The chrome is the only legitimate sender. This listener is on `window`, so
    // without the source check the artifact could post to itself and drive the SDK.
    if (event.source !== parent) return;
    const msg = event.data || {};
    if (msg.type === "lavish:setAnnotationMode") setAnnotationMode(msg.enabled);
    if (msg.type === "lavish:attachmentResult") {
      if (!isTrustedAttachmentResult(event, { parentWindow: parent, nonce: ATTACHMENT_NONCE })) return;
      activeAttachments?.handleResult(msg.localId, msg.ok, msg.id, msg.error);
    }
    if (msg.type === "lavish:requestSnapshot") {
      postArtifactMessage("lavish:snapshot", {
        snapshot: snapshot(),
        snapshot_request_id: typeof msg.snapshot_request_id === "string" ? msg.snapshot_request_id : "",
      });
    }
    if (msg.type === "lavish:restoreScroll") {
      window.scrollTo(Number(msg.x) || 0, Number(msg.y) || 0);
    }
    if (msg.type === "lavish:restoreReviewState") restoreReviewState(msg.state);
    if (msg.type === "lavish:threadAnchors") setThreadAnchors(msg.anchors);
    if (msg.type === "lavish:activeThread") {
      threadActiveId = String(msg.id || "");
      paintActiveThread();
    }
    if (msg.type === "lavish:revealThread") {
      const anchor = threadAnchors.find((anchor) => anchor.id === msg.id);
      if (anchor) revealElement(anchor.selector);
    }
    if (msg.type === "lavish:revealElement") revealElement(msg.selector);
    if (msg.type === "lavish:scrollBy") window.scrollBy({ top: Number(msg.dy) || 0, left: 0, behavior: "instant" });
    if (msg.type === "lavish:queuedAnchors") {
      queuedAnchorSelectors = new Set(Array.isArray(msg.selectors) ? msg.selectors.map(String) : []);
    }
    if (msg.type === "lavish:annotateElement" && annotationMode) {
      const target = safeQuerySelector(msg.selector);
      if (target) showAnnotationCard(target);
    }
  });

  // Bring a warning's element into view and flash it. The marker is Hilight UI, so it is excluded
  // from the layout audit and never becomes a finding of its own.
  let clearRevealMarker = () => {};
  function revealElement(selector) {
    clearRevealMarker();
    const target = selector === "html" ? document.documentElement : safeQuerySelector(selector);
    if (!(target instanceof Element)) return;
    const boardCard = boardCardOf(target);
    if (boardCard) {
      postToBoard({ type: "hilight-board:reveal", card: boardCardId(boardCard) });
      return;
    }
    const reducedMotion = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    target.scrollIntoView({ block: "center", inline: "center", behavior: reducedMotion ? "instant" : "smooth" });
    const root = ensureShadow();
    const marker = document.createElement("div");
    marker.className = "lavish-reveal-marker";
    if (reducedMotion) marker.style.animation = "none";
    root.appendChild(marker);
    let frame = 0;
    const timeout = window.setTimeout(() => clearRevealMarker(), 2400);
    clearRevealMarker = () => {
      window.cancelAnimationFrame(frame);
      window.clearTimeout(timeout);
      marker.remove();
      clearRevealMarker = () => {};
    };
    // Follow smooth scrolling, nested scrollports, and layout/viewport changes for the whole
    // flash. A single pre-scroll rect is stale as soon as the browser starts scrolling.
    function positionMarker() {
      if (!target.isConnected) {
        clearRevealMarker();
        return;
      }
      const rect = target.getBoundingClientRect();
      marker.style.left = rect.left + "px";
      marker.style.top = rect.top + "px";
      marker.style.width = Math.max(rect.width, 4) + "px";
      marker.style.height = Math.max(rect.height, 4) + "px";
      frame = window.requestAnimationFrame(positionMarker);
    }
    positionMarker();
  }

  // Capture phase so the mode hotkey fires no matter where focus is inside the artifact -
  // including a checkbox, button, link, or the annotation-card textarea - without disturbing
  // normal typing. This SDK doesn't own the mode state; it asks the chrome to toggle the same
  // state the on-screen switch drives, via the same postMessage protocol as setAnnotationMode.
  document.addEventListener(
    "keydown",
    (event) => {
      if (!isModeToggleHotkeyEvent(event)) return;
      event.preventDefault();
      postArtifactMessage("lavish:toggleAnnotationMode");
    },
    true,
  );

  // Report scroll position to the chrome so it can be restored across hot reloads.
  // The iframe is sandboxed without same-origin, so the chrome can't read scrollY directly.
  let scrollFrame = 0;
  window.addEventListener(
    "scroll",
    () => {
      if (scrollFrame) return;
      scrollFrame = window.requestAnimationFrame(() => {
        scrollFrame = 0;
        postArtifactMessage("lavish:scroll", { x: window.scrollX, y: window.scrollY });
      });
    },
    { passive: true },
  );

  document.addEventListener(
    "mouseover",
    (event) => {
      if (
        !annotationMode ||
        isLavishUi(event.target) ||
        isLavishAction(event.target) ||
        isInteractiveControl(event.target)
      )
        return;
      const target = annotationTargetEl(event.target);
      if (target === selected) return;
      if (hovered && hovered !== selected) clearHighlight(hovered);
      hovered = target;
      highlightElement(hovered);
    },
    true,
  );

  document.addEventListener(
    "mouseout",
    () => {
      if (hovered && hovered !== selected) {
        clearHighlight(hovered);
        hovered = null;
      }
    },
    true,
  );

  document.addEventListener(
    "mouseup",
    (event) => {
      if (
        !annotationMode ||
        isLavishUi(event.target) ||
        isLavishAction(event.target) ||
        isInteractiveControl(event.target)
      )
        return;

      const c = textSelectionContext(document.getSelection());
      if (!c) return;

      ignoreNextClick = true;
      showAnnotationCard(c.element, { context: c, range: c.range });
    },
    true,
  );

  document.addEventListener(
    "click",
    (event) => {
      if (
        !annotationMode ||
        isLavishUi(event.target) ||
        isLavishAction(event.target) ||
        isInteractiveControl(event.target)
      )
        return;
      // Cmd-click (macOS) or Ctrl-click (elsewhere) on a link follows it (the browser opens a new
      // tab) instead of annotating, so links stay usable without leaving annotate mode. Meta off
      // macOS is the Super/Windows key, not a follow gesture, so it annotates like a plain click.
      // Checked before the queued-note branch so the modifier always wins, and it clears a pending
      // text-selection swallow so the next plain click is not eaten.
      const followModifier = isApplePlatform() ? event.metaKey : event.ctrlKey;
      if (followModifier && /** @type {Element} */ (event.target)?.closest?.("a[href]")) {
        ignoreNextClick = false;
        return;
      }
      event.preventDefault();
      event.stopPropagation();
      if (ignoreNextClick) {
        ignoreNextClick = false;
        return;
      }
      // The clicked element's own selector, plus its diagram node's, so any click inside a node
      // finds the node's note again. A table cell's note stays on the exact element clicked.
      const clicked = queuedAnchorSelectors.size ? context(event.target) : null;
      const node = clicked?.target?.type === "mermaid-node" ? clicked.target.selector : "";
      const selector = [clicked?.selector, node].find((candidate) => candidate && queuedAnchorSelectors.has(candidate));
      if (selector) {
        closeCard();
        postArtifactMessage("lavish:editQueuedAnchor", { selector });
        return;
      }
      showAnnotationCard(event.target);
    },
    true,
  );

  setAnnotationMode(annotationMode);
  // Report the page default once; subsequent mode changes belong to the chrome.
  postArtifactMessage("lavish:annotationMode", { enabled: initialAnnotationMode });
  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", startLayoutAudit, { once: true });
  } else {
    startLayoutAudit();
  }

  // Mermaid renders asynchronously (and can re-render on theme/resize), so we
  // enhance on load, again shortly after, and whenever the DOM adds new SVGs.
  mountBoard();
  enhanceMermaid();
  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", mountBoard, { once: true });
    document.addEventListener("DOMContentLoaded", enhanceMermaid, { once: true });
  }
  const mermaidObserver = new MutationObserver(() => scheduleMermaidEnhance());
  mermaidObserver.observe(document.documentElement, { childList: true, subtree: true });

  // Report the agent-declared revision registry so the chrome can offer its
  // legend. Read-only: the SDK never marks up the page for it, because a
  // highlight painted here would make the served artifact differ from the file
  // opened without Hilight. The message is sent even when the artifact declares
  // nothing, so a reload that removed the registry clears a stale legend.
  function reportArtifactRevisions() {
    let payload = { revisions: [], marks: [] };
    try {
      payload = readArtifactRevisions(document);
    } catch {
      // A malformed registry costs the reader a legend, never the review.
    }
    postArtifactMessage("lavish:revisions", payload);
  }
  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", reportArtifactRevisions, { once: true });
  } else {
    reportArtifactRevisions();
  }
}
