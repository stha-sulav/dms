import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { runInNewContext } from "node:vm";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { ThemeProvider } from "./theme-provider";
import { ThemeSelect } from "./theme-select";

const css = readFileSync(
  new URL("../../app/globals.css", import.meta.url),
  "utf8",
);
const shared = tokens(/^:root,\s*\.dark\s*\{([^}]+)\}/m);

function tokens(selector: RegExp) {
  const block = css.match(selector)?.[1];
  assert.ok(block, `Missing token block for ${selector}`);
  return new Map(
    [...block.matchAll(/--([\w-]+):\s*([^;]+);/g)].map(([, name, value]) => [
      name,
      value.trim(),
    ]),
  );
}

function luminance(hex: string) {
  assert.match(hex, /^#[0-9a-f]{6}$/i);
  const components = hex.slice(1).match(/../g) ?? [];
  return components.reduce((sum, component, index) => {
    const value = Number.parseInt(component, 16) / 255;
    const linear =
      value <= 0.04045 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4;
    return sum + linear * [0.2126, 0.7152, 0.0722][index];
  }, 0);
}

for (const [appearance, selector] of [
  ["light", /^:root\s*\{([^}]+)\}/m],
  ["dark", /^\.dark\s*\{([^}]+)\}/m],
] as const) {
  const colors = new Map([...tokens(selector), ...shared]);

  function color(name: string): string {
    const value = colors.get(name);
    assert.ok(value, `Missing ${appearance} token ${name}`);
    const alias = value.match(/^var\(--([\w-]+)\)$/);
    return alias ? color(alias[1]) : value;
  }

  function checkContrast(first: string, second: string, minimum: number) {
    const a = luminance(color(first));
    const b = luminance(color(second));
    const ratio = (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05);
    assert.ok(
      ratio >= minimum,
      `${first} against ${second} is ${ratio.toFixed(2)}:1`,
    );
  }

  test(`${appearance} text, buttons, surfaces, and status messages meet 4.5:1`, () => {
    for (const [text, background] of [
      ["foreground", "background"],
      ["card-foreground", "card"],
      ["popover-foreground", "popover"],
      ["muted-foreground", "background"],
      ["muted-foreground", "card"],
      ["muted-foreground", "muted"],
      ["primary-foreground", "primary"],
      ["primary-foreground", "primary-hover"],
      ["primary", "background"],
      ["primary", "card"],
      ["secondary-foreground", "secondary"],
      ["accent-foreground", "accent"],
      ["sidebar-foreground", "sidebar"],
      ["sidebar-primary-foreground", "sidebar-primary"],
      ["sidebar-accent-foreground", "sidebar-accent"],
      ["destructive", "card"],
      ["destructive", "destructive-soft"],
      ["destructive-foreground", "destructive"],
      ...["success", "warning", "information", "neutral"].map((status) => [
        `${status}-foreground`,
        `${status}-soft`,
      ]),
    ])
      checkContrast(text, background, 4.5);
  });

  test(`${appearance} interactive borders, focus rings, and chart marks meet 3:1`, () => {
    for (const token of ["input", "ring", "destructive-border"]) {
      checkContrast(token, "card", 3);
      checkContrast(token, "background", 3);
    }
    checkContrast("sidebar-ring", "sidebar", 3);
    checkContrast("sidebar-primary", "sidebar-accent", 3);

    for (const status of [
      "success",
      "warning",
      "information",
      "neutral",
      "destructive",
    ]) {
      checkContrast(`${status}-border`, `${status}-soft`, 3);
    }

    const chart = ["chart-1", "chart-2", "chart-3", "chart-4", "chart-5"];
    assert.equal(new Set(chart.map(color)).size, 5);
    assert.equal(color("chart-1"), color("primary"));
    for (const token of chart) {
      checkContrast(token, "card", 3);
      checkContrast(token, "background", 3);
    }
  });
}

const markup = renderToStaticMarkup(
  createElement(ThemeProvider, null, createElement(ThemeSelect)),
);
const bootstrap = markup.match(/<script[^>]*>([\s\S]*?)<\/script>/)?.[1];

function loadTheme(stored: string | null, prefersDark: boolean) {
  assert.ok(bootstrap);
  const classes = new Set(["site-font"]);
  const style: { colorScheme?: string } = {};

  runInNewContext(bootstrap, {
    document: {
      documentElement: {
        classList: {
          add: (name: string) => classes.add(name),
          remove: (...names: string[]) => {
            for (const name of names) classes.delete(name);
          },
        },
        style,
      },
    },
    localStorage: {
      getItem(key: string) {
        assert.equal(key, "dms-theme");
        return stored;
      },
    },
    window: {
      matchMedia(query: string) {
        assert.equal(query, "(prefers-color-scheme: dark)");
        return { matches: prefersDark };
      },
    },
  });

  assert.ok(classes.has("site-font"));
  assert.ok(classes.has(style.colorScheme ?? ""));
  return style.colorScheme;
}

test("the theme bootstrap defaults to Light even when the system prefers Dark", () => {
  assert.equal(loadTheme(null, true), "light");
});

test("the theme bootstrap restores a saved appearance across page loads", () => {
  assert.equal(loadTheme("dark", false), "dark");
  assert.equal(loadTheme("dark", false), "dark");
  assert.equal(loadTheme("light", true), "light");
});

test("a saved System preference resolves to the device appearance", () => {
  assert.equal(loadTheme("system", false), "light");
  assert.equal(loadTheme("system", true), "dark");
});

test("the theme selector renders native, labelled choices with a stable hydration state", () => {
  const id = markup.match(/<select[^>]* id="([^"]+)"/)?.[1];
  assert.ok(id);
  assert.ok(markup.includes(`for="${id}"`));
  assert.match(markup, /Appearance<\/label>/);
  assert.match(markup, /<select[^>]* disabled=""/);
  for (const [value, label] of [
    ["light", "Light"],
    ["dark", "Dark"],
    ["system", "System"],
  ]) {
    assert.ok(markup.includes(`<option value="${value}">${label}</option>`));
  }
});
