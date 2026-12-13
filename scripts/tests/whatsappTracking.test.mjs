import assert from "node:assert/strict";
import { test } from "node:test";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { pathToFileURL } from "node:url";
import { runInNewContext } from "node:vm";

const require = createRequire(import.meta.url);
const astroRequire = createRequire(require.resolve("astro/package.json"));
const { transformWithEsbuild } = await import(pathToFileURL(astroRequire.resolve("vite")).href);
const source = readFileSync(new URL("../../src/utils/whatsappTracking.ts", import.meta.url), "utf8");
const { code } = await transformWithEsbuild(source, "whatsappTracking.ts", {
  loader: "ts",
  format: "cjs",
});

function setup(window = {}) {
  class Element {
    constructor(link) {
      this.link = link;
    }

    closest(selector) {
      assert.equal(selector, "a[data-whatsapp-location]");
      return this.link;
    }
  }

  const module = { exports: {} };
  runInNewContext(code, { module, window, Element });
  return {
    window,
    click: (dataset) =>
      module.exports.trackWhatsAppClick({ target: new Element(dataset ? { dataset } : null) }),
    inquiry: module.exports.trackWhatsAppInquiry,
    clickNonElement: () => module.exports.trackWhatsAppClick({ target: null }),
  };
}

test("a click on a cabin CTA or its icon queues one event without contact details", () => {
  const { window, click } = setup();
  click({ whatsappLocation: "cabin_consultation", whatsappCabinId: "3" });
  assert.equal(window.dataLayer.length, 1);
  assert.deepEqual({ ...window.dataLayer[0] }, {
    event: "whatsapp_click",
    event_category: "conversion",
    cta_location: "cabin_consultation",
    cabana_id: "3",
  });
});

test("general clicks clear the cabin value and reuse the existing data layer", () => {
  const initialLayer = [{ event: "gtm.js" }];
  const { window, click } = setup({ dataLayer: initialLayer });
  click({ whatsappLocation: "cabin_consultation", whatsappCabinId: "1" });
  click({ whatsappLocation: "floating" });
  assert.equal(window.dataLayer, initialLayer);
  assert.deepEqual({ ...window.dataLayer[2] }, {
    event: "whatsapp_click",
    event_category: "conversion",
    cta_location: "floating",
    cabana_id: undefined,
  });
});

test("untagged clicks don't push conversion events", () => {
  const { window, click, clickNonElement } = setup();
  click();
  click({ whatsappLocation: "" });
  clickNonElement();
  assert.equal(window.dataLayer, undefined);
});

test("booking redirects track the public cabin without passing booking data", () => {
  const { window, inquiry } = setup();
  inquiry("cabin_consultation", "4");
  assert.equal(window.dataLayer.length, 1);
  assert.deepEqual({ ...window.dataLayer[0] }, {
    event: "whatsapp_click",
    event_category: "conversion",
    cta_location: "cabin_consultation",
    cabana_id: "4",
  });
});
