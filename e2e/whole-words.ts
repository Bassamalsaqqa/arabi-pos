import { expect, type Locator } from "@playwright/test";

export async function expectWholeWords(control: Locator, label: string) {
  await expect(control).toBeInViewport({ ratio: 1 });
  await expect(control).toContainText(label, { useInnerText: true });
  expect(await control.evaluate(el => {
    const box = el.getBoundingClientRect();
    if (box.width < 44 || box.height < 44) return "small touch target";
    const walker = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
    const range = document.createRange();
    for (let node = walker.nextNode(); node; node = walker.nextNode()) {
      for (const match of node.textContent!.matchAll(/\S+/gu)) {
        range.setStart(node, match.index!);
        range.setEnd(node, match.index! + match[0].length);
        // A phrase may use two lines, but a single word must stay on one.
        let word = range.getBoundingClientRect();
        let lines = Array.from(range.getClientRects());
        if (!lines.length) {
          // WebKit can return no rectangles for a partial text range. Measure
          // the same word inline and require the original label layout to hold.
          const label = node.parentElement!;
          const original = label.getBoundingClientRect();
          const text = node.textContent!;
          const prefix = document.createTextNode(text.slice(0, match.index));
          const marker = document.createElement("span");
          marker.textContent = match[0];
          const suffix = document.createTextNode(text.slice(match.index! + match[0].length));
          label.replaceChild(prefix, node);
          prefix.after(marker, suffix);
          try {
            word = marker.getBoundingClientRect();
            lines = Array.from(marker.getClientRects());
            const measured = label.getBoundingClientRect();
            if (measured.width !== original.width || measured.height !== original.height) return match[0];
          } finally {
            marker.remove();
            suffix.remove();
            prefix.replaceWith(node);
          }
        }
        const midline = word.top + word.height / 2;
        if (!word.width || !lines.length || word.left < box.left - 1 || word.right > box.right + 1 ||
          word.top < box.top - 1 || word.bottom > box.bottom + 1 ||
          lines.some(rect => rect.bottom < midline || rect.top > midline)) return match[0];
      }
    }
    return null;
  }), label).toBeNull();
}
