import assert from "node:assert/strict";
import test from "node:test";

import {
  canScrollClearOfPinned,
  classifyMaterialRectEscape,
  classifySevereTextOverflow,
  deriveLavishQueueKey,
  findStableLayoutFindings,
  isMaterialPageOverflow,
  isModeToggleHotkeyEvent,
  isNativeInteractiveControl,
  isNearTotalOcclusion,
  permanentlyShownSpan,
  reachableScrollSpan,
} from "../src/artifact-sdk.js";

function node(tag, attrs = {}, children = []) {
  const el = {
    tagName: tag.toUpperCase(),
    nodeName: tag.toUpperCase(),
    nodeType: 1,
    parentElement: null,
    children: [],
    getAttribute(name) {
      return Object.hasOwn(attrs, name) ? attrs[name] : null;
    },
    closest(selector) {
      let current = this;
      while (current) {
        if (matchesSelectorList(current, selector)) return current;
        current = current.parentElement;
      }
      return null;
    },
    matches(selector) {
      return matchesSelectorList(this, selector);
    },
    contains(other) {
      let current = other;
      while (current) {
        if (current === this) return true;
        current = current.parentElement;
      }
      return false;
    },
  };
  if (attrs.id) el.id = attrs.id;
  if (attrs.name) el.name = attrs.name;
  if (attrs.type) el.type = attrs.type;
  if (attrs.value) el.value = attrs.value;
  for (const child of children) append(el, child);
  return el;
}

function append(parent, child) {
  child.parentElement = parent;
  parent.children.push(child);
  return child;
}

function matchesSelectorList(el, selectorList) {
  return selectorList.split(",").some((selector) => matchesSelector(el, selector.trim()));
}

function matchesSelector(el, selector) {
  if (selector === "form" || selector === "fieldset") return el.tagName.toLowerCase() === selector;
  if (selector === "[data-lavish-question]") return el.getAttribute("data-lavish-question") !== null;
  if (selector === "[contenteditable]:not([contenteditable='false'])") {
    const value = el.getAttribute("contenteditable");
    return value !== null && value !== "false";
  }
  if (selector === "a[href]") return el.tagName.toLowerCase() === "a" && el.getAttribute("href") !== null;
  const attributeValue = selector.match(/^\[([a-z-]+)='([^']*)'\]$/i);
  if (attributeValue) return el.getAttribute(attributeValue[1]) === attributeValue[2];
  if (/^[a-z]+$/i.test(selector)) return el.tagName.toLowerCase() === selector.toLowerCase();
  return false;
}

test("isNativeInteractiveControl leaves details body descendants annotatable", () => {
  const summaryChild = node("span");
  const summary = node("summary", {}, [summaryChild]);
  const bodyText = node("span");
  const bodyLink = node("a", { href: "#target" });
  const body = node("div", {}, [bodyText, bodyLink]);
  const details = node("details", { open: "" }, [summary, body]);

  assert.equal(isNativeInteractiveControl(summaryChild), true);
  assert.equal(isNativeInteractiveControl(details), false);
  assert.equal(isNativeInteractiveControl(bodyText), false);
  assert.equal(isNativeInteractiveControl(bodyLink), false);
});

test("isNativeInteractiveControl passes through interactive ARIA widgets and their descendants", () => {
  for (const role of [
    "button",
    "checkbox",
    "combobox",
    "menuitem",
    "menuitemcheckbox",
    "menuitemradio",
    "option",
    "radio",
    "switch",
    "tab",
    "treeitem",
  ]) {
    const label = node("span");
    const widget = node("div", { role }, [label]);
    node("div", {}, [widget]);

    assert.equal(isNativeInteractiveControl(widget), true, role);
    assert.equal(isNativeInteractiveControl(label), true, role);
  }
});

test("isNativeInteractiveControl leaves ARIA content and link roles annotatable", () => {
  for (const role of ["link", "menu", "listbox", "dialog", "region", "presentation"]) {
    assert.equal(isNativeInteractiveControl(node("div", { role })), false, role);
  }
});

test("isNativeInteractiveControl leaves anchors with a widget role annotatable", () => {
  for (const role of ["menuitem", "tab", "button"]) {
    const label = node("span");
    const anchor = node("a", { href: "/details", role }, [label]);
    node("div", {}, [anchor]);

    assert.equal(isNativeInteractiveControl(anchor), false, role);
    assert.equal(isNativeInteractiveControl(label), false, role);
  }
});

test("isNativeInteractiveControl leaves a link inside a widget annotatable", () => {
  const label = node("span");
  const link = node("a", { href: "/details" }, [label]);
  const sibling = node("span");
  const widget = node("div", { role: "menuitem" }, [link, sibling]);

  assert.equal(isNativeInteractiveControl(link), false);
  assert.equal(isNativeInteractiveControl(label), false);
  assert.equal(isNativeInteractiveControl(widget), true);
  assert.equal(isNativeInteractiveControl(sibling), true);
});

test("isNativeInteractiveControl passes through a widget inside a link", () => {
  const label = node("span");
  const widget = node("span", { role: "button" }, [label]);
  node("a", { href: "/details" }, [widget]);

  assert.equal(isNativeInteractiveControl(widget), true);
  assert.equal(isNativeInteractiveControl(label), true);
});

test("isNativeInteractiveControl allows details as a text selection ancestor", () => {
  const firstParagraph = node("p");
  const secondParagraph = node("p");
  const details = node("details", { open: "" }, [node("summary", {}, [node("span")]), firstParagraph, secondParagraph]);

  assert.equal(isNativeInteractiveControl(details), false);
  assert.equal(isNativeInteractiveControl(firstParagraph), false);
  assert.equal(isNativeInteractiveControl(secondParagraph), false);
});

test("deriveLavishQueueKey uses explicit queueKey first", () => {
  const input = node("input", { type: "radio", name: "plan" });

  assert.equal(deriveLavishQueueKey(input, { queueKey: "deployment-plan" }), "deployment-plan");
});

test("deriveLavishQueueKey allows explicit empty queueKey to suppress derivation", () => {
  const button = node("button");
  node("section", { "data-lavish-question": "deployment-plan" }, [button]);

  assert.equal(deriveLavishQueueKey(button, { queueKey: "" }), "");
});

test("deriveLavishQueueKey groups controls inside data-lavish-question", () => {
  const first = node("button");
  const second = node("button");
  node("section", { "data-lavish-question": "deployment-plan" }, [first, second]);

  assert.equal(deriveLavishQueueKey(first), "question:deployment-plan");
  assert.equal(deriveLavishQueueKey(second), "question:deployment-plan");
});

test("deriveLavishQueueKey groups radio options by scoped group name", () => {
  const planA = node("input", { id: "plan-a", type: "radio", name: "plan", value: "A" });
  const planB = node("input", { id: "plan-b", type: "radio", name: "plan", value: "B" });
  node("form", { id: "deploy" }, [planA, planB]);

  assert.equal(deriveLavishQueueKey(planA), "radio:form:deploy:plan");
  assert.equal(deriveLavishQueueKey(planB), "radio:form:deploy:plan");
});

test("deriveLavishQueueKey keeps same radio names independent across scopes", () => {
  const first = node("input", { type: "radio", name: "plan", value: "A" });
  const second = node("input", { type: "radio", name: "plan", value: "B" });
  node("form", { id: "deploy-one" }, [first]);
  node("form", { id: "deploy-two" }, [second]);

  assert.notEqual(deriveLavishQueueKey(first), deriveLavishQueueKey(second));
});

test("deriveLavishQueueKey does not infer plain button grouping without question metadata", () => {
  const button = node("button");

  assert.equal(deriveLavishQueueKey(button), "");
});

test("deriveLavishQueueKey keys checkbox toggles per checkbox, not per group", () => {
  const first = node("input", { type: "checkbox", name: "feature", value: "search" });
  const second = node("input", { type: "checkbox", name: "feature", value: "billing" });
  node("form", { id: "features" }, [first, second]);

  assert.notEqual(deriveLavishQueueKey(first), deriveLavishQueueKey(second));
});

test("deriveLavishQueueKey does not collide checkbox default values", () => {
  const first = node("input", { id: "search", type: "checkbox", name: "feature" });
  const second = node("input", { id: "billing", type: "checkbox", name: "feature" });
  first.value = "on";
  second.value = "on";
  node("form", { id: "features" }, [first, second]);

  assert.notEqual(deriveLavishQueueKey(first), deriveLavishQueueKey(second));
});

test("deriveLavishQueueKey keys named selects as fields", () => {
  const select = node("select", { name: "region" });
  node("form", { id: "deploy" }, [select]);

  assert.equal(deriveLavishQueueKey(select), "field:form:deploy:region");
});

test("classifySevereTextOverflow ignores font ink that stays within the rendered line box", () => {
  const finding = classifySevereTextOverflow({
    fragments: [{ left: 0, right: 400, top: 0, bottom: 68, width: 400, height: 68 }],
    box: { left: 0, right: 400, top: 0, bottom: 68 },
    overflowX: "visible",
    overflowY: "visible",
  });

  assert.equal(finding, null);
});

test("classifySevereTextOverflow ignores tiny text-box excursions", () => {
  const finding = classifySevereTextOverflow({
    fragments: [{ left: 0, right: 300, top: 0, bottom: 70, width: 300, height: 70 }],
    box: { left: 0, right: 300, top: 0, bottom: 68 },
    overflowX: "visible",
    overflowY: "visible",
  });

  assert.equal(finding, null);
});

test("classifySevereTextOverflow ignores centered display glyph ink outside a visible line box", () => {
  const finding = classifySevereTextOverflow({
    fragments: [{ left: 0, right: 600, top: -37, bottom: 203, width: 600, height: 240 }],
    box: { left: 0, right: 600, top: 0, bottom: 166 },
    overflowX: "visible",
    overflowY: "visible",
  });

  assert.equal(finding, null);
});

test("classifySevereTextOverflow ignores a partial vertical line excursion whose center remains visible", () => {
  const finding = classifySevereTextOverflow({
    fragments: [{ left: 0, right: 280, top: 0, bottom: 20, width: 280, height: 20 }],
    box: { left: 0, right: 300, top: 0, bottom: 14 },
    overflowX: "hidden",
    overflowY: "hidden",
  });

  assert.equal(finding, null);
});

test("classifySevereTextOverflow reports a complete line clipped below a fixed box", () => {
  const finding = classifySevereTextOverflow({
    fragments: [
      { left: 0, right: 280, top: 0, bottom: 20, width: 280, height: 20 },
      { left: 0, right: 250, top: 24, bottom: 44, width: 250, height: 20 },
    ],
    box: { left: 0, right: 300, top: 0, bottom: 22 },
    overflowX: "hidden",
    overflowY: "hidden",
  });

  assert.deepEqual(finding, { axis: "vertical", kind: "clipped-text", overflowPx: 22 });
});

test("classifySevereTextOverflow reports a wrapped label spilling beyond its visible box", () => {
  const finding = classifySevereTextOverflow({
    fragments: [
      { left: 4, right: 56, top: 2, bottom: 18, width: 52, height: 16 },
      { left: 4, right: 54, top: 20, bottom: 36, width: 50, height: 16 },
    ],
    box: { left: 0, right: 62, top: 0, bottom: 24 },
    overflowX: "visible",
    overflowY: "visible",
  });

  assert.deepEqual(finding, { axis: "vertical", kind: "clipped-text", overflowPx: 12 });
});

test("classifySevereTextOverflow suppresses explicit truncation and visually hidden accessibility text", () => {
  const base = {
    fragments: [{ left: 0, right: 300, top: 0, bottom: 20, width: 300, height: 20 }],
    box: { left: 0, right: 120, top: 0, bottom: 20 },
    overflowX: "hidden",
    overflowY: "hidden",
  };

  assert.equal(classifySevereTextOverflow({ ...base, isTruncated: true }), null);
  assert.equal(classifySevereTextOverflow({ ...base, isVisuallyHidden: true }), null);
});

test("classifyMaterialRectEscape detects both clipped starts and ends", () => {
  assert.deepEqual(
    classifyMaterialRectEscape({
      rect: { left: -30, right: 70, top: 0, bottom: 40, width: 100, height: 40 },
      boundary: { left: 0, right: 390, top: 0, bottom: 844 },
      axes: ["horizontal"],
    }),
    { axis: "horizontal", side: "start", overflowPx: 30 },
  );
  assert.deepEqual(
    classifyMaterialRectEscape({
      rect: { left: 350, right: 430, top: 0, bottom: 40, width: 80, height: 40 },
      boundary: { left: 0, right: 390, top: 0, bottom: 844 },
      axes: ["horizontal"],
    }),
    { axis: "horizontal", side: "end", overflowPx: 40 },
  );
});

test("classifyMaterialRectEscape suppresses tiny boundary excursions", () => {
  assert.equal(
    classifyMaterialRectEscape({
      rect: { left: -2, right: 98, top: 0, bottom: 40, width: 100, height: 40 },
      boundary: { left: 0, right: 390, top: 0, bottom: 844 },
    }),
    null,
  );
});

test("isMaterialPageOverflow requires a material escape containing meaningful content", () => {
  assert.equal(isMaterialPageOverflow({ overflowPx: 5, viewportWidth: 390, hasEscapedContent: true }), false);
  assert.equal(isMaterialPageOverflow({ overflowPx: 252, viewportWidth: 390, hasEscapedContent: false }), false);
  assert.equal(isMaterialPageOverflow({ overflowPx: 252, viewportWidth: 390, hasEscapedContent: true }), true);
});

test("findStableLayoutFindings keeps only severe roots present in both samples", () => {
  const first = [
    { selector: "html", kind: "page-horizontal-overflow", axis: "horizontal", severity: "error" },
    { selector: ".moving", kind: "clipped-text", axis: "horizontal", severity: "error" },
  ];
  const second = [
    { selector: "html", kind: "page-horizontal-overflow", axis: "horizontal", severity: "error" },
    { selector: ".late", kind: "clipped-text", axis: "vertical", severity: "error" },
  ];

  assert.deepEqual(findStableLayoutFindings(first, second), [second[0]]);
});

test("isNearTotalOcclusion requires enough samples and at least ninety percent coverage", () => {
  assert.equal(isNearTotalOcclusion({ occludedSamples: 9, totalSamples: 10 }), true);
  assert.equal(isNearTotalOcclusion({ occludedSamples: 8, totalSamples: 10 }), false);
  assert.equal(isNearTotalOcclusion({ occludedSamples: 4, totalSamples: 4 }), false);
});

// A 900px window that the page can scroll `up` and `down` from where it is now.
const windowLevel = (up, down) => ({ top: 0, bottom: 900, up, down });

test("canScrollClearOfPinned clears only lines the reader can scroll out from under a pinned element", () => {
  const bottomBar = { top: 804, bottom: 900 };
  const row = { top: 830, bottom: 850 };
  // A long page: scrolling down lifts the row above a fixed bottom bar.
  assert.equal(canScrollClearOfPinned({ ...row, levels: [windowLevel(0, 1200)], cover: bottomBar }), true);
  // A page that cannot scroll leaves the row under the bar.
  assert.equal(canScrollClearOfPinned({ ...row, levels: [windowLevel(0, 0)], cover: bottomBar }), false);
  // A page that scrolls, but not far enough to lift the whole line above the bar.
  assert.equal(canScrollClearOfPinned({ ...row, levels: [windowLevel(0, 30)], cover: bottomBar }), false);
  // Scrolled to the end: the row can only move down and out of the window, so it stays covered.
  assert.equal(canScrollClearOfPinned({ ...row, levels: [windowLevel(2000, 0)], cover: bottomBar }), false);

  // A sticky header after a restored scroll: scrolling back up lowers the text below it.
  const header = { top: 0, bottom: 56 };
  const line = { top: 20, bottom: 44 };
  assert.equal(canScrollClearOfPinned({ ...line, levels: [windowLevel(400, 0)], cover: header }), true);
  // At the top of the page there is nothing to scroll back to.
  assert.equal(canScrollClearOfPinned({ ...line, levels: [windowLevel(0, 400)], cover: header }), false);

  // A pinned layer over the whole window can never be scrolled clear.
  const everything = { top: 0, bottom: 900 };
  assert.equal(
    canScrollClearOfPinned({ top: 400, bottom: 420, levels: [windowLevel(500, 500)], cover: everything }),
    false,
  );
});

test("canScrollClearOfPinned keeps a line inside every scroller it scrolls through", () => {
  // A log spanning y=100 to 800 is already at its end, and a fixed bar covers y=720 to 800. Scrolling
  // the log back up only moves its last row below y=800, where the log clips it: still covered.
  const log = { top: 100, bottom: 800, up: 2000, down: 0 };
  const lastRow = { top: 760, bottom: 780 };
  const bar = { top: 720, bottom: 800 };
  assert.equal(canScrollClearOfPinned({ ...lastRow, levels: [log, windowLevel(0, 0)], cover: bar }), false);
  // With room left to scroll, the same row lifts above the bar inside the log.
  assert.equal(
    canScrollClearOfPinned({ ...lastRow, levels: [{ ...log, down: 300 }, windowLevel(0, 0)], cover: bar }),
    true,
  );
  // A code block that cannot scroll vertically, inside that log: the log still lifts it.
  const codeBlock = { top: 740, bottom: 790, up: 0, down: 0 };
  assert.equal(
    canScrollClearOfPinned({ ...lastRow, levels: [codeBlock, { ...log, down: 300 }, windowLevel(0, 0)], cover: bar }),
    true,
  );
  // A scroller that starts below the window on a long page: scrolling the page brings it up.
  const lowPanel = { top: 820, bottom: 1500, up: 0, down: 0 };
  assert.equal(
    canScrollClearOfPinned({
      top: 840,
      bottom: 860,
      levels: [lowPanel, windowLevel(0, 600)],
      cover: { top: 804, bottom: 900 },
    }),
    true,
  );
  // A gap above the cover thinner than the line does not count as clear.
  const sliver = { top: 600, bottom: 900, up: 0, down: 400 };
  assert.equal(
    canScrollClearOfPinned({
      top: 700,
      bottom: 720,
      levels: [sliver, windowLevel(0, 0)],
      cover: { top: 610, bottom: 900 },
    }),
    false,
  );
});

test("canScrollClearOfPinned moves the line against the cover only through boxes the cover does not move with", () => {
  // A drawer fixed from y=-80 to 320, scrolled to its top, with a header stuck at y=0 to 56. The
  // drawer's own scroll moves the line under the header, but only upward, out of the window.
  const drawer = { top: -80, bottom: 320, up: 0, down: 400 };
  const header = { top: 0, bottom: 56 };
  const line = { top: 20, bottom: 40 };
  const drawerLevels = [drawer, windowLevel(0, 0)];
  assert.equal(canScrollClearOfPinned({ ...line, levels: drawerLevels, moving: 1, cover: header }), false);
  // Scrolled part way down instead, the drawer can lower the line below the header.
  const scrolled = [{ ...drawer, up: 200 }, windowLevel(0, 0)];
  assert.equal(canScrollClearOfPinned({ ...line, levels: scrolled, moving: 1, cover: header }), true);

  // An app shell's message list above a composer that is fixed to the shell, not the window: the
  // list's own scroll lifts the row clear even though the page cannot move it.
  const list = { top: 64, bottom: 804, up: 0, down: 300 };
  const composer = { top: 740, bottom: 804 };
  const row = { top: 760, bottom: 780 };
  assert.equal(canScrollClearOfPinned({ ...row, levels: [list, windowLevel(0, 0)], moving: 1, cover: composer }), true);
  // A cover that moves with every box around the line never comes off it.
  assert.equal(
    canScrollClearOfPinned({ ...row, levels: [list, windowLevel(0, 0)], moving: 0, cover: composer }),
    false,
  );
});

test("canScrollClearOfPinned ignores boxes that clip only sideways and lines that never fit a box", () => {
  // A 4px-tall wrapper that clips only sideways lets its text run below it, so after a restored
  // scroll the page can lower the line out from under a sticky header.
  const sideways = { top: 10, bottom: 14, up: 0, down: 0, clipsY: false };
  const header = { top: 0, bottom: 56 };
  assert.equal(
    canScrollClearOfPinned({ top: 20, bottom: 40, levels: [sideways, windowLevel(400, 0)], cover: header }),
    true,
  );
  // A box shorter than the line never shows all of it, however far the page scrolls.
  const tiny = { top: 10, bottom: 14, up: 0, down: 0 };
  assert.equal(
    canScrollClearOfPinned({ top: 20, bottom: 40, levels: [tiny, windowLevel(400, 0)], cover: header }),
    false,
  );
});

test("permanentlyShownSpan cuts a line only at boxes that clip it without scrolling", () => {
  const line = { top: 100, bottom: 124 };
  // A one-line title in a box slightly shorter than its line: the cut-off part never shows.
  const shortBox = { top: 98, bottom: 118, clipsY: true, scrolls: false };
  assert.deepEqual(permanentlyShownSpan({ ...line, levels: [shortBox, { ...windowLevel(0, 0), scrolls: true }] }), {
    top: 100,
    bottom: 118,
  });
  // A box that clips only sideways cuts nothing vertically; the short box outside it still does.
  const sideways = { top: 104, bottom: 110, clipsY: false, scrolls: false };
  assert.deepEqual(permanentlyShownSpan({ ...line, levels: [sideways, shortBox] }), { top: 100, bottom: 118 });
  // A scroller's edge and the window's edge only hide the rest until the reader scrolls, and a
  // clipping box outside a scroller does not move with the line, so none of them cut it.
  const scroller = { top: 0, bottom: 110, clipsY: true, scrolls: true, up: 0, down: 300 };
  const shell = { top: 0, bottom: 105, clipsY: true, scrolls: false };
  assert.deepEqual(permanentlyShownSpan({ ...line, levels: [scroller, shell, windowLevel(0, 0)] }), line);
  assert.deepEqual(permanentlyShownSpan({ ...line, levels: [windowLevel(0, 0)] }), line);
  assert.deepEqual(permanentlyShownSpan({ ...line, levels: [] }), line);
});

test("a last row that pokes out above a fixed footer at full scroll is still covered", () => {
  // A 20px invoice total at y=895 to 915 in a 900px window, 63px of scroll left, footer at 836 to
  // 900. At full scroll the total sits at 832 to 852, so 16px of it stays behind the footer.
  const page = { ...windowLevel(0, 63), scrolls: true };
  const total = permanentlyShownSpan({ top: 895, bottom: 915, levels: [page] });
  assert.equal(canScrollClearOfPinned({ ...total, levels: [page], cover: { top: 836, bottom: 900 } }), false);
  // With 80px of scroll the whole line clears the footer.
  const longer = { ...windowLevel(0, 80), scrolls: true };
  assert.equal(canScrollClearOfPinned({ ...total, levels: [longer], cover: { top: 836, bottom: 900 } }), true);
});

test("reachableScrollSpan is the stretch of the page that scrolling can bring into view", () => {
  // The page alone: its scroll range above and below the window.
  assert.deepEqual(reachableScrollSpan([windowLevel(120, 2000)]), { top: -120, bottom: 2900 });
  // A drawer fixed 48px above the window: scrolling it only moves its content further up, so its
  // first 48px can never be shown.
  const drawer = { top: -48, bottom: 352, up: 0, down: 600 };
  const span = reachableScrollSpan([drawer, windowLevel(0, 0)]);
  assert.deepEqual(span, { top: 0, bottom: 952 });
  assert.ok(
    classifyMaterialRectEscape({ rect: { top: -48, bottom: -8, height: 40 }, boundary: span, axes: ["vertical"] }),
  );
  assert.equal(
    classifyMaterialRectEscape({ rect: { top: 0, bottom: 40, height: 40 }, boundary: span, axes: ["vertical"] }),
    null,
  );
  // A list that scrolls inside an app shell reaches every row below the fold.
  const list = { top: 64, bottom: 804, up: 0, down: 1500 };
  assert.deepEqual(reachableScrollSpan([list, windowLevel(0, 0)]), { top: 64, bottom: 2304 });
  // A scroller with no height shows nothing, so nothing inside it is reachable.
  const collapsed = reachableScrollSpan([{ top: 300, bottom: 300, up: 0, down: 96 }, windowLevel(0, 0)]);
  assert.ok(
    classifyMaterialRectEscape({
      rect: { top: 300, bottom: 340, height: 40 },
      boundary: collapsed,
      axes: ["vertical"],
    }),
  );
});

test("isModeToggleHotkeyEvent matches Cmd/Ctrl+I regardless of case", () => {
  assert.equal(isModeToggleHotkeyEvent({ key: "i", metaKey: true }), true);
  assert.equal(isModeToggleHotkeyEvent({ key: "I", ctrlKey: true }), true);
  assert.equal(isModeToggleHotkeyEvent({ key: "i", metaKey: true, ctrlKey: true }), true);
});

test("isModeToggleHotkeyEvent requires a modifier so plain typing is unaffected", () => {
  assert.equal(isModeToggleHotkeyEvent({ key: "i" }), false);
  assert.equal(isModeToggleHotkeyEvent({ key: "i", shiftKey: true }), false);
});

test("isModeToggleHotkeyEvent rejects extra shift or alt modifiers", () => {
  assert.equal(isModeToggleHotkeyEvent({ key: "i", ctrlKey: true, shiftKey: true }), false);
  assert.equal(isModeToggleHotkeyEvent({ key: "i", metaKey: true, altKey: true }), false);
});

test("isModeToggleHotkeyEvent ignores other keys even with a modifier held", () => {
  assert.equal(isModeToggleHotkeyEvent({ key: "e", metaKey: true }), false);
  assert.equal(isModeToggleHotkeyEvent({ key: "Enter", metaKey: true }), false);
});

// A small element tree with just enough querySelectorAll for the child-combinator chains
// `uniqueElementSelector` writes: `tag`, `tag#id` and `tag:nth-of-type(n)` joined by ` > `.
function selectorTree() {
  const all = [];
  function make(tag, id, children = []) {
    const el = { tagName: tag.toUpperCase(), nodeType: 1, id: id || "", parentElement: null, children };
    for (const child of children) child.parentElement = el;
    all.push(el);
    return el;
  }
  function matchesPart(el, part) {
    const match = part.match(/^([a-z0-9]+)(?:#([\w-]+))?(?::nth-of-type\((\d+)\))?$/);
    if (!match || !el || el.tagName.toLowerCase() !== match[1]) return false;
    if (match[2] && el.id !== match[2]) return false;
    if (match[3]) {
      const same = el.parentElement ? el.parentElement.children.filter((x) => x.tagName === el.tagName) : [el];
      if (same.indexOf(el) + 1 !== Number(match[3])) return false;
    }
    return true;
  }
  const root = {
    querySelectorAll(selector) {
      const parts = selector.split(" > ");
      return all.filter((candidate) => {
        let node = candidate;
        for (let i = parts.length - 1; i >= 0; i -= 1) {
          if (!matchesPart(node, parts[i])) return false;
          node = node.parentElement;
        }
        return true;
      });
    },
  };
  const nest = (leaf) => make("div", "", [make("div", "", [make("div", "", [make("div", "", [leaf])])])]);
  const targets = [1, 2, 3].map(() => make("div"));
  const sections = targets.map((target, index) => make("section", "section-" + (index + 1), [nest(target)]));
  const html = make("html", "", [make("body", "", [make("main", "", sections)])]);
  return { root, html, targets };
}

test("uniqueElementSelector climbs past five steps until the selector names only its element", async () => {
  const { uniqueElementSelector } = await import("../src/artifact-sdk.js");
  const { root, targets } = selectorTree();
  const first = uniqueElementSelector(targets[0], root);
  const second = uniqueElementSelector(targets[1], root);
  assert.notEqual(first, second);
  assert.deepEqual(root.querySelectorAll(first), [targets[0]]);
  assert.deepEqual(root.querySelectorAll(second), [targets[1]]);
  assert.equal(second, "section#section-2 > div > div > div > div > div");
});

test("uniqueElementSelector keeps the familiar five-step selector when it is already unique", async () => {
  const { uniqueElementSelector } = await import("../src/artifact-sdk.js");
  const { root, html } = selectorTree();
  const main = html.children[0].children[0];
  assert.equal(uniqueElementSelector(main, root), "html > body > main");
});
